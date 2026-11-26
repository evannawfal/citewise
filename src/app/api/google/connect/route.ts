import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { authUrl, googleConnectConfigured, type Purpose } from "@/lib/google";
import { appUrl } from "@/lib/notify";

// Start connecting Gmail (sending inbox) or Search Console.
export async function GET(req: NextRequest) {
  const sess = await getSession();
  if (!sess) return NextResponse.redirect(appUrl("/signin"));
  const purpose = req.nextUrl.searchParams.get("purpose") as Purpose;
  const returnTo = req.nextUrl.searchParams.get("returnTo") ?? "/";
  if (!googleConnectConfigured()) return NextResponse.redirect(appUrl(`${returnTo}?notice=${encodeURIComponent("Google is not configured. Set AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET.")}`));
  if (purpose !== "gmail" && purpose !== "search_console") return new NextResponse("Bad purpose", { status: 400 });
  return NextResponse.redirect(authUrl({ purpose, workspaceId: sess.workspaceId, userId: sess.userId, returnTo: returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/", projectId: req.nextUrl.searchParams.get("projectId") ?? undefined }));
}
