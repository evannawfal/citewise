"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Channel, NotificationCategory, Role, SocialPlatform, WorkflowSchedule, WorkflowStep } from "@/db/schema";
import { requireProject } from "@/lib/auth";
import { id } from "@/lib/ids";

const path = (pid: string, sub = "") => `/p/${pid}${sub}`;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const list = (v: string) => v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

function done(pid: string, sub: string, msg?: string, tone: "ok" | "error" = "ok"): never {
  revalidatePath(path(pid), "layout");
  const sep = sub.includes("?") ? "&" : "?";
  redirect(path(pid, sub) + (msg ? `${sep}${tone === "ok" ? "ok" : "notice"}=${encodeURIComponent(msg)}` : ""));
}

async function guard<T>(pid: string, sub: string | ((r: T) => string), fn: (ctx: Awaited<ReturnType<typeof requireProject>>) => Promise<T>, okMsg?: string | ((r: T) => string)): Promise<never> {
  const ctx = await requireProject(pid);
  let r: T;
  try {
    r = await fn(ctx);
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    done(pid, typeof sub === "string" ? sub : "", (e as Error).message, "error");
  }
  done(pid, typeof sub === "function" ? sub(r!) : sub, typeof okMsg === "function" ? okMsg(r!) : okMsg);
}

// --- Chat --------------------------------------------------------------------
export async function chatSend(pid: string, threadId: string | null, fd: FormData) {
  const text = str(fd, "text");
  if (!text) done(pid, threadId ? `/chat/${threadId}` : "/chat");
  return guard(
    pid,
    (tid: string) => `/chat/${tid}`,
    async ({ session }) => {
      const { createThread, sendMessage } = await import("@/lib/chat/agent");
      const tid = threadId ?? (await createThread({ workspaceId: session.workspaceId, userId: session.userId, projectId: pid }));
      await sendMessage(tid, text);
      return tid;
    },
  );
}

export async function chatStop(pid: string, threadId: string) {
  return guard(pid, `/chat/${threadId}`, async () => (await import("@/lib/chat/agent")).stopThread(threadId));
}

export async function chatDelete(pid: string, threadId: string) {
  return guard(pid, "/chat", async ({ session }) => {
    const db = await getDb();
    await db.delete(s.chatThreads).where(and(eq(s.chatThreads.id, threadId), eq(s.chatThreads.workspaceId, session.workspaceId)));
  });
}

export async function chatSuggestionToPlan(pid: string, messageId: string, index: number) {
  return guard(pid, (r: { threadId: string }) => `/chat/${r.threadId}`, async ({ session }) => {
    const db = await getDb();
    const [m] = await db.select({ m: s.chatMessages, t: s.chatThreads }).from(s.chatMessages).innerJoin(s.chatThreads, eq(s.chatThreads.id, s.chatMessages.threadId)).where(and(eq(s.chatMessages.id, messageId), eq(s.chatThreads.workspaceId, session.workspaceId)));
    const att = m?.m.attachments[index];
    if (!att || att.kind !== "suggestion") throw new Error("No suggestion here.");
    const ev = m.m.attachments.find((a) => a.kind === "evidence");
    const { addSuggestionToPlan } = await import("@/lib/services/ask");
    const aid = await addSuggestionToPlan(pid, messageId, { kind: att.actionKind, title: att.title, why: att.why }, ev && ev.kind === "evidence" ? ev.answers.map((x) => x.answerId) : []);
    const atts = m.m.attachments.map((a, i) => (i === index && a.kind === "suggestion" ? { ...a, addedActionId: aid } : a));
    await db.update(s.chatMessages).set({ attachments: atts }).where(eq(s.chatMessages.id, messageId));
    return { threadId: m.t.id };
  }, "Added to the plan.");
}

// --- Team ----------------------------------------------------------------------
export async function teamInvite(pid: string, fd: FormData) {
  return guard(pid, (r: string) => `/team?invite=${encodeURIComponent(r)}`, async ({ session }) => (await import("@/lib/team")).createInvite(session.workspaceId, session, { role: (str(fd, "role") || "member") as Role, email: str(fd, "email") || null }));
}

export async function teamRevokeInvite(pid: string, inviteId: string) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).revokeInvite(session.workspaceId, inviteId), "Invite revoked.");
}

export async function teamSetRole(pid: string, userId: string, fd: FormData) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).setRole(session.workspaceId, session, userId, str(fd, "role") as Role), "Role changed.");
}

