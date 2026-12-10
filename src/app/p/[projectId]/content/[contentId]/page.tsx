import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { renderMarkdown } from "@/lib/markdown";
import { renderMarkdownFile } from "@/lib/content/article";
import { contentDeliveries, listDestinations, destinationView } from "@/lib/content/delivery";
import { CREDIT_COSTS } from "@/lib/plans";
import { Notice, PageHeader, Panel, Pre, Status, fmtDate, inputClass, selectClass, textareaClass } from "@/components/ui";
import { AutoRefresh, CopyButton, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import * as A from "../../actions";
import { contentCancel, contentMarkPublished, contentPublish, contentRestore } from "../../actions-content";

export const metadata = { title: "Draft" };

const STATE: Record<string, { tone: "green" | "red" | "amber" | "gray" | "accent"; label: string }> = { writing: { tone: "amber", label: "Writing" }, draft: { tone: "accent", label: "Draft" }, published: { tone: "green", label: "Live" }, discarded: { tone: "gray", label: "Discarded" }, failed: { tone: "red", label: "Failed" } };
const DELIVERY: Record<string, { tone: "green" | "red" | "amber" | "gray"; label: string }> = { scheduled: { tone: "amber", label: "Scheduled" }, in_review: { tone: "amber", label: "In review" }, live: { tone: "green", label: "Live" }, failed: { tone: "red", label: "Failed" }, cancelled: { tone: "gray", label: "Cancelled" } };
const SOURCE: Record<string, string> = { jam: "Citewise", agent: "an agent", user: "a person" };

export default async function ContentDetail({ params, searchParams }: { params: Promise<{ projectId: string; contentId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId, contentId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const [c] = await db.select().from(s.content).where(and(eq(s.content.id, contentId), eq(s.content.projectId, projectId)));
  if (!c) notFound();
  const [revisions, dests, dels, pubs] = await Promise.all([
    db.select().from(s.contentRevisions).where(eq(s.contentRevisions.contentId, c.id)).orderBy(desc(s.contentRevisions.createdAt)),
    listDestinations(projectId),
    contentDeliveries(c.id),
    db.select().from(s.publications).where(eq(s.publications.contentId, c.id)),
  ]);
  const rev = revisions.find((r) => r.id === (sp.rev ?? c.currentRevisionId)) ?? revisions[0];
  const file = rev ? renderMarkdownFile({ frontmatter: { ...rev.frontmatter, ...(rev.jsonLd.length ? { jsonLd: JSON.stringify(rev.jsonLd) } : {}) }, bodyMarkdown: rev.bodyMarkdown }, c.title) : "";
  const blocking = rev?.findings.filter((f) => f.severity === "blocking") ?? [];
  const advisory = rev?.findings.filter((f) => f.severity === "advisory") ?? [];
  const shippable = dests.filter((d) => d.platform !== "markdown");
  const open = dels.find((d) => d.state === "scheduled" || d.state === "in_review");
  const st = STATE[c.state];

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={c.state === "writing" || dels.some((d) => d.state === "scheduled")} />
      <p className="text-[12px] text-ink-3 mb-2">
        <Link href={`/p/${projectId}/content`} className="hover:text-ink">
          Content
        </Link>
        {c.actionId && (
          <>
            {" / "}
            <Link href={`/p/${projectId}/plan/${c.actionId}`} className="hover:text-ink">
              Plan item
            </Link>
          </>
        )}
      </p>
      <PageHeader
        title={c.title}
        sub={
          <span className="flex flex-wrap gap-x-3 gap-y-1 items-center">
            <Status tone={st.tone}>{st.label}</Status>
            <span className="font-mono text-[12px]">/{c.slug}</span>
            {rev && <span>Revision from {fmtDate(rev.createdAt, true)} by {SOURCE[rev.source]}</span>}
          </span>
        }
      />
      {c.state === "writing" && (
        <div className="mb-4">
          <Notice>Writing in the background: an outline from the evidence, a draft, the prose linter, then a review by a second model and a revision if it found something that matters.</Notice>
        </div>
      )}
      {c.error && c.state !== "writing" && (
        <div className="mb-4">
          <Notice tone="error">Last run failed: {c.error}</Notice>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <div className="grid gap-4 min-w-0">
          {rev && rev.findings.length > 0 && (
            <Panel title="Linter" meta={blocking.length ? `${blocking.length} to fix before publishing` : "Nothing blocks publishing"} pad={false}>
              <ul className="divide-y divide-line">
                {[...blocking, ...advisory].map((f, i) => (
                  <li key={i} className="px-4 py-2 grid grid-cols-[84px_1fr] gap-3 text-[13px]">
                    <Status tone={f.severity === "blocking" ? "red" : "gray"}>{f.severity === "blocking" ? "Fix" : "Note"}</Status>
                    <span>
                      {f.message}
                      {f.quote && <span className="text-ink-3"> &quot;{f.quote.slice(0, 120)}&quot;</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {rev ? (
            <Panel title="Preview" meta={rev.frontmatter.description ? `Meta description: ${rev.frontmatter.description}` : undefined} actions={<CopyButton text={file} size="sm" label="Copy Markdown" />}>
              <article className="md max-w-[72ch]" dangerouslySetInnerHTML={{ __html: renderMarkdown(rev.bodyMarkdown) }} />
            </Panel>
          ) : (
            <Panel>
              <p className="text-[13px] text-ink-2">No draft yet.</p>
            </Panel>
          )}
          {rev && (
            <details className="bg-card border border-line rounded-[8px]">
              <summary className="px-4 h-11 flex items-center text-[13px] font-medium cursor-pointer">Edit the Markdown</summary>
              <form action={A.saveRevisionAction.bind(null, projectId, c.id)} className="px-4 pb-4 grid gap-2">
                <input name="title" defaultValue={c.title} className={inputClass} aria-label="Title" />
                <input name="description" defaultValue={rev.frontmatter.description ?? ""} maxLength={160} className={inputClass} aria-label="Meta description" placeholder="Meta description, 160 characters at most" />
                <textarea name="body" defaultValue={rev.bodyMarkdown} rows={24} className={textareaClass + " font-mono text-[12px]"} aria-label="Markdown" />
                <div className="flex justify-end">
                  <SubmitButton pendingText="Saving">Save as new revision</SubmitButton>
                </div>
              </form>
            </details>
          )}
          {rev && rev.jsonLd.length > 0 && (
            <details className="bg-card border border-line rounded-[8px]">
              <summary className="px-4 h-11 flex items-center text-[13px] font-medium cursor-pointer">Structured data shipped with the page</summary>
              <div className="px-4 pb-4">
                <Pre>{JSON.stringify(rev.jsonLd, null, 2)}</Pre>
              </div>
            </details>
          )}
        </div>

        <div className="grid gap-4">
          <Panel title="Publish">
            {open ? (
              <div className="grid gap-2 text-[13px]">
                <p>
                  <Status tone={DELIVERY[open.state].tone}>{DELIVERY[open.state].label}</Status>{" "}
                  <span className="text-ink-2">{open.state === "scheduled" ? `opens ${fmtDate(open.deliverAt, true)}` : open.prUrl ? "waiting for someone to merge" : "waiting in Webflow"}</span>
                </p>
                {open.prUrl && (
                  <a href={open.prUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 break-all">
                    {open.prUrl}
                  </a>
                )}
                <form action={contentCancel.bind(null, projectId, c.id, open.destinationId)}>
                  <SubmitButton size="sm" variant="ghost" confirm={open.state === "in_review" ? "Close the pull request and cancel?" : "Cancel this delivery?"}>
                    {open.state === "in_review" ? "Withdraw" : "Cancel"}
                  </SubmitButton>
                </form>
              </div>
            ) : shippable.length && rev && c.state !== "published" ? (
              <form action={contentPublish.bind(null, projectId, c.id)} className="grid gap-2">
                <select name="destinationId" className={selectClass} aria-label="Destination">
                  {shippable.map((d) => (
                    <option key={d.id} value={d.id}>
                      {destinationView(d).displayName}
                    </option>
                  ))}
                </select>
                <input name="publishAt" type="datetime-local" className={inputClass} aria-label="Publish at" />
                <p className="text-[12px] text-ink-3">Leave the time empty to publish now. GitHub opens a pull request ({CREDIT_COSTS.make_pr} credits); nothing merges on its own.</p>
                <SubmitButton variant="primary" disabled={c.state === "writing"} pendingText="Scheduling" confirm={blocking.length ? `The linter found ${blocking.length} thing(s) to fix. Publish anyway?` : undefined}>
                  Publish
                </SubmitButton>
              </form>
            ) : !shippable.length ? (
              <Link href={`/p/${projectId}/integrations`} className="text-[13px] text-ink-2 underline underline-offset-2 hover:text-ink">
                Connect GitHub or Webflow to publish from here
              </Link>
            ) : null}
            {rev && (
              <a href={`data:text/markdown;charset=utf-8,${encodeURIComponent(file)}`} download={`${c.slug}.md`} className="mt-3 h-8 px-3 rounded-[6px] border border-line-strong bg-card text-[13px] font-medium inline-flex items-center justify-center hover:bg-raised w-full">
                Download Markdown
              </a>
            )}
            {c.state !== "published" && rev && (
              <form action={contentMarkPublished.bind(null, projectId, c.id)} className="mt-4 pt-4 border-t border-line grid gap-2">
                <label className="text-[12px] font-medium text-ink-2" htmlFor="pub-url">
                  Published it yourself? The live URL
                </label>
                <input id="pub-url" name="url" type="url" required placeholder="https://" className={inputClass} />
                <SubmitButton>Mark live</SubmitButton>
              </form>
            )}
            {pubs.length > 0 && (
              <ul className="mt-3 grid gap-1 text-[12px]">
                {pubs.map((p) => (
                  <li key={p.id}>
                    Live at{" "}
                    <a href={p.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 break-all">
                      {p.url}
                    </a>{" "}
                    <span className="text-ink-3">since {fmtDate(p.publishedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          {dels.length > 0 && (
            <Panel title="Deliveries" pad={false}>
              <ul className="divide-y divide-line">
                {dels.map((d) => (
                  <li key={d.id} className="px-4 py-2 text-[12px] grid gap-0.5">
                    <span className="flex justify-between gap-2">
                      <Status tone={DELIVERY[d.state].tone}>{DELIVERY[d.state].label}</Status>
                      <span className="text-ink-3 tnum">{fmtDate(d.deliverAt, true)}</span>
                    </span>
                    <span className="text-ink-3">{d.automatic ? "Automatic" : "By hand"}{d.failureMessage ? `: ${d.failureMessage}` : ""}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {rev && c.state !== "writing" && rev.id !== c.currentRevisionId && (
            <Panel title="Request an edit">
              <p className="text-[13px] text-ink-2">
                You are viewing an earlier revision. Edits apply to the latest one.{" "}
                <Link href={`/p/${projectId}/content/${c.id}`} className="underline underline-offset-2">
                  Open the latest revision
                </Link>
              </p>
            </Panel>
          )}

          {rev && c.state !== "writing" && rev.id === c.currentRevisionId && (
            <Panel title="Request an edit">
              <form action={A.contentEditAction.bind(null, projectId, c.id)} className="grid gap-2">
                <textarea name="instruction" rows={3} required placeholder="Shorter intro; add a comparison table" className={textareaClass} aria-label="What to change" />
                <p className="text-[12px] text-ink-3">Changes only what you ask for and keeps your own edits. The result is fact-checked.</p>
                <SubmitButton pendingText="Starting">Revise, about {CREDIT_COSTS.article_quick} credits</SubmitButton>
              </form>
              <form action={A.contentRegenerateAction.bind(null, projectId, c.id)} className="mt-4 pt-4 border-t border-line grid gap-2">
                <p className="text-[12px] text-ink-3">Or write a new draft from scratch. Your edits to this revision are not carried over.</p>
                <SubmitButton variant="ghost" pendingText="Starting" confirm="Write a new draft from scratch? Edits you made to this revision will not be in it.">
                  Start over, about {CREDIT_COSTS.article_quick} credits
                </SubmitButton>
              </form>
            </Panel>
          )}

          {rev?.plan && rev.plan.claimsToCheck.length > 0 && (
            <Panel title="Claims to check" pad={false}>
              <ul className="divide-y divide-line">
                {rev.plan.claimsToCheck.map((x) => (
                  <li key={x} className="px-4 py-2 text-[13px]">
                    {x}
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {rev && rev.sources.length > 0 && (
            <Panel title="Sources AI cites for this question" pad={false}>
              <ul className="divide-y divide-line">
                {rev.sources.map((x) => (
                  <li key={x.url} className="px-4 py-2 text-[12px] truncate">
                    <a href={x.url} target="_blank" rel="noreferrer" className="hover:underline underline-offset-2">
                      {x.title ?? x.url}
                    </a>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title="Revisions" pad={false}>
            <ul className="divide-y divide-line">
              {revisions.map((r) => (
                <li key={r.id} className="px-4 py-2 text-[12px] flex justify-between gap-2">
                  <Link href={`?rev=${r.id}`} className={r.id === rev?.id ? "font-medium" : "text-ink-2 hover:text-ink"}>
                    {fmtDate(r.createdAt, true)}
                  </Link>
                  <span className="text-ink-3 truncate">
                    {r.instruction ?? SOURCE[r.source]}
                    {r.findings.some((f) => f.severity === "blocking") ? ", needs fixes" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>

          {c.state !== "discarded" ? (
            <form action={A.contentStateAction.bind(null, projectId, c.id, "discarded")}>
              <SubmitButton variant="ghost" confirm="Discard this draft? You can restore it later.">
                Discard draft
              </SubmitButton>
            </form>
          ) : (
            <form action={contentRestore.bind(null, projectId, c.id)}>
              <SubmitButton>Restore draft</SubmitButton>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
