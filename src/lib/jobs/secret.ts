import crypto from "node:crypto";

// Constant-time check of "Authorization: Bearer <secret>" against an env var.
export function bearerMatches(header: string | null, secret: string | undefined) {
  if (!secret) return false;
  const got = header ?? "";
  const want = `Bearer ${secret}`;
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
