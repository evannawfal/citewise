import crypto from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { angleAddress, handleInbound, senderAuthenticated } from "@/lib/channels";

// Inbound email (Postmark's inbound JSON format; other providers can map to
// it). Point the inbound address's webhook at
// /api/channels/email?secret=INBOUND_EMAIL_SECRET. A From header is easy to
// forge, so mail is only accepted when the receiving server reports DKIM or
// DMARC passing for the sender's domain, and the address must have been
// linked to a member with a one-time code first.
export async function POST(req: NextRequest) {
  const want = process.env.INBOUND_EMAIL_SECRET ?? "";
  const got = req.nextUrl.searchParams.get("secret") ?? "";
  if (!want || want.length !== got.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got))) return new NextResponse("Unauthorized", { status: 401 });
  const m = (await req.json()) as { FromFull?: { Email: string }; From?: string; Subject?: string; StrippedTextReply?: string; TextBody?: string; MessageID?: string; Headers?: { Name: string; Value: string }[] };
  const from = angleAddress(m.FromFull?.Email ?? m.From ?? "").trim().toLowerCase();
  const text = (m.StrippedTextReply || m.TextBody || "").trim();
  if (!from || !text) return NextResponse.json({ ok: true });
  const headers = m.Headers ?? [];
  if (!senderAuthenticated(from, headers)) {
    console.warn(`[email] dropped mail claiming to be from ${from.replace(/^[^@]+/, "*").replace(/[\r\n]/g, "")}: sender not authenticated`);
    return NextResponse.json({ ok: true });
  }
  const messageId = headers.find((h) => h.Name.toLowerCase() === "message-id")?.Value ?? m.MessageID ?? "";
  after(() => handleInbound({ channel: "email", externalId: from, text: text.slice(0, 8000), meta: { subject: m.Subject ?? "", messageId } }).then(() => undefined));
  return NextResponse.json({ ok: true });
}
