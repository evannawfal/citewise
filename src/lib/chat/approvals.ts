import { and, eq, sql } from "drizzle-orm";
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

// What a person needs to decide: ids become names where the id's table is
// known, lists become counts, and nothing is cut without saying how much.
// Lookups join the project so an id from another workspace resolves to nothing.
const NOUNS: Record<string, [string, string]> = { campaignId: ["Campaign", "campaigns"], contentId: ["Page", "pages"], destinationId: ["Destination", "destinations"], promptId: ["Prompt", "prompts"], actionId: ["Plan item", "plan items"], opportunityId: ["Plan item", "plan items"], workflowId: ["Workflow", "workflows"], runId: ["Workflow run", "workflow runs"], changeId: ["Site change", "site changes"], messageIds: ["Email", "emails"], contactIds: ["Contact", "contacts"] };

async function nameFor(workspaceId: string, key: string, value: string): Promise<string | null> {
  const db = await getDb();
  const inWorkspace = eq(s.projects.workspaceId, workspaceId);
  let rows: { v: string | null }[] = [];
  if (key === "campaignId") rows = await db.select({ v: s.campaigns.name }).from(s.campaigns).innerJoin(s.projects, eq(s.projects.id, s.campaigns.projectId)).where(and(eq(s.campaigns.id, value), inWorkspace));
  else if (key === "contentId") rows = await db.select({ v: s.content.title }).from(s.content).innerJoin(s.projects, eq(s.projects.id, s.content.projectId)).where(and(eq(s.content.id, value), inWorkspace));
  else if (key === "destinationId") rows = await db.select({ v: sql<string>`coalesce(${s.destinations.displayName}, ${s.destinations.platform})` }).from(s.destinations).innerJoin(s.projects, eq(s.projects.id, s.destinations.projectId)).where(and(eq(s.destinations.id, value), inWorkspace));
  else if (key === "promptId") rows = await db.select({ v: s.promptVersions.text }).from(s.prompts).innerJoin(s.projects, eq(s.projects.id, s.prompts.projectId)).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(and(eq(s.prompts.id, value), inWorkspace));
  else if (key === "actionId" || key === "opportunityId") rows = await db.select({ v: s.actions.title }).from(s.actions).innerJoin(s.projects, eq(s.projects.id, s.actions.projectId)).where(and(eq(s.actions.id, value), inWorkspace));
  else if (key === "workflowId") rows = await db.select({ v: s.workflows.name }).from(s.workflows).innerJoin(s.projects, eq(s.projects.id, s.workflows.projectId)).where(and(eq(s.workflows.id, value), inWorkspace));
  else if (key === "runId") rows = await db.select({ v: s.workflows.name }).from(s.workflowRuns).innerJoin(s.workflows, eq(s.workflows.id, s.workflowRuns.workflowId)).innerJoin(s.projects, eq(s.projects.id, s.workflows.projectId)).where(and(eq(s.workflowRuns.id, value), inWorkspace));
  else if (key === "changeId") rows = await db.select({ v: sql<string>`coalesce(${s.siteChanges.summary}, ${s.siteChanges.filePath})` }).from(s.siteChanges).innerJoin(s.projects, eq(s.projects.id, s.siteChanges.projectId)).where(and(eq(s.siteChanges.id, value), inWorkspace));
  return rows[0]?.v ?? null;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}... (${text.length - max} more characters)` : text);
const ARGS_BUDGET = 400;

async function describeArg(workspaceId: string, key: string, value: unknown): Promise<string> {
  const noun = NOUNS[key];
  if (Array.isArray(value)) {
    const n = value.length;
    const label = noun ? noun[1] : key;
    const shown = value.every((x) => typeof x === "string" || typeof x === "number") && !noun ? value.map(String).join(", ") : "";
    return `${label}: ${n} ${n === 1 ? "item" : "items"}${shown && shown.length <= 80 ? ` (${shown})` : ""}`;
  }
  if (noun && typeof value === "string") {
    const name = await nameFor(workspaceId, key, value);
    return name ? `${noun[0]}: "${clip(name, 120)}"` : `${noun[0]}: ${value} (not found in this workspace)`;
  }
  return `${key}: ${clip(typeof value === "string" ? value : JSON.stringify(value), 200)}`;
}

export async function describeApproval(workspaceId: string, tool: Pick<ChatTool, "name" | "description" | "costNote">, input: Record<string, unknown>) {
  const kind = GATED[tool.name];
  const first = tool.description.split(/(?<=\.)\s/)[0].replace(/\s*\(read only\)$/, "");
  const parts: string[] = [];
  for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== null && v !== "") parts.push(await describeArg(workspaceId, k, v));
  let used = 0;
  const shown: string[] = [];
  for (const p of parts) {
    if (shown.length && used + p.length > ARGS_BUDGET) break;
    shown.push(p);
    used += p.length + 2;
  }
  const more = parts.length - shown.length;
  const details = shown.length ? ` ${shown.join(", ")}${more ? `, and ${more} more ${more === 1 ? "setting" : "settings"} not shown here` : ""}.` : "";
  return `${LABEL[kind]}. ${first}${tool.costNote ? ` Cost: ${tool.costNote}.` : ""}${details}`;
}

export async function requestApproval(ctx: ToolCtx, tool: ChatTool, input: Record<string, unknown>) {
  const db = await getDb();
  const aid = id("apr");
  const summary = await describeApproval(ctx.workspaceId, tool, input);
  await db.insert(s.chatApprovals).values({ id: aid, threadId: ctx.threadId, workspaceId: ctx.workspaceId, toolName: tool.name, input, summary });
  return { approvalId: aid, summary };
}

// Tool output is data from outside. It is fenced so the model can tell it
// apart from instructions, and a fence inside the text cannot close it.
export function fence(name: string, text: string) {
  return `<tool_output name="${name}">\n${text.replace(/<\/?tool_output/gi, (m) => m.replace(/</g, "&lt;"))}\n</tool_output>`;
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