export async function teamRemove(pid: string, userId: string) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).removeMember(session.workspaceId, session, userId), "Removed from the workspace.");
}

export async function teamLeave(pid: string) {
  const { session } = await requireProject(pid);
  const t = await import("@/lib/team");
  try {
    await t.removeMember(session.workspaceId, session, session.userId);
  } catch (e) {
    done(pid, "/team", (e as Error).message, "error");
  }
  const others = (await t.myWorkspaces(session.userId)).filter((w) => w.id !== session.workspaceId);
  if (others[0]) await t.switchWorkspace(others[0].id, session.userId);
  redirect("/");
}

export async function teamTransfer(pid: string, fd: FormData) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).transferOwnership(session.workspaceId, session, str(fd, "userId")), "Ownership transferred.");
}

export async function teamRename(pid: string, fd: FormData) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).renameWorkspace(session.workspaceId, session.role, str(fd, "name")), "Workspace renamed.");
}

export async function workspaceSwitch(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  await (await import("@/lib/team")).switchWorkspace(str(fd, "workspaceId"), session.userId);
  redirect("/");
}

export async function workspaceCreate(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  await (await import("@/lib/team")).createWorkspace(session.userId, str(fd, "name") || "New workspace");
  redirect("/onboarding");
}

// --- Billing -------------------------------------------------------------------
export async function billingCheckout(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  if (session.role !== "owner") done(pid, "/billing", "Only the workspace owner can change the plan.", "error");
  const b = await import("@/lib/billing");
  const plan = { promptCap: Math.min(1000, Math.max(50, Math.round(Number(str(fd, "promptCap")) / 50) * 50)), cadence: str(fd, "cadence") as "weekly", platforms: ["chatgpt", "gemini", "google_ai_overview", "google_ai_mode", "perplexity", "copilot"] as never, monthlyCredits: Number(str(fd, "credits")), claudeAddon: fd.get("claude") === "on" };
  let url: string;
  try {
    url = await b.startCheckout(session.workspaceId, session.email, plan, path(pid, "/billing"));
  } catch (e) {
    done(pid, "/billing", (e as Error).message, "error");
  }
  redirect(url!);
}

export async function billingTopup(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  const b = await import("@/lib/billing");
  let url: string;
  try {
    url = await b.startTopup(session.workspaceId, session.email, Number(str(fd, "pack")), path(pid, "/billing"));
  } catch (e) {
    done(pid, "/billing", (e as Error).message, "error");
  }
  redirect(url!);
}

export async function billingPortal(pid: string) {
  const { session } = await requireProject(pid);
  let url: string;
  try {
    url = await (await import("@/lib/billing")).portalUrl(session.workspaceId, path(pid, "/billing"));
  } catch (e) {
    done(pid, "/billing", (e as Error).message, "error");
  }
  redirect(url!);
}

// --- Notifications and messaging ---------------------------------------------
export async function saveRule(pid: string, category: NotificationCategory, fd: FormData) {
  return guard(pid, "/notifications", async ({ session }) => {
    const { updateRule } = await import("@/lib/notify");
    const qs = str(fd, "quietStart");
    const qe = str(fd, "quietEnd");
    await updateRule(session.workspaceId, session.userId, category, {
      channels: fd.getAll("channels").map(String) as Channel[],
      isActive: fd.get("isActive") === "on",
      batchingEnabled: fd.get("batching") === "on",
      batchWindowMinutes: Math.max(5, Number(str(fd, "window")) || 60),
      quietHoursStart: qs || null,
      quietHoursEnd: qe || null,
      quietHoursTimezone: str(fd, "tz") || "UTC",
    });
  }, "Saved.");
}

export async function linkChannel(pid: string, channel: "slack" | "discord" | "telegram" | "whatsapp") {
  return guard(pid, (code: string) => `/notifications?link=${channel}&code=${code}`, async ({ session }) => (await import("@/lib/channels")).startLink(session.workspaceId, session.userId, channel));
}

export async function unlinkChannel(pid: string, connectionId: string) {
  return guard(pid, "/notifications", async ({ session }) => (await import("@/lib/channels")).unlink(session.workspaceId, session.userId, connectionId), "Disconnected.");
}

export async function markAllRead(pid: string) {
  return guard(pid, "/notifications", async ({ session }) => {
    const db = await getDb();
    await db.update(s.notifications).set({ readAt: new Date() }).where(and(eq(s.notifications.workspaceId, session.workspaceId)));
  });
}

