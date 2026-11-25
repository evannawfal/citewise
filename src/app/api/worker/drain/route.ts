import { after, NextResponse, type NextRequest } from "next/server";
import { drain } from "@/lib/jobs/worker";
import { kickWorker } from "@/lib/jobs/kick";
import { bearerMatches } from "@/lib/jobs/secret";

export const maxDuration = 300;

// Called by the app itself when work is queued. Answers at once and drains
// the queue in the background of this invocation; hands off to a fresh
// invocation if work is left when the time budget runs out.
export async function POST(req: NextRequest) {
  if (!bearerMatches(req.headers.get("authorization"), process.env.WORKER_SECRET)) return new NextResponse("Unauthorized", { status: 401 });
  after(async () => {
    const r = await drain(270_000);
    if (r.ran && r.remaining > 0) kickWorker();
  });
  return NextResponse.json({ accepted: true }, { status: 202 });
}
