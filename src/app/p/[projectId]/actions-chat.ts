"use server";

import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { str, done, guard } from "@/lib/action-helpers";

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

export async function chatApproval(pid: string, threadId: string, approvalId: string, approve: boolean) {
  return guard(pid, `/chat/${threadId}`, async ({ session }) => (await import("@/lib/chat/approvals")).decide(approvalId, session, approve), (r) => (!r.ran ? "Declined." : r.ok ? "Approved and done." : "Approved, but it failed. The reply explains."));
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