// --- Search Console --------------------------------------------------------------
export async function gscPickSite(pid: string, fd: FormData) {
  return guard(pid, "/search", async () => {
    const g = await import("@/lib/gsc");
    await g.connectSite(pid, str(fd, "connectionId"), str(fd, "siteUrl"));
    return g.syncSearchConsole(pid);
  }, (r) => `Synced ${r.rows.toLocaleString()} queries.`);
}

export async function gscSync(pid: string) {
  return guard(pid, "/search", async () => (await import("@/lib/gsc")).syncSearchConsole(pid), (r) => `Synced ${r.rows.toLocaleString()} queries.`);
}

// --- Prompt suggestions ------------------------------------------------------------
export async function suggestPrompts(pid: string, fd: FormData) {
  return guard(pid, "/prompts", async () => (await import("@/lib/services/suggestions")).startSuggestions(pid, Number(str(fd, "count")) || 10), "Researching prompts. Suggestions appear below when ready.");
}

// --- Outreach --------------------------------------------------------------------
export async function contactsImport(pid: string, fd: FormData) {
  return guard(pid, "/outreach/contacts", async ({ session }) => {
    const csv = str(fd, "csv");
    if (!csv) throw new Error("Choose a CSV file first.");
    return (await import("@/lib/outreach/contacts")).importCsv(session.workspaceId, csv, list(str(fd, "tags")));
  }, (r) => `Imported: ${r.added} added, ${r.updated} updated, ${r.skipped} skipped${r.unmapped.length ? `. Ignored columns: ${r.unmapped.join(", ")}` : ""}.`);
}

export async function contactsAdd(pid: string, fd: FormData) {
  return guard(pid, "/outreach/contacts", async ({ session }) => (await import("@/lib/outreach/contacts")).upsertContacts(session.workspaceId, [{ email: str(fd, "email") || undefined, firstName: str(fd, "firstName") || undefined, lastName: str(fd, "lastName") || undefined, company: str(fd, "company") || undefined, domain: str(fd, "domain") || undefined, title: str(fd, "title") || undefined, tags: list(str(fd, "tags")) }], "manual"), "Contact saved.");
}

export async function contactsBulk(pid: string, fd: FormData) {
  const ids = fd.getAll("ids").map(String);
  const op = str(fd, "op");
  if (!ids.length) done(pid, "/outreach/contacts", "Select contacts first.", "error");
  return guard(pid, op === "campaign" ? `/outreach/campaigns/${str(fd, "campaignId")}` : "/outreach/contacts", async ({ session }) => {
    const c = await import("@/lib/outreach/contacts");
    if (op === "verify") return `Verified: ${Object.entries(await c.verifyContacts(session.workspaceId, ids)).map(([k, v]) => `${v} ${k}`).join(", ")}.`;
    if (op === "enrich") return `Found ${(await c.enrichContacts(session.workspaceId, ids)).found} verified emails.`;
    if (op === "delete") {
      await c.deleteContacts(session.workspaceId, ids);
      return `Deleted ${ids.length}.`;
    }
    if (op === "campaign") {
      const r = await (await import("@/lib/outreach/campaigns")).addRecipients(str(fd, "campaignId"), ids);
      return `Drafting ${r.added} emails.`;
    }
    return "";
  }, (m) => m);
}

export async function leadsFind(pid: string, fd: FormData) {
  return guard(pid, "/outreach/contacts", async ({ session }) => {
    const { findPerson } = await import("@/lib/outreach/leads");
    const credits = await import("@/lib/credits");
    const { CREDIT_COSTS } = await import("@/lib/plans");
    await credits.ensure(session.workspaceId, CREDIT_COSTS.lead_verified_email);
    const lead = await findPerson({ name: str(fd, "name"), company: str(fd, "company") || undefined, domain: str(fd, "domain") || undefined });
    if (!lead) return "No match found. Nothing was charged.";
    await (await import("@/lib/outreach/contacts")).upsertContacts(session.workspaceId, [{ email: lead.email, firstName: lead.firstName, lastName: lead.lastName, company: lead.company, domain: lead.domain, title: lead.title, linkedinUrl: lead.linkedinUrl, phone: lead.phone, location: lead.location }], "lookup");
    if (lead.email && lead.emailStatus === "valid") await credits.charge(session.workspaceId, CREDIT_COSTS.lead_verified_email, `Lead: ${str(fd, "name")}`, undefined, "lead_verified_email");
    return lead.email ? `Found ${lead.email} (${lead.emailStatus}). Saved to contacts.` : "Found the person but no email address. Saved without one.";
  }, (m) => m);
}

