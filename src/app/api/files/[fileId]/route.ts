import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { getSession } from "@/lib/auth";

// Files the agent wrote in a chat (CSV, Markdown, JSON), for the workspace
// that owns them.
export async function GET(_req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  const sess = await getSession();
  if (!sess) return new NextResponse("Sign in", { status: 401 });
  const { fileId } = await ctx.params;
  const db = await getDb();
  const [f] = await db.select().from(s.chatFiles).where(and(eq(s.chatFiles.id, fileId), eq(s.chatFiles.workspaceId, sess.workspaceId)));
  if (!f) return new NextResponse("Not found", { status: 404 });
  const safe = f.name.replace(/[^\w.\- ]+/g, "_");
  return new NextResponse(f.content, { headers: { "content-type": `${f.mime}; charset=utf-8`, "content-disposition": `attachment; filename="${safe}"`, "x-content-type-options": "nosniff" } });
}
