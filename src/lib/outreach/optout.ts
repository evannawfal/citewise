// Reads a reply to an outreach email for a request to stop.

// Where the quoted history under a reply starts. Clients word this
// differently, so lines are checked one at a time instead of one regex over
// the whole text.
const QUOTE_START = /^(>|-{2,}\s*(original message|forwarded)|_{5,}|from:\s|sent from my|on .+ wrote:?\s*$|on .{8,}\d{4}.*$)/i;

const REQUESTS: RegExp[] = [
  /\bunsubscribed?\b/i,
  /\bopt(?:ed)?[\s-]*(?:me\s+|us\s+)?out\b/i,
  /\bremove\s+(?:me|us|my\s+(?:email|e-mail|address|name|details))\b(?!\s+from\s+(?:this|the)\s+(?:thread|chain|cc|conversation|email chain))/i,
  /\btake\s+(?:me|us)\s+off\b/i,
  /\bstop\s+(?:emailing|e-mailing|contacting|messaging|writing\s+to)\b/i,
  /\bstop\s+(?:sending|mailing)\b[^.\n]{0,30}\b(?:to\s+)?(?:me|us)\b/i,
  /\bdo(?:\s+not|n['’]t)\s+(?:email|e-mail|contact|message|write\s+to)\s+(?:me|us)\b/i,
  /\bnever\s+(?:email|contact|message)\s+(?:me|us)\s+again\b/i,
  /^\W*(?:please\s+)?stop\W*$/i,
];

// True when the reply itself asks to stop. Only the opening lines of what the
// person wrote are read, never the history quoted below it, because an
// earlier email quoted there may use the same words. A bare "stop" counts only as
// the entire reply, so ordinary sentences that happen to contain it do not.
export function isOptOutReply(text: string): boolean {
  const own: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (QUOTE_START.test(line)) break;
    if (line) own.push(line);
    if (own.length >= 4) break;
  }
  if (!own.length) return false;
  const opening = own.join("\n");
  if (opening.length > 600) return false;
  return REQUESTS.some((r) => r.test(opening));
}
