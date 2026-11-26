import crypto from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { id, randomHex, sha256 } from "@/lib/ids";
import { appUrl } from "@/lib/notify";
import { DEFAULT_PLAN } from "@/lib/plans";
import { issueApiKey } from "@/lib/auth";
import { createProject } from "@/lib/services/projects";
import { cleanDomain } from "@/lib/analyzer/urls";

// Agent connect: an agent with no account proposes a setup (site, brand,
// competitors, prompts) and gets a link and a short code to show its person.
// The person signs in, reviews the setup and approves; the agent's next poll
// receives an API key once. The same shape as the OAuth device flow.

export const Onboarding = z.object({
  site: z.string().min(3),
  brandName: z.string().optional(),
  description: z.string().max(1000).optional(),
  audience: z.string().max(500).optional(),
  competitors: z.array(z.union([z.string(), z.object({ name: z.string(), domain: z.string().optional() })])).max(20).optional(),
  prompts: z.array(z.union([z.string().min(8).max(300), z.object({ text: z.string().min(8).max(300), topic: z.string().optional() })])).max(50).optional(),
  notConfusedWith: z.array(z.object({ name: z.string(), domain: z.string().optional() })).optional(),
  locale: z.string().optional(),
});

const ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
const code = () => Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join("").replace(/^(.{4})/, "$1-");

export async function start(input: unknown) {
  const o = Onboarding.parse(input);
  const db = await getDb();
  const userCode = code();
  const pollToken = randomHex(24);
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  await db.insert(s.agentConnectSessions).values({ id: id("acs"), userCode, pollTokenHash: sha256(pollToken), onboarding: o, expiresAt });
  const prompts = (o.prompts ?? []).map((p) => (typeof p === "string" ? p : p.text));
  const warnings: string[] = [];
  if (prompts.length < 5) warnings.push("Fewer than 5 prompts: the person can add more when approving.");
  if (prompts.length > DEFAULT_PLAN.promptCap) warnings.push(`Only the first ${DEFAULT_PLAN.promptCap} prompts fit the starting plan.`);
  return { connectUrl: appUrl(`/connect/${userCode}`), userCode, pollToken, expiresAt, intervalSeconds: 5, reviewUrl: appUrl(`/connect/${userCode}`), plan: DEFAULT_PLAN, prompts, warnings };
}

export async function lookup(userCode: string) {
  const db = await getDb();
  const [row] = await db.select().from(s.agentConnectSessions).where(eq(s.agentConnectSessions.userCode, userCode.toUpperCase()));
  if (!row) return null;
  if (row.status === "pending" && row.expiresAt < new Date()) return { ...row, status: "expired" as const };
  return row;
}

export async function approve(userCode: string, user: { userId: string; workspaceId: string }, edits?: { prompts?: string[] }) {
  const row = await lookup(userCode);
  if (!row || row.status !== "pending") throw new Error("This request has expired or was already answered.");
  const o = Onboarding.parse(row.onboarding);
  const domain = cleanDomain(o.site);
  const prompts = (edits?.prompts ?? (o.prompts ?? []).map((p) => (typeof p === "string" ? p : p.text))).slice(0, DEFAULT_PLAN.promptCap);
  const topicOf = (t: string) => (o.prompts ?? []).map((p) => (typeof p === "string" ? null : p)).find((p) => p?.text === t)?.topic ?? "General";
  const projectId = await createProject({
    workspaceId: user.workspaceId,
    name: o.brandName ?? domain.split(".")[0].replace(/^./, (c) => c.toUpperCase()),
    domain,
    market: "United States",
    locale: o.locale ?? "en-US",
    description: o.description,
    audience: o.audience,
    competitors: (o.competitors ?? []).map((c) => (typeof c === "string" ? { name: c } : c)),
    prompts: prompts.map((text) => ({ text, topic: topicOf(text), source: "suggested" as const })),
  });
  const key = await issueApiKey(user.workspaceId, user.userId, "Agent connect", "agent_connect");
  const db = await getDb();
  await db.update(s.agentConnectSessions).set({ status: "approved", workspaceId: user.workspaceId, userId: user.userId, projectId, pendingKey: key }).where(eq(s.agentConnectSessions.id, row.id));
  return projectId;
}

export async function deny(userCode: string) {
  const db = await getDb();
  await db.update(s.agentConnectSessions).set({ status: "denied" }).where(and(eq(s.agentConnectSessions.userCode, userCode.toUpperCase()), eq(s.agentConnectSessions.status, "pending")));
}

// The key is handed over exactly once, then forgotten.
export async function poll(pollToken: string) {
  const db = await getDb();
  const [row] = await db.select().from(s.agentConnectSessions).where(eq(s.agentConnectSessions.pollTokenHash, sha256(pollToken)));
  if (!row) return { status: "expired" as const, message: "Unknown poll token" };
  if (row.status === "pending" && row.expiresAt < new Date()) return { status: "expired" as const, message: "The person did not approve in time. Start again." };
  if (row.status === "approved" && row.pendingKey) {
    await db.update(s.agentConnectSessions).set({ status: "consumed", pendingKey: null }).where(eq(s.agentConnectSessions.id, row.id));
    return { status: "approved" as const, apiKey: row.pendingKey, workspaceId: row.workspaceId, projectId: row.projectId, message: "Approved. Store the key; it is not shown again. Send it as Authorization: Bearer." };
  }
  const messages: Record<string, string> = { pending: "Waiting for the person to approve.", consumed: "The key was already delivered.", denied: "The person declined." };
  return { status: row.status, message: messages[row.status] ?? row.status };
}

export async function purgeExpired() {
  const db = await getDb();
  await db.delete(s.agentConnectSessions).where(lt(s.agentConnectSessions.expiresAt, new Date(Date.now() - 7 * 86_400_000)));
}
