import dns from "node:dns";
import net from "node:net";
import { Agent, fetch as undiciFetch, type RequestInit as UndiciInit, type Response as UndiciResponse } from "undici";

// Outbound requests to addresses that come from users, AI answers or the
// agent. The name is resolved at connect time and every address is checked,
// so a public name pointing at a private address, or a redirect to one, is
// refused. Redirects are followed by hand and each hop is checked again.

export class BlockedUrlError extends Error {}

function v4Private(ip: string) {
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

export function isPrivateAddress(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return v4Private(ip);
  if (kind === 6) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return v4Private(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x) || x.startsWith("64:ff9b:") || x.startsWith("2001:db8");
  }
  return true;
}

export function assertPublicUrl(raw: string | URL, opts: { httpsOnly?: boolean } = {}) {
  const u = new URL(raw);
  if (u.protocol !== "https:" && (opts.httpsOnly || u.protocol !== "http:")) throw new BlockedUrlError(`Only ${opts.httpsOnly ? "https" : "http and https"} addresses are allowed (${u.protocol})`);
  if (u.username || u.password) throw new BlockedUrlError("Addresses with credentials are not allowed");
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h === "metadata.google.internal") throw new BlockedUrlError(`Refusing to fetch a private address (${h})`);
  if (net.isIP(h) && isPrivateAddress(h)) throw new BlockedUrlError(`Refusing to fetch a private address (${h})`);
  // Bare numbers (http://2130706433/) are other spellings of an IP
  if (/^[\d.]+$/.test(h) && !net.isIP(h)) throw new BlockedUrlError(`Refusing to fetch ${h}`);
  return u;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

function checkedLookup(hostname: string, options: dns.LookupOptions, cb: LookupCb) {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err, "");
    const list = addrs as dns.LookupAddress[];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad || !list.length) return cb(Object.assign(new BlockedUrlError(`Refusing to connect to a private address (${hostname})`), { code: "EBLOCKED" }), "");
    if (options.all) cb(null, list);
    else cb(null, list[0].address, list[0].family);
  });
}

const agent = new Agent({ connect: { lookup: checkedLookup as never }, headersTimeout: 30_000, bodyTimeout: 30_000 });

export type SafeResponse = UndiciResponse & { finalUrl: string };

export async function safeFetch(url: string, init: UndiciInit & { maxRedirects?: number; httpsOnly?: boolean } = {}): Promise<SafeResponse> {
  const { maxRedirects = 5, httpsOnly, ...rest } = init;
  let cur = assertPublicUrl(url, { httpsOnly });
  let req: UndiciInit = { ...rest, redirect: "manual", dispatcher: agent };
  for (let hop = 0; ; hop++) {
    const res = await undiciFetch(cur, req);
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      if (hop >= maxRedirects) throw new BlockedUrlError(`Too many redirects from ${url}`);
      await res.body?.cancel().catch(() => undefined);
      cur = assertPublicUrl(new URL(loc, cur), { httpsOnly });
      // 303, and 301/302 after a POST, continue as a GET without a body
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && req.method && req.method !== "GET" && req.method !== "HEAD")) req = { ...req, method: "GET", body: undefined };
      continue;
    }
    return Object.assign(res, { finalUrl: cur.toString() });
  }
}
