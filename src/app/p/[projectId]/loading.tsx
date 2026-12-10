import { Panel } from "@/components/ui";

// Shown inside the project shell while a page's data loads, so navigation
// responds at once instead of freezing on the old page.
const bar = "rounded-[4px] bg-sunken motion-safe:animate-pulse";

export default function Loading() {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading</span>
      <div className="mb-6" aria-hidden>
        <div className={`${bar} h-[30px] w-64`} />
        <div className={`${bar} h-4 w-96 max-w-full mt-2`} />
      </div>
      <div className="grid gap-4" aria-hidden>
        <Panel>
          <div className="grid gap-3">
            <div className={`${bar} h-4 w-1/3`} />
            <div className={`${bar} h-4 w-full`} />
            <div className={`${bar} h-4 w-5/6`} />
          </div>
        </Panel>
        <Panel>
          <div className="grid gap-3">
            <div className={`${bar} h-4 w-1/4`} />
            <div className={`${bar} h-4 w-full`} />
            <div className={`${bar} h-4 w-2/3`} />
          </div>
        </Panel>
      </div>
    </div>
  );
}
