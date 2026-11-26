import crypto from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { handleInbound } from "@/lib/channels";

// Inbound email (Postmark's inbound JSON format; other providers can map to
// it). Point the inbound address's webhook at
// /api/channels/email?secret=INBOUND_EMAIL_SECRET. The sender is matched to
// a Citewise account by address.
export async function POST(req: NextRequest) {
  const want = process.env.INBOUND_EMAIL_SECRET ?? "";
  const got = req.nextUrl.searchParams.get("secret") ?? "";
  if (!want || want.length !== got.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got))) return new NextResponse("Unauthorized", { status: 401 });
  const m = (await req.json()) as { FromFull?: { Email: string }; From?: string; Subject?: string; StrippedTextReply?: string; TextBody?: string; MessageID?: string; Headers?: { Name: string; Value: string }[] };
  const from = (m.FromFull?.Email ?? m.From ?? "").replace(/.*<([^>]+)>.*/, "$1").trim().toLowerCase();
  const text = (m.StrippedTextReply || m.TextBody || "").trim();
  if (!from || !text) return NextResponse.json({ ok: true });
  const messageId = m.Headers?.find((h) => h.Name.toLowerCase() === "message-id")?.Value ?? m.MessageID ?? "";
  after(() => handleInbound({ channel: "email", externalId: from, text: text.slice(0, 8000), meta: { subject: m.Subject ?? "", messageId } }).then(() => undefined));
  return NextResponse.json({ ok: true });
}