export async function leadsSearch(pid: string, fd: FormData) {
  return guard(pid, "/outreach/contacts", async ({ session }) => {
    const { searchLeads } = await import("@/lib/outreach/leads");
    const leads = await searchLeads({ domains: list(str(fd, "domains")), titles: list(str(fd, "titles")), limit: Number(str(fd, "limit")) || 25 });
    const withEmail = leads.filter((l) => l.email);
    const verified = withEmail.filter((l) => l.emailStatus === "valid");
    const credits = await import("@/lib/credits");
    const { CREDIT_COSTS } = await import("@/lib/plans");
    await credits.ensure(session.workspaceId, verified.length * CREDIT_COSTS.lead_verified_email);
    const r = await (await import("@/lib/outreach/contacts")).upsertContacts(session.workspaceId, withEmail.map((l) => ({ email: l.email, firstName: l.firstName, lastName: l.lastName, company: l.company, domain: l.domain, title: l.title, linkedinUrl: l.linkedinUrl, phone: l.phone, location: l.location, tags: list(str(fd, "tags")) })), "lead_search");
    if (verified.length) await credits.charge(session.workspaceId, verified.length * CREDIT_COSTS.lead_verified_email, `${verified.length} leads with verified email`, undefined, "lead_verified_email");
    return `${leads.length} people found, ${r.added} added (${verified.length} verified emails).`;
  }, (m) => m);
}

export async function inboxSettings(pid: string, inboxId: string, fd: FormData) {
  return guard(pid, "/outreach/inboxes", async ({ session }) => {
    const db = await getDb();
    await db
      .update(s.inboxes)
      .set({ fromName: str(fd, "fromName") || null, sendAs: str(fd, "sendAs") || null, dailyCap: Math.max(1, Math.min(500, Number(str(fd, "dailyCap")) || 50)), windowStart: str(fd, "windowStart") || "09:00", windowEnd: str(fd, "windowEnd") || "17:00", timezone: str(fd, "timezone") || "UTC", sendDays: fd.getAll("days").map(Number), signature: str(fd, "signature") || null, status: (str(fd, "status") || "active") as "active" })
      .where(and(eq(s.inboxes.id, inboxId), eq(s.inboxes.workspaceId, session.workspaceId)));
  }, "Inbox saved.");
}

export async function inboxRemove(pid: string, inboxId: string) {
  return guard(pid, "/outreach/inboxes", async ({ session }) => {
    const db = await getDb();
    await db.delete(s.inboxes).where(and(eq(s.inboxes.id, inboxId), eq(s.inboxes.workspaceId, session.workspaceId)));
  }, "Inbox removed.");
}

export async function campaignCreate(pid: string, fd: FormData) {
  return guard(pid, (cid: string) => `/outreach/campaigns/${cid}`, async () =>
    (await import("@/lib/outreach/campaigns")).createCampaign(pid, {
      name: str(fd, "name") || "Campaign",
      goal: str(fd, "goal"),
      actionId: str(fd, "actionId") || null,
      subjectTemplate: str(fd, "subject") || undefined,
      bodyTemplate: str(fd, "body") || undefined,
      voiceSample: str(fd, "voice") || undefined,
      followUpDays: Number(str(fd, "followUpDays")) || null,
      inboxIds: fd.getAll("inboxIds").map(String),
    }),
  );
}

async function ownCampaign(pid: string, cid: string) {
  const db = await getDb();
  const [c] = await db.select().from(s.campaigns).where(and(eq(s.campaigns.id, cid), eq(s.campaigns.projectId, pid)));
  if (!c) throw new Error("No such campaign.");
  return c;
}

export async function campaignUpdate(pid: string, cid: string, fd: FormData) {
  return guard(pid, `/outreach/campaigns/${cid}`, async () => {
    await ownCampaign(pid, cid);
    const db = await getDb();
    await db.update(s.campaigns).set({ goal: str(fd, "goal"), subjectTemplate: str(fd, "subject") || null, bodyTemplate: str(fd, "body") || null, voiceSample: str(fd, "voice") || null, followUpDays: Number(str(fd, "followUpDays")) || null, inboxIds: fd.getAll("inboxIds").map(String) }).where(eq(s.campaigns.id, cid));
  }, "Campaign saved.");
}

