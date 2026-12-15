import { NextResponse, type NextRequest } from "next/server";
import { createSession, emailSignInAllowed, ensureWorkspace, findOrCreateUser } from "@/lib/auth";
import { createDemoProject } from "@/lib/services/projects";

// Development only: sign in as an email without a form, for scripted checks.
export async function GET(req: NextRequest) {
  if (!emailSignInAllowed() || process.env.NODE_ENV === "production") return new NextResponse("Not found", { status: 404 });
  const email = req.nextUrl.searchParams.get("email") ?? "dev@vayl.local";
  const user = await findOrCreateUser(email);
  await createSession(user.id, { team: true });
  if (req.nextUrl.searchParams.get("demo") === "1") {
    const pid = await createDemoProject(await ensureWorkspace(user.id, "My workspace"));
    return NextResponse.redirect(new URL(`/p/${pid}`, req.url));
  }
  return NextResponse.redirect(new URL(req.nextUrl.searchParams.get("next") ?? "/", req.url));
}
