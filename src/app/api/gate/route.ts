import { NextResponse, type NextRequest } from "next/server";
import crypto from "node:crypto";
import { GATE_COOKIE, gateToken } from "@/lib/gate";

const attempts = new Map<string, { n: number; at: number }>();

export async function POST(req: NextRequest) {
  const fd = await req.formData();
  const password = String(fd.get("password") ?? "");
  const next = String(fd.get("next") ?? "/");
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";

  // Slow down guessing: 10 tries per 10 minutes per address
  const a = attempts.get(ip);
  const now = Date.now();
  const rec = a && now - a.at < 600_000 ? a : { n: 0, at: now };
  if (rec.n >= 10) return NextResponse.redirect(new URL(`/gate?error=wait&next=${encodeURIComponent(safeNext)}`, req.url), 303);

  const expected = process.env.SITE_PASSWORD ?? "";
  const ok = expected.length > 0 && password.length === expected.length && crypto.timingSafeEqual(Buffer.from(password), Buffer.from(expected));
  if (!ok) {
    attempts.set(ip, { n: rec.n + 1, at: rec.at });
    return NextResponse.redirect(new URL(`/gate?error=1&next=${encodeURIComponent(safeNext)}`, req.url), 303);
  }
  attempts.delete(ip);
  const res = NextResponse.redirect(new URL(safeNext, req.url), 303);
  res.cookies.set(GATE_COOKIE, await gateToken(expected), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 30 });
  return res;
}
