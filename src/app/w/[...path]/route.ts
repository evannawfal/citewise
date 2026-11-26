import { NextResponse, type NextRequest } from "next/server";
import { getSession, workspaceProjects } from "@/lib/auth";
import { appUrl } from "@/lib/notify";

// Workspace links in emails and API responses (/w/billing) resolve to the
// newest project's page, since workspace pages live inside a project shell.
export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const sess = await getSession();
  if (!sess) return NextResponse.redirect(appUrl(`/signin?next=${encodeURIComponent(req.nextUrl.pathname)}`));
  const [p] = await workspaceProjects(sess.workspaceId);
  if (!p) return NextResponse.redirect(appUrl("/onboarding"));
  const sub = path.filter((x) => /^[a-z-]+$/.test(x)).join("/");
  return NextResponse.redirect(appUrl(`/p/${p.id}/${sub}${req.nextUrl.search}${req.nextUrl.hash}`));
}
