import { gapi } from "@/lib/google";

// The Gmail API calls outreach needs: who the account can send as, sending a
// plain-text message (optionally inside an existing thread), and reading a
// thread to find replies.

const G = "https://gmail.googleapis.com/gmail/v1/users/me";

export async function profile(connectionId: string) {
  return gapi<{ emailAddress: string; historyId: string }>(connectionId, `${G}/profile`);
}

export async function sendAsAliases(connectionId: string) {
  const r = await gapi<{ sendAs?: { sendAsEmail: string; displayName?: string; isPrimary?: boolean; verificationStatus?: string }[] }>(connectionId, `${G}/settings/sendAs`);
  return (r.sendAs ?? []).filter((a) => a.isPrimary || a.verificationStatus === "accepted");
}

// RFC 2047 encoding for non-ASCII header values.
const hdr = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`);

export function buildMessage(m: { from: string; fromName?: string | null; to: string; cc?: string | null; bcc?: string | null; subject: string; body: string; inReplyTo?: string | null }) {
  const lines = [
    `From: ${m.fromName ? `${hdr(m.fromName)} <${m.from}>` : m.from}`,
    `To: ${m.to}`,
    m.cc ? `Cc: ${m.cc}` : null,
    m.bcc ? `Bcc: ${m.bcc}` : null,
    `Subject: ${hdr(m.subject)}`,
    m.inReplyTo ? `In-Reply-To: ${m.inReplyTo}` : null,
    m.inReplyTo ? `References: ${m.inReplyTo}` : null,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(m.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n"),
  ].filter((l) => l !== null);
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

export async function send(connectionId: string, raw: string, threadId?: string | null) {
  return gapi<{ id: string; threadId: string }>(connectionId, `${G}/messages/send`, { method: "POST", body: JSON.stringify({ raw, ...(threadId ? { threadId } : {}) }) });
}

export async function messageIdHeader(connectionId: string, gmailMessageId: string) {
  const r = await gapi<{ payload?: { headers?: { name: string; value: string }[] } }>(connectionId, `${G}/messages/${gmailMessageId}?format=metadata&metadataHeaders=Message-ID`);
  return r.payload?.headers?.find((h) => h.name.toLowerCase() === "message-id")?.value ?? null;
}

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };
export type GmailMessage = { id: string; threadId: string; internalDate: string; snippet?: string; labelIds?: string[]; payload?: Part };

export async function thread(connectionId: string, threadId: string) {
  return gapi<{ id: string; messages?: GmailMessage[] }>(connectionId, `${G}/threads/${threadId}?format=full`);
}

export const header = (m: GmailMessage, name: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

export function plainText(p: Part | undefined): string {
  if (!p) return "";
  if (p.mimeType === "text/plain" && p.body?.data) return Buffer.from(p.body.data, "base64url").toString("utf8");
  for (const c of p.parts ?? []) {
    const t = plainText(c);
    if (t) return t;
  }
  if (p.mimeType === "text/html" && p.body?.data) return Buffer.from(p.body.data, "base64url").toString("utf8").replace(/<[^>]+>/g, " ");
  return "";
}

// Drop the quoted history under a reply.
export function stripQuoted(t: string) {
  const cut = t.search(/\n(On .+ wrote:|-{2,} ?Original Message|From: .+\nSent: )/);
  return (cut > 0 ? t.slice(0, cut) : t).trim();
}