export async function campaignApprove(pid: string, cid: string, fd: FormData) {
  return guard(pid, `/outreach/campaigns/${cid}`, async () => {
    await ownCampaign(pid, cid);
    const ids = fd.getAll("ids").map(String);
    return (await import("@/lib/outreach/campaigns")).approve(cid, ids.length ? ids : "all");
  }, (r) => `${r.approved} approved and scheduled${r.skipped ? `, ${r.skipped} skipped after verification` : ""}.`);
}

export async function campaignStatus(pid: string, cid: string, status: "active" | "paused" | "done") {
  return guard(pid, `/outreach/campaigns/${cid}`, async () => {
    await ownCampaign(pid, cid);
    await (await import("@/lib/outreach/campaigns")).setCampaignStatus(cid, status);
  });
}

export async function messageEdit(pid: string, cid: string, mid: string, fd: FormData) {
  return guard(pid, `/outreach/campaigns/${cid}`, async () => {
    await ownCampaign(pid, cid);
    await (await import("@/lib/outreach/campaigns")).editMessage(mid, { subject: str(fd, "subject"), body: str(fd, "body"), cc: str(fd, "cc") || null, bcc: str(fd, "bcc") || null });
  }, "Draft saved.");
}

export async function inboxSyncNow(pid: string, inboxId: string) {
  return guard(pid, "/outreach/inbox", async ({ session }) => {
    const db = await getDb();
    const [b] = await db.select().from(s.inboxes).where(and(eq(s.inboxes.id, inboxId), eq(s.inboxes.workspaceId, session.workspaceId)));
    if (!b) throw new Error("No such inbox.");
    await (await import("@/lib/outreach/campaigns")).syncInbox(b.id);
  }, "Inbox synced.");
}

// --- Social ------------------------------------------------------------------------
export async function monitorCreate(pid: string, fd: FormData) {
  return guard(pid, "/social", async () => {
    const { createMonitor } = await import("@/lib/social");
    const { enqueue } = await import("@/lib/jobs/queue");
    const mid = await createMonitor(pid, { name: str(fd, "name") || "Monitor", terms: list(str(fd, "terms")), excludeTerms: list(str(fd, "exclude")), platforms: fd.getAll("platforms").map(String) as SocialPlatform[] });
    await enqueue("social", { monitorId: mid }, { maxAttempts: 1 });
  }, "Monitor added. The first check runs now.");
}

export async function monitorRun(pid: string, mid: string) {
  return guard(pid, "/social", async () => {
    const { runMonitor } = await import("@/lib/social");
    const db = await getDb();
    const [m] = await db.select().from(s.socialMonitors).where(and(eq(s.socialMonitors.id, mid), eq(s.socialMonitors.projectId, pid)));
    if (!m) throw new Error("No such monitor.");
    return runMonitor(m.id);
  }, (r) => `${r.added} new posts${r.errors?.length ? `. ${r.errors.join("; ")}` : ""}.`);
}

export async function monitorToggle(pid: string, mid: string) {
  return guard(pid, "/social", async () => {
    const db = await getDb();
    const [m] = await db.select().from(s.socialMonitors).where(and(eq(s.socialMonitors.id, mid), eq(s.socialMonitors.projectId, pid)));
    if (m) await db.update(s.socialMonitors).set({ status: m.status === "active" ? "paused" : "active" }).where(eq(s.socialMonitors.id, m.id));
  });
}

async function ownPost(pid: string, postId: string) {
  const db = await getDb();
  const [p] = await db.select().from(s.socialPosts).where(and(eq(s.socialPosts.id, postId), eq(s.socialPosts.projectId, pid)));
  if (!p) throw new Error("No such post.");
}

export async function postReply(pid: string, postId: string) {
  return guard(pid, `/social?post=${postId}`, async () => {
    await ownPost(pid, postId);
    await (await import("@/lib/social")).draftReply(postId);
  }, "Reply drafted.");
}

export async function postStatus(pid: string, postId: string, status: "new" | "replied" | "ignored") {
  return guard(pid, "/social", async () => {
    await ownPost(pid, postId);
    const db = await getDb();
    await db.update(s.socialPosts).set({ status }).where(eq(s.socialPosts.id, postId));
  });
}

