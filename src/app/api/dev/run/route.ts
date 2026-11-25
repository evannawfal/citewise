import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { emailSignInAllowed, getSession } from "@/lib/auth";
import { getDb, schema as s } from "@/db";

// Development only: trigger background work for the signed-in workspace.
export async function GET(req: NextRequest) {
  if (!emailSignInAllowed() || process.env.NODE_ENV === "production") return new NextResponse("Not found", { status: 404 });
  const sess = await getSession();
  if (!sess) return new NextResponse("Sign in first", { status: 401 });
  if (req.nextUrl.searchParams.get("op") === "realtest") {
    // Small live check: suggested setup, then N prompts on ChatGPT only
    const { suggestSetup } = await import("@/lib/services/onboarding");
    const { createProject } = await import("@/lib/services/projects");
    const { createRun } = await import("@/lib/scans");
    const domain = req.nextUrl.searchParams.get("domain") ?? "freshbooks.com";
    const n = Number(req.nextUrl.searchParams.get("n") ?? 5);
    const sug = await suggestSetup({ domain, market: "United States", count: 12 });
    const s = sug.suggestion;
    const pid = await createProject({
      workspaceId: sess.workspaceId, name: s.brandName, domain, market: "United States", locale: "en-US",
      description: s.description, audience: s.audience, aliases: s.aliases, products: s.products, facts: s.facts,
      competitors: s.competitors.slice(0, 5), prompts: s.prompts.slice(0, n), platforms: ["chatgpt"], cadence: "manual",
    });
    const run = await createRun(pid, "onboarding");
    return NextResponse.json({ pid, run, siteRead: sug.siteRead, note: sug.note, suggestion: { ...s, prompts: s.prompts.slice(0, n) } });
  }
  const pid = req.nextUrl.searchParams.get("project") ?? "";
  const db = await getDb();
  const [p] = await db.select().from(s.projects).where(and(eq(s.projects.id, pid), eq(s.projects.workspaceId, sess.workspaceId)));
  if (!p) return new NextResponse("Not found", { status: 404 });
  const op = req.nextUrl.searchParams.get("op");
  if (op === "research") {
    const { startResearch } = await import("@/lib/research");
    return NextResponse.json({ researchRunId: await startResearch(pid, "manual") });
  }
  if (op === "reanalyze") {
    const { reanalyzeProject } = await import("@/lib/analyzer");
    const { rescorePrompts } = await import("@/lib/services/prompts");
    await rescorePrompts(pid);
    return NextResponse.json({ answers: await reanalyzeProject(pid) });
  }
  if (op === "credits") {
    const { grant } = await import("@/lib/credits");
    await grant(sess.workspaceId, Number(req.nextUrl.searchParams.get("n") ?? 2000), "Development top-up", "topup");
    return NextResponse.json({ ok: true });
  }
  if (op === "apikey") {
    const { issueApiKey } = await import("@/lib/auth");
    return NextResponse.json({ key: await issueApiKey(sess.workspaceId, sess.userId, "dev script") });
  }
  return new NextResponse("Unknown op", { status: 400 });
}
