import { after, NextResponse, type NextRequest } from "next/server";
import { handleInbound, replyInChannel, verifySlack } from "@/lib/channels";

// Slack Events API: direct messages to the app. Slack wants an answer within
// three seconds, so the reply is sent later by the agent.
export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!verifySlack(raw, req.headers.get("x-slack-request-timestamp"), req.headers.get("x-slack-signature"))) return new NextResponse("Bad signature", { status: 401 });
  const body = JSON.parse(raw) as { type: string; challenge?: string; team_id?: string; event?: { type: string; channel_type?: string; user?: string; bot_id?: string; text?: string; channel?: string; subtype?: string } };
  if (body.type === "url_verification") return NextResponse.json({ challenge: body.challenge });
  // Retries of an event we already accepted are ignored
  if (req.headers.get("x-slack-retry-num")) return new NextResponse(null, { status: 200 });
  const e = body.event;
  if (body.type === "event_callback" && e?.type === "message" && e.channel_type === "im" && !e.bot_id && !e.subtype && e.user && e.text) {
    const externalId = `${body.team_id}:${e.user}`;
    const meta = { dmChannel: e.channel ?? e.user };
    after(async () => {
      const reply = await handleInbound({ channel: "slack", externalId, text: e.text!, meta });
      if (reply) await replyInChannel({ channel: "slack", externalId, meta }, reply, "").catch(() => {});
    });
  }
  return new NextResponse(null, { status: 200 });
}
