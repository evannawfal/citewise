import { after, NextResponse, type NextRequest } from "next/server";
import { handleInbound, replyInChannel, verifyDiscord } from "@/lib/channels";

// Discord interactions endpoint for the /citewise command:
//   /citewise ask question:<text>   talk to the agent
//   /citewise link code:<CODE>      link this Discord account
// Answers with a deferred response; the agent edits it when done.
type Option = { name: string; value?: string; options?: Option[] };

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!verifyDiscord(raw, req.headers.get("x-signature-timestamp"), req.headers.get("x-signature-ed25519"))) return new NextResponse("Bad signature", { status: 401 });
  const body = JSON.parse(raw) as { type: number; token: string; member?: { user: { id: string; username: string } }; user?: { id: string; username: string }; data?: { name: string; options?: Option[] } };
  if (body.type === 1) return NextResponse.json({ type: 1 });
  if (body.type === 2 && body.data) {
    const user = body.member?.user ?? body.user;
    const sub = body.data.options?.[0];
    const value = sub?.options?.[0]?.value ?? "";
    const text = sub?.name === "link" ? `link ${value}` : value;
    if (!user || !text) return NextResponse.json({ type: 4, data: { content: "Usage: /citewise ask question:<text> or /citewise link code:<CODE>", flags: 64 } });
    const meta = { interactionToken: body.token };
    after(async () => {
      const reply = await handleInbound({ channel: "discord", externalId: user.id, label: user.username, text, meta });
      if (reply) await replyInChannel({ channel: "discord", externalId: user.id, meta }, reply, "").catch(() => {});
    });
    return NextResponse.json({ type: 5, data: { flags: 64 } });
  }
  return NextResponse.json({ type: 4, data: { content: "Unsupported interaction", flags: 64 } });
}
