import { eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { listSlideshows } from "@/lib/content/slideshow";
import { CREDIT_COSTS } from "@/lib/plans";
import { Empty, PageHeader, Panel, Tabs, fmtAgo, inputClass, selectClass } from "@/components/ui";
import { CopyButton, SubmitButton } from "@/components/client";
import { SlideCanvas } from "@/components/widgets";
import { Flash } from "@/components/flash";
import { slideshowCreate } from "../../actions-content";

export const metadata = { title: "Slideshows" };

export default async function Slideshows({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const [shows, [brand]] = await Promise.all([listSlideshows(projectId), db.select().from(s.brands).where(eq(s.brands.projectId, projectId))]);
  const current = shows.find((x) => x.id === sp.show) ?? shows[0];
  const base = `/p/${projectId}/content`;

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Content" sub="Carousel slideshows for TikTok and Instagram: a hook, a few slides that teach one thing each, and a caption. Slides render at 1080 by 1350 and download as images." />
      <Tabs current={`${base}/slideshows`} items={[{ href: base, label: "Drafts and pages" }, { href: `${base}/slideshows`, label: "Slideshows", count: shows.length }, { href: `${base}?view=discarded`, label: "Discarded" }]} />
      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
        {current ? (
          <Panel title={current.topic} meta={`Made ${fmtAgo(current.createdAt)}`} actions={<CopyButton text={`${current.caption ?? ""}\n\n${current.hashtags.join(" ")}`} size="sm" label="Copy caption" />}>
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
              {[{ heading: current.hook }, ...current.slides].map((sl, i, all) => (
                <SlideCanvas key={i} heading={sl.heading} body={"body" in sl ? sl.body : undefined} index={i} total={all.length} style={current.style} brand={brand.name} />
              ))}
            </div>
            {current.caption && <p className="mt-4 text-[13px] text-ink-2 whitespace-pre-wrap">{current.caption}</p>}
            <p className="mt-1 text-[12px] text-ink-3">{current.hashtags.join(" ")}</p>
          </Panel>
        ) : (
          <Panel>
            <Empty title="No slideshows yet" body="Give a topic on the right. Good topics answer a question your buyers ask AI assistants." />
          </Panel>
        )}
        <div className="grid gap-4">
          <Panel title="New slideshow">
            <form action={slideshowCreate.bind(null, projectId)} className="grid gap-2">
              <input name="topic" required placeholder="How to invoice an agency client in another currency" className={inputClass} />
              <select name="style" defaultValue="light" className={selectClass} aria-label="Style">
                <option value="light">Light</option>
                <option value="dark">Dark</option>
                <option value="accent">Brand color</option>
              </select>
              <SubmitButton variant="primary" pendingText="Writing">
                Write it, {CREDIT_COSTS.slideshow} credits
              </SubmitButton>
            </form>
          </Panel>
          {shows.length > 1 && (
            <Panel title="Earlier" pad={false}>
              <ul className="divide-y divide-line">
                {shows.map((x) => (
                  <li key={x.id}>
                    <a href={`?show=${x.id}`} className={`block px-4 py-2 text-[13px] truncate ${x.id === current?.id ? "font-medium" : "text-ink-2 hover:text-ink"}`}>
                      {x.topic}
                    </a>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
