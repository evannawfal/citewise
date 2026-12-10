import dns from "node:dns";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fetch as plainFetch } from "undici";
import { safeFetch } from "@/lib/net";

// safeFetch checks each address when undici connects, through the Agent's
// `lookup` hook. These tests make a public-looking name resolve to this
// machine: the request must be refused at connect time. They guard against
// an undici upgrade silently dropping the hook.

let server: http.Server;
let port: number;
let hits = 0;

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    hits++;
    res.end("reached");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));
afterEach(() => vi.restoreAllMocks());

function resolveTo(address: string, family: 4 | 6 = 4) {
  return vi.spyOn(dns, "lookup").mockImplementation(((_host: string, opts: unknown, cb: (...a: unknown[]) => void) => {
    const callback = typeof opts === "function" ? (opts as typeof cb) : cb;
    const all = typeof opts === "object" && opts !== null && (opts as dns.LookupOptions).all;
    if (all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  }) as never);
}

describe("safeFetch at connect time", () => {
  it("refuses a public name that resolves to a private address", async () => {
    const lookup = resolveTo("127.0.0.1");
    hits = 0;
    await expect(safeFetch(`http://rebind.example.com:${port}/`)).rejects.toThrow();
    expect(lookup).toHaveBeenCalled();
    expect(hits).toBe(0);
  });

  it("control: without the check, the same request reaches the server", async () => {
    resolveTo("127.0.0.1");
    hits = 0;
    const res = await plainFetch(`http://rebind.example.com:${port}/`);
    expect(await res.text()).toBe("reached");
    expect(hits).toBe(1);
  });
});
