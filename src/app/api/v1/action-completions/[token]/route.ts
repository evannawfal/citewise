import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { completeAction } from "@/lib/actions/execute";
import { apiError, json } from "@/lib/api/http";
import { randomHex } from "@/lib/ids";

// The link at the end of every copied prompt: an agent reports the work done
// without an API key. The token only allows completing that one action.
export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const requestId = `req_${randomHex(8)}`;
  const { token } = await ctx.params;
  if (!/^[a-f0-9]{32}$/.test(token)) return apiError(404, "not_found", "Unknown completion token", requestId);
  const db = await getDb();
  const [a] = await db.select().from(s.actions).where(eq(s.actions.completionToken, token));
  if (!a) return apiError(404, "not_found", "Unknown completion token", requestId);
  let url: string | null = null;
  try {
    const body = await req.json();
    if (typeof body?.url === "string" && /^https?:\/\//.test(body.url)) url = body.url;
  } catch {
    /* body is optional */
  }
  try {
    await completeAction(a.id, "agent (completion link)", url);
  } catch (e) {
    return apiError(409, "conflict", (e as Error).message, requestId);
  }
  return json({ actionId: a.id, status: "done", url }, 200, {}, requestId);
}
