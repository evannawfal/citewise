import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { EmailStatus } from "@/db/schema";
import { id } from "@/lib/ids";
import { parseCsv, toCsv } from "@/lib/csv";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";
import { findEmail, verifyEmail, verifierConfigured } from "./leads";

type ContactIn = Partial<Pick<typeof s.contacts.$inferInsert, "email" | "firstName" | "lastName" | "company" | "domain" | "title" | "linkedinUrl" | "phone" | "location" | "timezone" | "tags" | "notes">>;

// Column headers people actually use, mapped to contact fields.
const HEADERS: [RegExp, keyof ContactIn | "name"][] = [
  [/^(e-?mail|email address|work email)$/i, "email"],
  [/^(first|first name|given name|firstname)$/i, "firstName"],
  [/^(last|last name|surname|family name|lastname)$/i, "lastName"],
  [/^(name|full name|contact)$/i, "name"],
  [/^(company|organization|organisation|account|company name)$/i, "company"],
  [/^(domain|website|company domain|url|company website)$/i, "domain"],
  [/^(title|job title|position|role)$/i, "title"],
  [/^(linkedin|linkedin url|linkedin profile)$/i, "linkedinUrl"],
  [/^(phone|mobile|phone number)$/i, "phone"],
  [/^(location|city|country|region)$/i, "location"],
  [/^(time ?zone|tz)$/i, "timezone"],
  [/^(tags?|list|segment)$/i, "tags"],
  [/^(notes?|comment)$/i, "notes"],
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function mapHeaders(header: string[]) {
  return header.map((h) => HEADERS.find(([re]) => re.test(h.trim()))?.[1] ?? null);
}

export async function importCsv(workspaceId: string, text: string, extraTags: string[] = []) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { added: 0, updated: 0, skipped: 0, unmapped: [] as string[] };
  const map = mapHeaders(rows[0]);
  const unmapped = rows[0].filter((_, i) => !map[i]);
  const items: ContactIn[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const c: ContactIn & { name?: string } = {};
    map.forEach((k, i) => {
      const v = (r[i] ?? "").trim();
      if (!k || !v) return;
      if (k === "tags") c.tags = v.split(/[;|,]/).map((x) => x.trim()).filter(Boolean);
      else (c as Record<string, unknown>)[k] = v;
    });
    if (c.name && !c.firstName) {
      const [first, ...rest] = c.name.split(/\s+/);
      c.firstName = first;
      c.lastName = rest.join(" ") || undefined;
    }
    delete c.name;
    if (c.email && !EMAIL.test(c.email)) c.email = undefined;
    if (!c.email && !(c.firstName && (c.domain || c.company))) {
      skipped++;
      continue;
    }
    c.tags = [...new Set([...(c.tags ?? []), ...extraTags])];
    items.push(c);
  }
  const r = await upsertContacts(workspaceId, items, "csv");
  return { ...r, skipped, unmapped };
}

export async function upsertContacts(workspaceId: string, items: ContactIn[], source: (typeof s.contacts.$inferInsert)["source"]) {
  const db = await getDb();
  let added = 0;
  let updated = 0;
  for (const c of items) {
    const email = c.email?.toLowerCase() ?? null;
    const domain = c.domain ? c.domain.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0].toLowerCase() : email ? email.split("@")[1] : null;
    if (email) {
      const [ex] = await db.select().from(s.contacts).where(and(eq(s.contacts.workspaceId, workspaceId), eq(s.contacts.email, email)));
      if (ex) {
        const patch = Object.fromEntries(Object.entries({ ...c, domain }).filter(([k, v]) => v != null && v !== "" && k !== "email" && k !== "tags"));
        await db.update(s.contacts).set({ ...patch, tags: [...new Set([...ex.tags, ...(c.tags ?? [])])] }).where(eq(s.contacts.id, ex.id));
        updated++;
        continue;
      }
    }
    await db.insert(s.contacts).values({ id: id("con"), workspaceId, ...c, email, domain, tags: c.tags ?? [], source });
    added++;
  }
  return { added, updated };
}

