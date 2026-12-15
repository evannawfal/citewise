import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomHex } from "@/lib/ids";
import { appUrl } from "@/lib/notify";

// Google OAuth: redirect to consent with a state cookie (no passwords stored).
export async function GET(req: Request) {
  const id = process.env.AUTH_GOOGLE_ID;
  if (!id) return NextResponse.redirect(appUrl("/signin?error=Google%20sign-in%20is%20not%20configured"));
  const state = randomHex(16);
  const jar = await cookies();
  jar.set("vayl_oauth_state", state, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600, secure: process.env.NODE_ENV === "production" });
  const next = new URL(req.url).searchParams.get("next");
  if (next && next.startsWith("/") && !next.startsWith("//")) jar.set("vayl_next", next, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600, secure: process.env.NODE_ENV === "production" });
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", id);
  u.searchParams.set("redirect_uri", appUrl("/api/auth/google/callback"));
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", "openid email profile");
  u.searchParams.set("state", state);
  u.searchParams.set("prompt", "select_account");
  return NextResponse.redirect(u.toString());
}
