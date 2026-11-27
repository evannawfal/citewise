import Link from "next/link";
import { eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { listPosts, trending, defaultMonitorTerms } from "@/lib/social";
import { SOCIAL_PLATFORMS, socialConfigured, searchCreators } from "@/lib/social/sources";
import { CREDIT_COSTS } from "@/lib/plans";
import { Empty, Field, PageHeader, Panel, Status, Tag, cx, fmtAgo, fmtNum, inputClass } from "@/components/ui";
import { CopyButton, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { monitorCreate, monitorRun, monitorToggle, postReply, postStatus, postToPlan } from "../actions-social";

export const metadata = { title: "Social" };

const INTENT: Record<string, string> = { asking_for_recommendation: "Asking for a recommendation", comparison: "Comparing options", complaint: "Complaint", discussion: "Discussion", other: "Other" };

export default async function Social({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const [posts, monitors, trends, defaults] = await Promise.all([
    listPosts(projectId, { platform: sp.platform, status: sp.status ?? "new", intent: sp.intent, days: 30 }),
    db.select().from(s.socialMonitors).where(eq(s.socialMonitors.projectId, projectId)),
    trending(projectId),
    defaultMonitorTerms(projectId),
  ]);
  let creators: Awaited<ReturnType<typeof searchCreators>> = [];
  let creatorError: string | null = null;
  if (sp.creators) {
    try {
      creators = await searchCreators(sp.creators, "youtube");
    } catch (e) {
      creatorError = (e as Error).message;
    }
  }
  const selected = posts.find((p) => p.id === sp.post) ?? null;
  const base = `/p/${projectId}/social`;
  const q = (k: string, v: string | null) => {
    const u = new URLSearchParams(Object.entries(sp).filter(([kk, vv]) => vv && kk !== "ok" && kk !== "notice" && kk !== k) as [string, string][]);
    if (v) u.set(k, v);
    return `${base}?${u}`;
  };

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Social" sub="Posts and threads about your category, ranked for a reply: threads AI answers already cite come first, then people asking for a recommendation. Replies are drafted here and posted by you." />

      <div className="flex flex-wrap items-center gap-1 mb-4">
        {[
          ["new", "To review"],
          ["replied", "Replied"],
          ["ignored", "Ignored"],
        ].map(([k, l]) => (
          <Link key={k} href={q("status", k)} className={cx("h-7 px-2.5 rounded-[5px] text-[12px] inline-flex items-center border", (sp.status ?? "new") === k ? "bg-card border-line-strong font-medium" : "border-transparent text-ink-2 hover:bg-raised")}>
            {l}
          </Link>
        ))}
        <span className="w-px h-4 bg-line mx-2" />
        <Link href={q("intent", sp.intent === "asking_for_recommendation" ? null : "asking_for_recommendation")} className={cx("h-7 px-2.5 rounded-[5px] text-[12px] inline-flex items-center border", sp.intent ? "bg-card border-line-strong font-medium" : "border-transparent text-ink-2 hover:bg-raised")}>
          Asking for a recommendation
        </Link>
        {SOCIAL_PLATFORMS.filter((p) => monitors.some((m) => m.platforms.includes(p.id))).map((p) => (
          <Link key={p.id} href={q("platform", sp.platform === p.id ? null : p.id)} className={cx("h-7 px-2.5 rounded-[5px] text-[12px] inline-flex items-center border", sp.platform === p.id ? "bg-card border-line-strong font-medium" : "border-transparent text-ink-2 hover:bg-raised")}>
            {p.label}
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
        <div className="grid gap-4 min-w-0">
          {selected && (
            <Panel title="Reply" meta={selected.community ?? selected.platform} actions={<Link href={q("post", null)} className="text-[12px] text-ink-2">Close</Link>}>
              <a href={selected.url} target="_blank" rel="noreferrer" className="text-[14px] font-medium hover:underline underline-offset-4">
                {selected.title ?? (selected.text ?? "").slice(0, 120)}
              </a>
              <p className="mt-2 text-[13px] text-ink-2 whitespace-pre-wrap line-clamp-[10]">{selected.text}</p>
              {selected.replyDraft ? (
                <div className="mt-4 grid gap-2">
                  <p className="text-[12px] text-ink-3">Draft reply. Post it yourself, then mark it replied.</p>
                  <p className="text-[14px] leading-[22px] whitespace-pre-wrap bg-raised rounded-[7px] p-3">{selected.replyDraft}</p>
                  <div className="flex gap-2 justify-end">
                    <CopyButton text={selected.replyDraft} label="Copy reply" size="sm" />
                    <form action={postStatus.bind(null, projectId, selected.id, "replied")}>
                      <SubmitButton size="sm" variant="primary">
                        Mark replied
                      </SubmitButton>
                    </form>
                  </div>
                </div>
              ) : (
                <form action={postReply.bind(null, projectId, selected.id)} className="mt-4 flex justify-end">
                  <SubmitButton variant="primary" pendingText="Drafting">
                    Draft a reply, {CREDIT_COSTS.social_reply} credits
                  </SubmitButton>
                </form>
              )}
            </Panel>
          )}

          <Panel title="Reply queue" meta={`${posts.length} posts, last 30 days`} pad={false}>
            {posts.length ? (
              <ul className="divide-y divide-line">
                {posts.slice(0, 80).map((p) => (
                  <li key={p.id} className={cx("px-4 py-3 grid gap-1", p.id === selected?.id && "bg-raised")}>
                    <div className="flex items-baseline justify-between gap-3">
                      <Link href={q("post", p.id)} className="text-[13px] font-medium hover:underline underline-offset-4 line-clamp-1">
                        {p.title ?? (p.text ?? "").slice(0, 140)}
                      </Link>
                      <span className="text-[12px] text-ink-3 shrink-0 tnum">{fmtAgo(p.publishedAt)}</span>
                    </div>
                    {p.title && p.text && <p className="text-[12px] text-ink-2 line-clamp-2">{p.text}</p>}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
                      <span>{p.community ?? p.platform}</span>
                      {p.citedByAi > 0 && <Status tone="accent">Cited by AI {p.citedByAi}x</Status>}
                      {p.intent && <span>{INTENT[p.intent]}</span>}
                      {p.mentionsBrand && <Tag>Names you</Tag>}
                      {p.mentionsCompetitors.length > 0 && <span>Names {p.mentionsCompetitors.join(", ")}</span>}
                      {p.engagement.score != null && <span className="tnum">{fmtNum(p.engagement.score)} points</span>}
                      {p.engagement.comments != null && <span className="tnum">{fmtNum(p.engagement.comments)} comments</span>}
                      <span className="ml-auto flex gap-1">
                        <form action={postToPlan.bind(null, projectId, p.id)}>
                          <SubmitButton size="sm" variant="ghost">
                            Add to plan
                          </SubmitButton>
                        </form>
                        {p.status === "new" && (
                          <form action={postStatus.bind(null, projectId, p.id, "ignored")}>
                            <SubmitButton size="sm" variant="ghost">
                              Ignore
                            </SubmitButton>
                          </form>
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty title="Nothing to review" body={monitors.length ? "New posts appear as monitors run, every six hours." : "Add a monitor on the right to start collecting posts."} />
            )}
          </Panel>
        </div>

        <div className="grid gap-4">
          <Panel title="Monitors" pad={false}>
            {monitors.length > 0 && (
              <ul className="divide-y divide-line border-b border-line">
                {monitors.map((m) => (
                  <li key={m.id} className="px-4 py-2.5 grid gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium">{m.name}</span>
                      <span className="flex gap-1">
                        <form action={monitorRun.bind(null, projectId, m.id)}>
                          <SubmitButton size="sm" variant="ghost" pendingText="Checking">
                            Check now
                          </SubmitButton>
                        </form>
                        <form action={monitorToggle.bind(null, projectId, m.id)}>
                          <SubmitButton size="sm" variant="ghost">
                            {m.status === "active" ? "Pause" : "Resume"}
                          </SubmitButton>
                        </form>
                      </span>
                    </div>
                    <p className="text-[12px] text-ink-2">{m.terms.join(", ")}</p>
                    <p className="text-[12px] text-ink-3">
                      {m.platforms.map((x) => SOCIAL_PLATFORMS.find((p) => p.id === x)?.label).join(", ")}. {m.lastRunAt ? `Checked ${fmtAgo(m.lastRunAt)}` : "Not checked yet"}
                    </p>
                    {m.lastError && <p className="text-[12px] text-neg">{m.lastError}</p>}
                  </li>
                ))}
              </ul>
            )}
            <form action={monitorCreate.bind(null, projectId)} className="p-4 grid gap-2">
              <input name="name" placeholder="Name" defaultValue={monitors.length ? "" : "Brand and competitors"} className={inputClass} />
              <Field label="Terms" hint="Comma separated: your name, competitors, category phrases">
                <input name="terms" required defaultValue={monitors.length ? "" : [...defaults.brand, ...defaults.competitors].join(", ")} className={inputClass} />
              </Field>
              <input name="exclude" placeholder="Leave out posts containing (optional)" className={inputClass} />
              <fieldset className="grid grid-cols-2 gap-1">
                {SOCIAL_PLATFORMS.map((p) => (
                  <label key={p.id} className="text-[13px] inline-flex items-center gap-1.5" title={!socialConfigured(p.id) ? `Needs ${p.requires}` : undefined}>
                    <input type="checkbox" name="platforms" value={p.id} disabled={!socialConfigured(p.id)} defaultChecked={p.id === "reddit" || p.id === "hackernews"} className="accent-[#1b1b18]" />
                    <span className={socialConfigured(p.id) ? "" : "text-ink-3"}>{p.label}</span>
                  </label>
                ))}
              </fieldset>
              <p className="text-[12px] text-ink-3">Reddit and Hacker News work without setup. YouTube and X need API keys; LinkedIn, TikTok, Instagram and Facebook need a data vendor (SOCIAL_DATA_URL).</p>
              <div className="flex justify-end">
                <SubmitButton>Add monitor</SubmitButton>
              </div>
            </form>
          </Panel>

          <Panel title="Trending" meta="Phrases across posts, last 7 days">
            {trends.length ? (
              <ul className="grid gap-1 text-[13px]">
                {trends.map((t) => (
                  <li key={t.phrase} className="flex justify-between gap-2">
                    <span>{t.phrase}</span>
                    <span className="font-mono text-[12px] text-ink-3 tnum">{t.posts} posts</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-ink-2">Needs a week of posts.</p>
            )}
          </Panel>

          <Panel title="Find creators" meta="YouTube channels in a niche">
            <form action={base} className="flex gap-2">
              <input name="creators" defaultValue={sp.creators} placeholder="invoicing for freelancers" className={inputClass} />
              <SubmitButton>Search</SubmitButton>
            </form>
            {creatorError && <p className="mt-2 text-[12px] text-neg">{creatorError}</p>}
            {creators.length > 0 && (
              <ul className="mt-3 grid gap-2">
                {creators.map((c) => (
                  <li key={c.handle} className="flex justify-between gap-2 text-[13px]">
                    <a href={c.url} target="_blank" rel="noreferrer" className="truncate hover:underline underline-offset-4">
                      {c.name}
                    </a>
                    <span className="font-mono text-[12px] text-ink-3 tnum shrink-0">{c.followers != null ? `${fmtNum(c.followers)} subs` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
