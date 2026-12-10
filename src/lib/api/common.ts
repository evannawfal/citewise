import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";

export type ApiAuth = { workspaceId: string; userId: string; role: string };
export type Ctx = { auth: ApiAuth; projectHeader: string | null };

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export async function project(ctx: Ctx) {
  const db = await getDb();
  const where = ctx.projectHeader
    ? and(eq(s.projects.id, ctx.projectHeader), eq(s.projects.workspaceId, ctx.auth.workspaceId), isNull(s.projects.archivedAt))
    : and(eq(s.projects.workspaceId, ctx.auth.workspaceId), isNull(s.projects.archivedAt));
  const [p] = await db.select().from(s.projects).where(where).orderBy(desc(s.projects.createdAt)).limit(1);
  if (!p) throw new ApiError(404, "not_found", ctx.projectHeader ? "X-Citewise-Project is not an active project in this workspace" : "This workspace has no project yet");
  return p;
}

export async function ownAction(ctx: Ctx, actionId: string) {
  const p = await project(ctx);
  const db = await getDb();
  const [a] = await db.select().from(s.actions).where(and(eq(s.actions.id, actionId), eq(s.actions.projectId, p.id)));
  if (!a) throw new ApiError(404, "not_found", "No such action in this project");
  return { p, a };
}

export const page = <T,>(items: T[], limit = 100, cursor?: string) => {
  const off = cursor ? Number(Buffer.from(cursor, "base64url").toString()) || 0 : 0;
  const slice = items.slice(off, off + limit);
  const next = off + limit < items.length ? Buffer.from(String(off + limit)).toString("base64url") : null;
  return { slice, pageInfo: { limit, hasNextPage: !!next, nextCursor: next, totalCount: items.length } };
};

export const Range = z.coerce.number().refine((n) => [7, 30, 90].includes(n), "rangeDays must be 7, 30 or 90").default(30);
// A yes/no input that may arrive as a query string. Coercing with Boolean()
// would read the text "false" as true.
export const Flag = z.preprocess((v) => (v === "true" || v === "1" ? true : v === "false" || v === "0" ? false : v), z.boolean());

export const Paging = { limit: z.coerce.number().int().min(1).max(100).default(100), cursor: z.string().optional() };


export type Op = {
  name: string; // MCP tool name
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string; // REST path under /v1, with {params}
  description: string;
  input: z.ZodObject<z.ZodRawShape>;
  write?: boolean;
  public?: boolean;
  // Refused when called with an API key (needs a signed-in person)
  sessionOnly?: boolean;
  // Credits it can spend, shown to agents before they call it
  cost?: string;
  run: (ctx: Ctx, input: Record<string, unknown>) => Promise<unknown>;
};

