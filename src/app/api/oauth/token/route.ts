import { NextResponse, type NextRequest } from "next/server";
import { clientIp, rateLimit } from "@/lib/api/http";
import { OAuthError, token } from "@/lib/oauth";

export async function POST(req: NextRequest) {
  const rl = await rateLimit(`oauth_token:${clientIp(req.headers)}`, "public");
  if (!rl.ok) return NextResponse.json({ error: "slow_down", error_description: "Too many requests" }, { status: 429, headers: { "retry-after": String(rl.retryAfter) } });
  const type = req.headers.get("content-type") ?? "";
  const form = type.includes("application/json") ? new URLSearchParams(Object.entries((await req.json()) as Record<string, string>)) : new URLSearchParams(await req.text());
  try {
    return NextResponse.json(await token(form), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const err = e instanceof OAuthError ? e : new OAuthError("server_error", (e as Error).message, 500);
    return NextResponse.json({ error: err.error, error_description: err.message }, { status: err.status, headers: { "cache-control": "no-store" } });
  }
}
