import { after, NextResponse, type NextRequest } from "next/server";
import { drain, periodic, schedule } from "@/lib/jobs/worker";
import { kickWorker } from "@/lib/jobs/kick";
import { bearerMatches } from "@/lib/jobs/secret";

export const maxDuration = 300;

// Vercel Schedules calls this every 15 minutes with the CRON_SECRET: start
// scans that are due, then drain anything left on the queue (a safety net
// in case a kick was lost).
async function tick(req: NextRequest) {
  if (!bearerMatches(req.headers.get("authorization"), process.env.CRON_SECRET)) return new NextResponse("Unauthorized", { status: 401 });
  after(async () => {
    await schedule();
    await periodic();
    const r = await drain(270_000);
    if (r.ran && r.remaining > 0) kickWorker();
  });
  return NextResponse.json({ accepted: true }, { status: 202 });
}

export { tick as POST, tick as GET };
