export async function register() {
  // The worker runs inside the web process by default, which the embedded
  // database needs (only one process may open it). On Vercel there is no
  // long-lived process: queued work triggers /api/worker/drain instead, and
  // a 15-minute schedule calls /api/worker/tick. With DATABASE_URL on an
  // always-on host, `npm run worker` can run separately (WORKER_MODE=separate).
  const serverless = !!process.env.VERCEL || process.env.WORKER_MODE === "http";
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.WORKER_MODE !== "separate" && !serverless) {
    const { startWorker } = await import("./lib/jobs/worker");
    await startWorker({ label: "in-process" });
  }
}
