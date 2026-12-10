import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { activePlatforms } from "@/lib/scans";
import { ButtonLink } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { runFirstScan } from "@/app/p/[projectId]/actions";

// The action for every "no data yet" state. Renders nothing once a scan has
// finished, so a quiet period on an old project never offers a "first" scan.
export async function RunFirstScan({ projectId, project }: { projectId: string; project: { platforms: Parameters<typeof activePlatforms>[0]["platforms"]; isDemo: boolean } }) {
  const db = await getDb();
  const [finished] = await db
    .select({ id: s.visibilityRuns.id })
    .from(s.visibilityRuns)
    .where(and(eq(s.visibilityRuns.projectId, projectId), inArray(s.visibilityRuns.status, ["complete", "partial"])))
    .limit(1);
  if (finished) return null;

  const [running] = await db
    .select({ id: s.visibilityRuns.id })
    .from(s.visibilityRuns)
    .where(and(eq(s.visibilityRuns.projectId, projectId), inArray(s.visibilityRuns.status, ["queued", "running"])))
    .limit(1);
  if (running) {
    return (
      <div className="grid gap-2 justify-items-center">
        <p className="text-[12px] text-ink-3">The first scan is running.</p>
        <ButtonLink href={`/p/${projectId}`}>See progress</ButtonLink>
      </div>
    );
  }

  if (!activePlatforms(project).length) {
    return (
      <div className="grid gap-2 justify-items-center">
        <p className="text-[12px] text-ink-3 max-w-[44ch]">No answer engine is connected, so there is nothing to ask yet. Add an API key in Settings, then run the first scan.</p>
        <ButtonLink href={`/p/${projectId}/settings`} variant="primary">
          Open Settings
        </ButtonLink>
      </div>
    );
  }

  return (
    <form action={runFirstScan.bind(null, projectId)}>
      <SubmitButton variant="primary" pendingText="Starting">
        Run first scan
      </SubmitButton>
    </form>
  );
}
