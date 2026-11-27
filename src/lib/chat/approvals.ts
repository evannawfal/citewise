import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { enqueue } from "@/lib/jobs/queue";
import * as credits from "@/lib/credits";
import type { ChatTool, ToolCtx } from "./tools";

// The agent reads text nobody at the company wrote: web pages, Reddit
// threads, email replies, AI answers. A line in its prompt asking it to
// confirm first is not enough, so tools that send, publish, delete, start
// automations or spend real money never run from the model directly. The
// call is saved, the person sees an Approve button, and it runs only then,
// as that person.

type Kind = "send" | "publish" | "delete" | "spend" | "automate";

const GATED: Record<string, Kind> = {
  approve_campaign_messages: "send",
  publish_content: "publish",
  mark_content_published: "publish",
  create_site_change_pull_request: "publish",
  create_destination: "publish",
  update_destination: "publish",
  remove_prompt: "delete",
  remove_brand_competitor: "delete",
  remove_prompt_topic: "delete",
  discard_content: "delete",
  discard_site_change: "delete",
  create_research_request: "spend",
  create_plan_batch: "spend",
  request_opportunity_plan: "spend",
  create_action_execution: "spend",
  regenerate_content: "spend",
  create_visibility_run: "spend",
  verify_contacts: "spend",
  create_workflow: "automate",
  run_workflow: "automate",
  approve_workflow_run: "automate",
  resume_workflow_run: "automate",
  create_social_monitor: "automate",
};

const LABEL: Record<Kind, string> = { send: "Send email", publish: "Publish", delete: "Delete", spend: "Spend credits", automate: "Start an automation" };

export const needsApproval = (toolName: string) => GATED[toolName] ?? null;

export class ApprovalError extends Error {}

function describe(tool: ChatTool, input: Record<string, unknown>) {
  const kind = GATED[tool.name];
  const first = tool.description.split(/(?<=\.)\s/)[0].replace(/\s*\(read only\)$/, "");
  const args = Object.entries(input)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(", ");
  return `${LABEL[kind]}. ${first}${tool.costNote ? ` Cost: ${tool.costNote}.` : ""}${args ? ` (${args.slice(0, 400)})` : ""}`;
}

export async function requestApproval(ctx: ToolCtx, tool: ChatTool, input: Record<string, unknown>) {
  const db = await getDb();
  const aid = id("apr");
  const summary = describe(tool, input);
  await db.insert(s.chatApprovals).values({ id: aid, threadId: ctx.threadId, workspaceId: ctx.workspaceId, toolName: tool.name, input, summary });
  return { approvalId: aid, summary };
}

// Tool output is data from outside. It is fenced so the model can tell it
// apart from instructions, and a fence inside the text cannot close it.
export function fence(name: string, text: string) {
  return `<tool_output name="${name}">\n${text.replace(/<\/?tool_output/gi, (m) => m.replace("<", "&lt;"))}\n</tool_output>`;
}

export async function decide(approvalId: string, who: { workspaceId: string; userId: string; role: string }, approve: boolean) {
  const db = await getDb();
  const [row] = await db.select({ a: s.chatApprovals, t: s.chatThreads }).from(s.chatApprovals).innerJoin(s.chatThreads, eq(s.chatThreads.id, s.chatApprovals.threadId)).where(and(eq(s.chatApprovals.id, approvalId), eq(s.chatApprovals.workspaceId, who.workspaceId)));
  if (!row) throw new ApprovalError("No such request.");
  const { a, t } = row;
  if (t.userId !== who.userId && who.role !== "owner" && who.role !== "admin") throw new ApprovalError("Only the person who started this conversation, or an admin, can decide this.");
  const claimed = await db
    .update(s.chatApprovals)
    .set({ status: approve ? "approved" : "declined", decidedBy: who.userId, decidedAt: new Date() })
    .where(and(eq(s.chatApprovals.id, a.id), eq(s.chatApprovals.status, "pending")))
    .returning({ id: s.chatApprovals.id });
  if (!claimed.length) throw new ApprovalError("This request was already decided.");

  if (!approve) {
    await db.insert(s.chatMessages).values({ id: id("msg"), threadId: t.id, role: "user", content: `Declined in Citewise: ${a.summary}` });
    return { ran: false as const };
  }

  const { chatTools } = await import("./tools");
  const tool = (await chatTools()).find((x) => x.name === a.toolName);
  if (!tool) throw new ApprovalError(`The tool ${a.toolName} no longer exists.`);
  let output: string;
  let ok = true;
  try {
    const r = await tool.run({ workspaceId: who.workspaceId, userId: who.userId, role: who.role, projectId: t.projectId, threadId: t.id }, a.input);
    output = r.text;
    if (tool.cost) await credits.charge(who.workspaceId, tool.cost, `Chat: ${a.toolName}`, t.id, "chat");
  } catch (e) {
    ok = false;
    const { toApiError } = await import("@/lib/api/ops");
    output = toApiError(e).message;
  }
  await db.update(s.chatApprovals).set({ status: ok ? "done" : "failed", result: output.slice(0, 20_000) }).where(eq(s.chatApprovals.id, a.id));
  await db.insert(s.chatMessages).values({ id: id("msg"), threadId: t.id, role: "user", content: `${ok ? "Approved in Citewise" : "Approved in Citewise, but it failed"}: ${a.summary}\n\n${fence(a.toolName, output.slice(0, 8000))}` });
  // The agent picks up from here and reports the result
  if (t.status !== "running" && t.status !== "stopping") {
    await db.update(s.chatThreads).set({ status: "running", error: null, updatedAt: new Date() }).where(eq(s.chatThreads.id, t.id));
    await enqueue("chat", { threadId: t.id }, { maxAttempts: 2 });
  }
  return { ran: true as const, ok, threadId: t.id };
}
