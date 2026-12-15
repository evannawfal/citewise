import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { createSession, findOrCreateUser } from "@/lib/auth";
import { canSignIn, isAccessAdmin } from "@/lib/access";
import { appUrl } from "@/lib/notify";

export async function GET(req: NextRequest) {
  const fail = (m: string) => NextResponse.redirect(appUrl(`/signin?error=${encodeURIComponent(m)}`));
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const jar = await cookies();
  if (!code || !state || state !== jar.get("vayl_oauth_state")?.value) return fail("Sign-in expired. Try again.");
  jar.delete("vayl_oauth_state");
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.AUTH_GOOGLE_ID!,
      client_secret: process.env.AUTH_GOOGLE_SECRET!,
      redirect_uri: appUrl("/api/auth/google/callback"),
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) return fail("Google did not accept the sign-in.");
  const tok = (await tokenRes.json()) as { access_token: string };
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${tok.access_token}` } });
  const info = (await infoRes.json()) as { email?: string; email_verified?: boolean; name?: string };
  if (!info.email || !info.email_verified) return fail("Your Google account has no verified email.");
  const next = jar.get("vayl_next")?.value;
  jar.delete("vayl_next");
  if (!(await canSignIn(info.email, next))) return NextResponse.redirect(appUrl("/request-access?from=signin"));
  const user = await findOrCreateUser(info.email, info.name);
  await createSession(user.id, { team: isAccessAdmin(info.email) });
  return NextResponse.redirect(appUrl(next && next.startsWith("/") && !next.startsWith("//") ? next : "/"));
}
