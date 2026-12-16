// Brand matching (F02). Text is tokenized into words; a company matches when
// one to four consecutive words, joined only by spaces, hyphens or dots,
// collapse to the same letters as one of its names, aliases, products or its
// domain. So "HubSpot", "Hub Spot", "hub-spot" and "hubspot.com" all match
// one alias, and matches are always whole words.

export type Matchable = {
  key: string; // "brand" or a competitor id
  name: string;
  isBrand: boolean;
  terms: string[]; // name, aliases, products, domain
  exclusions: string[]; // phrases that cancel a match in the same sentence
};

export type TermMatch = {
  key: string;
  name: string;
  isBrand: boolean;
  start: number;
  end: number;
  text: string;
  ambiguous: boolean;
};

// Whether a name has `key` in it as whole words: "Mercury Insurance" has
// "mercury", while "Vaylis" does not have "vayl"
function hasWords(name: string, key: string) {
  const words = tokenize(name).map((t) => t.c);
  return words.some((_, i) => words.slice(i).some((_, n) => words.slice(i, i + n + 1).join("") === key));
}

const collapse = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

type Tok = { start: number; end: number; c: string; raw: string };

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  const re = /[A-Za-z0-9À-ɏ]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ start: m.index, end: m.index + m[0].length, c: collapse(m[0]), raw: m[0] });
  return out;
}

export function sentenceAround(text: string, start: number, end: number) {
  const before = text.slice(0, start);
  const s = Math.max(before.lastIndexOf(". "), before.lastIndexOf("\n"), before.lastIndexOf("! "), before.lastIndexOf("? ")) + 1;
  const after = text.slice(end).search(/[.!?](\s|$)|\n/);
  const e = after === -1 ? text.length : end + after + 1;
  return { start: s, end: e, text: text.slice(s, e).trim() };
}

export function findMatches(text: string, companies: Matchable[], notConfusedWith: { name: string; domain?: string }[] = []): TermMatch[] {
  const toks = tokenize(text);
  const lookup = new Map<string, Matchable>();
  for (const c of companies) {
    for (const t of c.terms) {
      const k = collapse(t);
      if (k.length >= 2 && !lookup.has(k)) lookup.set(k, c);
    }
  }
  const out: TermMatch[] = [];
  let i = 0;
  while (i < toks.length) {
    let matched = false;
    for (let n = 4; n >= 1; n--) {
      if (i + n > toks.length) continue;
      // Words must be joined only by space, hyphen or dot
      let ok = true;
      for (let j = i; j < i + n - 1; j++) {
        const gap = text.slice(toks[j].end, toks[j + 1].start);
        if (!/^[\s\-.]{1,2}$/.test(gap) || gap.includes("\n")) ok = false;
      }
      if (!ok) continue;
      const key = toks.slice(i, i + n).map((t) => t.c).join("");
      const company = lookup.get(key);
      if (!company) continue;
      const start = toks[i].start;
      let end = toks[i + n - 1].end;
      // Swallow a trailing TLD so "fernbill.com" is one match
      const tail = /^\.[a-z]{2,10}\b/.exec(text.slice(end));
      if (tail) end += tail[0].length;
      const matchedText = text.slice(start, end);
      const sentence = sentenceAround(text, start, end).text.toLowerCase();
      const excluded =
        company.exclusions.some((x) => x && sentence.includes(x.toLowerCase())) ||
        // Lookalikes are the brand's own, so they never cancel a competitor
        (company.isBrand && notConfusedWith.some((n) => (n.domain && sentence.includes(n.domain.toLowerCase())) || (n.name && sentence.includes(n.name.toLowerCase()) && collapse(n.name) !== key && hasWords(n.name, key))));
      if (!excluded) {
        const raw = toks.slice(i, i + n).map((t) => t.raw).join("");
        // A lowercase single word that is also a plain English word is the
        // classic false positive ("notion", "monday"), so it gets a model check.
        const ambiguous = n === 1 && raw === raw.toLowerCase() && !/\d/.test(raw) && !tail;
        out.push({ key: company.key, name: company.name, isBrand: company.isBrand, start, end, text: matchedText, ambiguous });
      }
      i += n;
      matched = true;
      break;
    }
    if (!matched) i++;
  }
  return out;
}

// Does a prompt name the brand or a tracked competitor? Such prompts are
// tracked but not scored, so visibility measures unprompted discovery.
export function promptNames(text: string, companies: Matchable[]): { key: string; name: string; isBrand: boolean } | null {
  const m = findMatches(text, companies).find((x) => !x.ambiguous || x.isBrand);
  return m ? { key: m.key, name: m.name, isBrand: m.isBrand } : null;
}

// ---------------------------------------------------------------------------
// Ranked lists. An answer that is a list puts companies in an order; the
// position of the item a company leads is its list rank.
// ---------------------------------------------------------------------------

export type ListItem = { start: number; end: number; index: number; listId: number };

export function listItems(text: string): ListItem[] {
  const items: ListItem[] = [];
  const lines = text.split("\n");
  let pos = 0;
  let listId = 0;
  let idx = 0;
  let inList = false;
  let blankRun = 0;
  for (const line of lines) {
    const isItem = /^\s{0,3}(\d{1,2}[.)]|[-*•]|#{2,4})\s+\S/.test(line);
    if (isItem) {
      if (!inList) {
        listId++;
        idx = 0;
        inList = true;
      }
      idx++;
      items.push({ start: pos, end: pos + line.length, index: idx, listId });
      blankRun = 0;
    } else if (line.trim() === "") {
      blankRun++;
      if (blankRun > 1) inList = false;
    } else if (!/^\s{2,}/.test(line)) {
      // A paragraph that is not indented ends the list, unless it continues an item
      if (items.length && items[items.length - 1].end === pos - 1) items[items.length - 1].end = pos + line.length;
      else inList = false;
      blankRun = 0;
    } else if (items.length) {
      items[items.length - 1].end = pos + line.length;
    }
    pos += line.length + 1;
  }
  return items;
}

export function rankCompanies(text: string, matches: TermMatch[]): Map<string, number> {
  const items = listItems(text);
  const ranks = new Map<string, number>();
  if (!items.length) return ranks;
  // Use the list with the most companies leading items
  const leads = new Map<number, { key: string; index: number }[]>();
  for (const it of items) {
    const first = matches.filter((m) => m.start >= it.start && m.start <= it.end).sort((a, b) => a.start - b.start)[0];
    if (!first) continue;
    const arr = leads.get(it.listId) ?? [];
    if (!arr.some((x) => x.key === first.key)) arr.push({ key: first.key, index: arr.length + 1 });
    leads.set(it.listId, arr);
  }
  const best = [...leads.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  for (const l of best) ranks.set(l.key, l.index);
  return ranks;
}
