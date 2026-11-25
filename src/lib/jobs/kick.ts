import { waitUntil } from "@vercel/functions";

// On serverless hosts there is no always-on worker. Enqueueing work calls
// the drain endpoint, which processes the queue in its own invocation.

export const serverlessWorker = () => !!process.env.VERCEL || process.env.WORKER_MODE === "http";

// Set while a drain runs in this instance: the drain picks up new jobs
// itself and kicks again on exit if any are left.
let draining = 0;
export const markDraining = (on: boolean) => (draining += on ? 1 : -1);

export function kickWorker() {
  if (!serverlessWorker() || draining > 0) return;
  const base = process.env.APP_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
  const secret = process.env.WORKER_SECRET;
  if (!base || !secret) {
    console.warn("[worker] cannot kick the drain endpoint: APP_URL or WORKER_SECRET is not set");
    return;
  }
  const req = fetch(`${base.replace(/\/$/, "")}/api/worker/drain`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(15_000),
  }).catch((e) => console.warn("[worker] kick failed:", (e as Error).message));
  // Keep the current invocation alive until the request is sent
  waitUntil(req);
}
