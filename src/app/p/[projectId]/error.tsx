"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { ButtonLink, Empty, Panel } from "@/components/ui";

// The message is deliberately not shown: server errors can carry provider
// text. The digest ties this screen to the server log.
export default function ProjectError({ error, retry }: { error: unknown; retry: () => void }) {
  const { projectId } = useParams<{ projectId: string }>();
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  return (
    <Panel>
      <Empty
        title="This page did not load"
        body={
          <>
            Something went wrong on our side. Try again; if it keeps happening, go back to the Overview.
            {digest && <span className="block mt-2 font-mono text-[11px] text-ink-3">Reference {digest}</span>}
          </>
        }
        action={
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => retry()} className="h-8 px-3 rounded-[3px] bg-accent text-on-accent text-[13px] font-medium hover:bg-accent-ink">
              Try again
            </button>
            <ButtonLink href={`/p/${projectId}`}>Back to Overview</ButtonLink>
          </div>
        }
      />
    </Panel>
  );
}