export async function postToPlan(pid: string, postId: string) {
  return guard(pid, (aid: string) => `/plan/${aid}`, async () => {
    await ownPost(pid, postId);
    return (await import("@/lib/social")).addPostToPlan(postId);
  }, "Added to the plan.");
}

// --- Workflows -------------------------------------------------------------------
export async function workflowFromRecipe(pid: string, recipeId: string) {
  return guard(pid, (wid: string) => `/workflows/${wid}`, async () => {
    const wf = await import("@/lib/workflows");
    const r = wf.RECIPES.find((x) => x.id === recipeId);
    if (!r) throw new Error("Unknown recipe.");
    return wf.createWorkflow(pid, { name: r.name, description: r.description, recipe: r.id, steps: r.steps(), schedule: r.schedule, approvalMode: r.approvalMode, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  }, "Workflow created. It is active on its schedule; run it now to try it.");
}

export async function workflowDesign(pid: string, fd: FormData) {
  const request = str(fd, "request");
  const answers = str(fd, "answers");
  return guard(
    pid,
    (r: { questions: string[]; wid?: string }) => (r.wid ? `/workflows/${r.wid}` : `/workflows?request=${encodeURIComponent(request)}&questions=${encodeURIComponent(JSON.stringify(r.questions))}`),
    async () => {
      const wf = await import("@/lib/workflows");
      const d = await wf.designWorkflow(pid, request, answers || undefined);
      if (d.questions.length) return { questions: d.questions };
      const wid = await wf.createWorkflow(pid, { ...d.workflow, recipe: null, timezone: str(fd, "tz") || "UTC" });
      return { questions: [], wid };
    },
  );
}

async function ownWorkflow(pid: string, wid: string) {
  const db = await getDb();
  const [w] = await db.select().from(s.workflows).where(and(eq(s.workflows.id, wid), eq(s.workflows.projectId, pid)));
  if (!w) throw new Error("No such workflow.");
  return w;
}

export async function workflowRun(pid: string, wid: string, replace: boolean) {
  return guard(pid, `/workflows/${wid}`, async () => {
    await ownWorkflow(pid, wid);
    try {
      return await (await import("@/lib/workflows")).startRun(wid, "manual", { replace });
    } catch (e) {
      if ((e as Error).constructor.name === "WorkflowConflictError" || /already has a run/.test((e as Error).message)) redirect(path(pid, `/workflows/${wid}?conflict=1`));
      throw e;
    }
  }, "Run started.");
}

export async function workflowSaveSteps(pid: string, wid: string, fd: FormData) {
  return guard(pid, `/workflows/${wid}`, async () => {
    const w = await ownWorkflow(pid, wid);
    const raw = str(fd, "steps");
    const steps = JSON.parse(raw) as WorkflowStep[];
    for (const st of steps) if (!st.id) st.id = id("stp");
    const kind = str(fd, "scheduleKind");
    const schedule: WorkflowSchedule = kind === "daily" ? { kind, time: str(fd, "time") || "09:00" } : kind === "weekly" ? { kind, time: str(fd, "time") || "09:00", weekday: Number(str(fd, "weekday")) } : { kind: "manual" };
    await (await import("@/lib/workflows")).updateWorkflow(w.id, { name: str(fd, "name") || w.name, steps, schedule, timezone: str(fd, "timezone") || w.timezone, approvalMode: (str(fd, "approvalMode") || w.approvalMode) as "never" });
  }, "Workflow saved.");
}

export async function workflowToggle(pid: string, wid: string) {
  return guard(pid, `/workflows/${wid}`, async () => {
    const w = await ownWorkflow(pid, wid);
    await (await import("@/lib/workflows")).updateWorkflow(w.id, { status: w.status === "active" ? "paused" : "active" });
  });
}

export async function workflowDelete(pid: string, wid: string) {
  return guard(pid, "/workflows", async () => {
    await ownWorkflow(pid, wid);
    const db = await getDb();
    await db.delete(s.workflows).where(eq(s.workflows.id, wid));
  }, "Workflow deleted.");
}

export async function runControl(pid: string, wid: string, runId: string, op: "approve" | "cancel" | "resume") {
  return guard(pid, `/workflows/${wid}`, async ({ session }) => {
    await ownWorkflow(pid, wid);
    const wf = await import("@/lib/workflows");
    if (op === "approve") await wf.approveRun(runId, session.userId);
    if (op === "cancel") await wf.cancelRun(runId);
    if (op === "resume") await wf.resumeRun(runId);
  });
}

// --- Content delivery and opportunities -------------------------------------------
export async function planNow(pid: string, fd: FormData) {
  return guard(pid, "/content", async () => (await import("@/lib/content/opportunities")).planBatch(pid, Number(str(fd, "count")) || 3), (r) => (r.started.length ? `Drafting ${r.started.length} page${r.started.length === 1 ? "" : "s"}.` : r.reason ?? "Nothing to draft."));
}

export async function destinationAdd(pid: string, fd: FormData) {
  return guard(pid, "/integrations", async () => {
    const d = await import("@/lib/content/delivery");
    const did = await d.createDestination(pid, "webflow");
    await d.configureWebflow(pid, did, { token: str(fd, "token"), collectionId: str(fd, "collectionId"), publicRoutePattern: str(fd, "publicRoutePattern") || undefined });
  }, "Webflow connected.");
}

export async function destinationPolicy(pid: string, did: string, fd: FormData) {
  return guard(pid, "/integrations", async () => (await import("@/lib/content/delivery")).setPolicy(pid, did, { autoPublish: fd.get("autoPublish") === "on", cadence: (str(fd, "cadence") || "weekly") as "weekly" }), "Publishing policy saved.");
}

export async function destinationRemove(pid: string, did: string) {
  return guard(pid, "/integrations", async () => (await import("@/lib/content/delivery")).removeDestination(pid, did), "Destination removed.");
}

export async function contentPublish(pid: string, cid: string, fd: FormData) {
  return guard(pid, `/content/${cid}`, async () => {
    const when = str(fd, "publishAt");
    return (await import("@/lib/content/delivery")).publish(pid, cid, str(fd, "destinationId"), when ? { at: new Date(when) } : { now: true });
  }, (r) => (r ? "Scheduled. A pull request opens at that time." : "Done."));
}

export async function contentCancel(pid: string, cid: string, did: string) {
  return guard(pid, `/content/${cid}`, async () => (await import("@/lib/content/delivery")).cancel(pid, cid, did, true), "Publishing cancelled.");
}

export async function contentMarkPublished(pid: string, cid: string, fd: FormData) {
  return guard(pid, `/content/${cid}`, async () => (await import("@/lib/content/delivery")).markPublished(pid, cid, str(fd, "url")), "Marked live. The action will be checked.");
}

export async function contentRestore(pid: string, cid: string) {
  return guard(pid, `/content/${cid}`, async () => (await import("@/lib/content/opportunities")).restoreContent(pid, cid), "Restored.");
}

export async function slideshowCreate(pid: string, fd: FormData) {
  return guard(pid, (sid: string) => `/content/slideshows?show=${sid}`, async () => (await import("@/lib/content/slideshow")).createSlideshow(pid, str(fd, "topic"), (str(fd, "style") || "light") as "light"));
}

export async function sendActionToAgent(pid: string, actionId: string) {
  return guard(pid, (r: { tid: string }) => `/chat/${r.tid}`, async ({ session }) => {
    const db = await getDb();
    const [a] = await db.select().from(s.actions).where(and(eq(s.actions.id, actionId), eq(s.actions.projectId, pid)));
    if (!a) throw new Error("No such action.");
    const { createThread, sendMessage } = await import("@/lib/chat/agent");
    const tid = await createThread({ workspaceId: session.workspaceId, userId: session.userId, projectId: pid, source: "action", actionId: a.id, title: a.title });
    await sendMessage(tid, `Do this plan item end to end, then report it done with complete_action.\n\nAction ${a.id}: ${a.title}\nWhy: ${a.why}\n${a.details.map((d) => `- ${d}`).join("\n")}\n\nRead it with get_action first. Ask me before spending more than 65 credits or sending anything.`);
    return { tid };
  });
}

// --- Developer ---------------------------------------------------------------------
export async function revokeKey(pid: string, keyId: string) {
  return guard(pid, "/developer", async ({ session }) => {
    const db = await getDb();
    await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(and(eq(s.apiKeys.id, keyId), eq(s.apiKeys.workspaceId, session.workspaceId)));
  }, "Revoked.");
}

export async function createKey(pid: string, fd: FormData) {
  return guard(pid, (k: string) => `/developer?newKey=${encodeURIComponent(k)}`, async ({ session }) => (await import("@/lib/auth")).issueApiKey(session.workspaceId, session.userId, str(fd, "name") || "API key"));
}
