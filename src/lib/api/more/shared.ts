import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { ApiError, project, type Ctx } from "../common";

// Checks and enums shared by the operations in this folder.

export const CATEGORY = z.enum(["action_required", "error", "status_update", "insight", "completion"]);
export const CHANNEL = z.enum(["chat", "email", "slack", "discord", "telegram", "whatsapp"]);
export const actor = (ctx: Ctx) => `api:${ctx.auth.userId}`;

export async function ownContent(ctx: Ctx, contentId: string) {
  const p = await project(ctx);
  const db = await getDb();
  const [c] = await db.select().from(s.content).where(and(eq(s.content.id, contentId), eq(s.content.projectId, p.id)));
  if (!c) throw new ApiError(404, "not_found", "No such content");
  return { p, c };
}

export async function ownPrompt(ctx: Ctx, promptId: string) {
  const p = await project(ctx);
  const db = await getDb();
  const [row] = await db.select({ pr: s.prompts, text: s.promptVersions.text, version: s.promptVersions.version }).from(s.prompts).leftJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(and(eq(s.prompts.id, promptId), eq(s.prompts.projectId, p.id)));
  if (!row) throw new ApiError(404, "not_found", "No such prompt");
  return { p, ...row };
}

export async function ownCampaign(ctx: Ctx, campaignId: string) {
  const db = await getDb();
  const [c] = await db.select().from(s.campaigns).where(and(eq(s.campaigns.id, campaignId), eq(s.campaigns.projectId, (await project(ctx)).id)));
  if (!c) throw new ApiError(404, "not_found", "No such campaign");
  return c;
}

export async function ownPost(ctx: Ctx, postId: string) {
  const db = await getDb();
  const [p] = await db.select().from(s.socialPosts).where(and(eq(s.socialPosts.id, postId), eq(s.socialPosts.projectId, (await project(ctx)).id)));
  if (!p) throw new ApiError(404, "not_found", "No such post");
  return p;
}

export async function ownWorkflow(ctx: Ctx, workflowId: string) {
  const db = await getDb();
  const [w] = await db.select().from(s.workflows).where(and(eq(s.workflows.id, workflowId), eq(s.workflows.projectId, (await project(ctx)).id)));
  if (!w) throw new ApiError(404, "not_found", "No such workflow");
  return w;
}

export async function ownRun(ctx: Ctx, runId: string) {
  const db = await getDb();
  const [r] = await db.select().from(s.workflowRuns).where(and(eq(s.workflowRuns.id, runId), eq(s.workflowRuns.projectId, (await project(ctx)).id)));
  if (!r) throw new ApiError(404, "not_found", "No such run");
  return r;
}
