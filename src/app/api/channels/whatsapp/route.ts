import { after, NextResponse, type NextRequest } from "next/server";
import { handleInbound, replyInChannel, verifyMeta } from "@/lib/channels";

// WhatsApp Cloud API webhook. GET is Meta's one-time verification; POST
// carries messages, signed with the app secret.
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  if (q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === process.env.WHATSAPP_VERIFY_TOKEN) return new NextResponse(q.get("hub.challenge") ?? "", { status: 200 });
  return new NextResponse("Forbidden", { status: 403 });
}

type Change = { value?: { messages?: { from: string; type: string; text?: { body: string } }[]; contacts?: { profile?: { name?: string } }[] } };

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!verifyMeta(raw, req.headers.get("x-hub-signature-256"))) return new NextResponse("Bad signature", { status: 401 });
  const body = JSON.parse(raw) as { entry?: { changes?: Change[] }[] };
  for (const entry of body.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      for (const m of ch.value?.messages ?? []) {
        if (m.type !== "text" || !m.text?.body) continue;
        const label = ch.value?.contacts?.[0]?.profile?.name;
        after(async () => {
          const reply = await handleInbound({ channel: "whatsapp", externalId: m.from, label, text: m.text!.body });
          if (reply) await replyInChannel({ channel: "whatsapp", externalId: m.from }, reply, "").catch(() => {});
        });
      }
    }
  }
  return NextResponse.json({ ok: true });
}
