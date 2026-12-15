import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { channelConfigured, sendEmail } from "@/lib/channels";
import { appUrl } from "@/lib/notify";
import { lookupInvite } from "@/lib/team";

// Vayl is open by request: someone asks, an admin approves, and only then
// can that address sign in.

const norm = (email: string) => email.trim().toLowerCase();

export const accessAdmins = () => (process.env.ACCESS_ADMINS ?? "").split(",").map(norm).filter(Boolean);
export const isAccessAdmin = (email: string) => accessAdmins().includes(norm(email));

// `next` is where the person was headed. An invite link there lets them in,
// because a teammate with access sent it.
export async function canSignIn(email: string, next?: string | null): Promise<boolean> {
  const e = norm(email);
  if (isAccessAdmin(e)) return true;
  const db = await getDb();
  const [member] = await db.select({ id: s.users.id }).from(s.users).innerJoin(s.memberships, eq(s.memberships.userId, s.users.id)).where(eq(s.users.email, e)).limit(1);
  if (member) return true;
  const [approved] = await db.select({ id: s.accessRequests.id }).from(s.accessRequests).where(and(eq(s.accessRequests.email, e), eq(s.accessRequests.status, "approved")));
  if (approved) return true;
  const [invited] = await db
    .select({ id: s.invites.id })
    .from(s.invites)
    .where(and(eq(s.invites.email, e), eq(s.invites.uses, 0), isNull(s.invites.revokedAt), or(isNull(s.invites.expiresAt), gt(s.invites.expiresAt, new Date()))))
    .limit(1);
  if (invited) return true;
  const token = /^\/invite\/([a-f0-9]+)$/.exec(next ?? "")?.[1];
  const link = token ? await lookupInvite(token) : null;
  return !!link && (!link.inv.email || link.inv.email === e);
}

export type AccessInput = { email: string; name: string; website: string; note?: string | null };

// Asking twice updates a pending request and never reopens a decided one, so
// the form can answer everyone the same way.
export async function requestAccess(input: AccessInput) {
  const db = await getDb();
  const email = norm(input.email);
  const [existing] = await db.select({ id: s.accessRequests.id, status: s.accessRequests.status }).from(s.accessRequests).where(eq(s.accessRequests.email, email));
  const fields = { name: input.name, website: input.website, note: input.note || null };
  if (existing) {
    if (existing.status === "pending") await db.update(s.accessRequests).set(fields).where(eq(s.accessRequests.id, existing.id));
    return;
  }
  const added = await db.insert(s.accessRequests).values({ id: id("acc"), email, ...fields }).onConflictDoNothing().returning({ id: s.accessRequests.id });
  if (!added.length || !channelConfigured("email")) return;
  const text = `${input.name} (${email}) asked for access to Vayl.\nWebsite: ${input.website}\n${input.note ? `\n${input.note}\n` : ""}\nReview: ${appUrl("/admin/access")}`;
  for (const to of accessAdmins()) {
    await sendEmail(to, `Access request: ${input.website}`, text).catch((e) => console.warn("[access] admin not notified:", (e as Error).message));
  }
}

export async function listRequests() {
  const db = await getDb();
  return db.select().from(s.accessRequests).orderBy(desc(s.accessRequests.createdAt)).limit(300);
}

export async function pendingRequests() {
  const db = await getDb();
  return db.$count(s.accessRequests, eq(s.accessRequests.status, "pending"));
}

// Returns whether the person was told by email.
export async function decide(requestId: string, admin: string, status: "approved" | "declined") {
  if (!isAccessAdmin(admin)) throw new Error("Only an access admin can decide requests.");
  const db = await getDb();
  const [row] = await db
    .update(s.accessRequests)
    .set({ status, decidedBy: norm(admin), decidedAt: new Date() })
    .where(and(eq(s.accessRequests.id, requestId), status === "approved" ? or(eq(s.accessRequests.status, "pending"), eq(s.accessRequests.status, "declined")) : eq(s.accessRequests.status, "pending")))
    .returning();
  if (!row) return { email: null, emailed: false };
  if (status !== "approved" || !channelConfigured("email")) return { email: row.email, emailed: false };
  try {
    await sendEmail(row.email, "You have access to Vayl", `Hi ${row.name},\n\nYour access to Vayl is approved. Sign in with Google using ${row.email}:\n${appUrl("/signin")}\n\nYour first step is to enter your website. Vayl suggests the questions to track, and you edit them before the first scan.`);
    return { email: row.email, emailed: true };
  } catch (e) {
    console.warn("[access] approval email failed:", (e as Error).message);
    return { email: row.email, emailed: false };
  }
}
