import crypto from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { handleInbound, replyInChannel } from "@/lib/channels";

// Telegram bot webhook. Register it once with setWebhook, passing
// secret_token=TELEGRAM_WEBHOOK_SECRET; Telegram echoes it in a header.
export async function POST(req: NextRequest) {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
  const got = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!want || want.length !== got.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got))) return new NextResponse("Unauthorized", { status: 401 });
  const u = (await req.json()) as { message?: { chat: { id: number }; from?: { username?: string; first_name?: string }; text?: string } };
  const m = u.message;
  if (m?.text) {
    const externalId = String(m.chat.id);
    after(async () => {
      const reply = await handleInbound({ channel: "telegram", externalId, label: m.from?.username ?? m.from?.first_name, text: m.text! });
      if (reply) await replyInChannel({ channel: "telegram", externalId }, reply, "").catch(() => {});
    });
  }
  return NextResponse.json({ ok: true });
}