export async function listContacts(workspaceId: string, f: { q?: string; tag?: string; status?: string; limit?: number; offset?: number } = {}) {
  const db = await getDb();
  const conds = [eq(s.contacts.workspaceId, workspaceId)];
  if (f.q) conds.push(or(ilike(s.contacts.email, `%${f.q}%`), ilike(s.contacts.company, `%${f.q}%`), ilike(s.contacts.firstName, `%${f.q}%`), ilike(s.contacts.lastName, `%${f.q}%`), ilike(s.contacts.title, `%${f.q}%`))!);
  if (f.tag) conds.push(sql`${s.contacts.tags} ? ${f.tag}`);
  if (f.status) conds.push(eq(s.contacts.emailStatus, f.status as EmailStatus));
  const where = and(...conds);
  const [rows, [{ n }]] = await Promise.all([
    db.select().from(s.contacts).where(where).orderBy(desc(s.contacts.createdAt)).limit(f.limit ?? 100).offset(f.offset ?? 0),
    db.select({ n: sql<number>`count(*)::int` }).from(s.contacts).where(where),
  ]);
  return { rows, total: Number(n) };
}

export async function exportCsv(workspaceId: string) {
  const db = await getDb();
  const rows = await db.select().from(s.contacts).where(eq(s.contacts.workspaceId, workspaceId)).orderBy(desc(s.contacts.createdAt));
  return toCsv(
    ["email", "first_name", "last_name", "company", "domain", "title", "linkedin", "phone", "location", "timezone", "tags", "email_status", "source", "created_at"],
    rows.map((c) => [c.email, c.firstName, c.lastName, c.company, c.domain, c.title, c.linkedinUrl, c.phone, c.location, c.timezone, c.tags.join(";"), c.emailStatus, c.source, c.createdAt.toISOString()]),
  );
}

// Verify unknown addresses before they can be emailed. Verification is free
// to the workspace (the vendor's cost); the gate is what matters.
export async function verifyContacts(workspaceId: string, contactIds: string[]) {
  if (!verifierConfigured()) throw new Error("No email verifier is configured. Set HUNTER_API_KEY.");
  const db = await getDb();
  const rows = await db.select().from(s.contacts).where(and(eq(s.contacts.workspaceId, workspaceId), inArray(s.contacts.id, contactIds)));
  const out: Record<string, number> = {};
  for (const c of rows) {
    if (!c.email) continue;
    const status = await verifyEmail(c.email);
    await db.update(s.contacts).set({ emailStatus: status, verifiedAt: new Date() }).where(eq(s.contacts.id, c.id));
    out[status] = (out[status] ?? 0) + 1;
  }
  return out;
}

// Find a contact's work email from name and company domain. Charged only
// when an address is found and verifies.
export async function enrichContacts(workspaceId: string, contactIds: string[]) {
  const db = await getDb();
  const rows = await db.select().from(s.contacts).where(and(eq(s.contacts.workspaceId, workspaceId), inArray(s.contacts.id, contactIds)));
  let found = 0;
  for (const c of rows) {
    if (c.email || !c.firstName || !c.domain) continue;
    await credits.ensure(workspaceId, CREDIT_COSTS.lead_verified_email);
    const r = await findEmail({ firstName: c.firstName, lastName: c.lastName ?? "", domain: c.domain });
    if (!r?.email) continue;
    const [dupe] = await db.select({ id: s.contacts.id }).from(s.contacts).where(and(eq(s.contacts.workspaceId, workspaceId), eq(s.contacts.email, r.email.toLowerCase())));
    if (dupe) continue;
    await db.update(s.contacts).set({ email: r.email.toLowerCase(), emailStatus: r.status, verifiedAt: new Date(), enrichment: { ...c.enrichment, emailScore: r.score, provider: r.provider } }).where(eq(s.contacts.id, c.id));
    if (r.status === "valid") {
      await credits.charge(workspaceId, CREDIT_COSTS.lead_verified_email, `Verified email for ${c.firstName} ${c.lastName ?? ""}`.trim(), c.id, "lead_verified_email");
      found++;
    }
  }
  return { found };
}

export async function deleteContacts(workspaceId: string, contactIds: string[]) {
  const db = await getDb();
  await db.delete(s.contacts).where(and(eq(s.contacts.workspaceId, workspaceId), inArray(s.contacts.id, contactIds)));
}
