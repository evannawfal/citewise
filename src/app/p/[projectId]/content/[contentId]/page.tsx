import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { renderMarkdown } from "@/lib/markdown";
import { renderMarkdownFile } from "@/lib/content/article";
import { githubDestination } from "@/lib/actions/execute";
import { CREDIT_COSTS } from "@/lib/plans";
import { Notice, PageHeader, Panel, Tag, fmtDate, inputClass, textareaClass } from "@/components/ui";
import { AutoRefresh, CopyButton, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import * as A from "../../actions";

export const metadata = { title: "Draft" };

export default async function ContentDetail({ params, searchParams }: { params: Promise<{ projectId: string; contentId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId, contentId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const [c] = await db.select().from(s.content).where(and(eq(s.content.id, contentId), eq(s.content.projectId, projectId)));
  if (!c) notFound();
  const [revisions, gh] = await Promise.all([db.select().from(s.contentRevisions).where(eq(s.contentRevisions.contentId, c.id)).orderBy(desc(s.contentRevisions.createdAt)), githubDestination(projectId)]);
  const rev = revisions.find((r) => r.id === (sp.rev ?? c.currentRevisionId)) ?? revisions[0];
  const file = rev ? renderMarkdownFile(rev, c.title) : "";
  const verifyCount = rev ? (rev.bodyMarkdown.match(/\[VERIFY:/g) ?? []).length : 0;

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={c.state === "writing"} />
      <p className="text-[12px] text-ink-3 mb-2">
        <Link href={`/p/${projectId}/content`} className="hover:text-ink">
          Content
        </Link>
        {c.actionId && (
          <>
            {" "}
            ·{" "}
            <Link href={`/p/${projectId}/plan/${c.actionId}`} className="hover:text-ink">
              From the plan
            </Link>
          </>
        )}
      </p>
      <PageHeader
        title={c.title}
        sub={
          <span className="flex flex-wrap gap-2 items-center">
            <Tag>{c.state}</Tag>
            <span className="font-mono text-[12px]">/{c.slug}</span>
            {rev && <span>revision from {fmtDate(rev.createdAt, true)} by {rev.source === "jam" ? "Citewise" : rev.source}</span>}
          </span>
        }
      />
      {c.state === "writing" && (
        <div className="mb-4">
          <Notice>Writing in the background: outline from the evidence, draft, review for unsupported claims, then a revision.</Notice>
        </div>
      )}
      {c.error && c.state !== "writing" && (
        <div className="mb-4">
          <Notice tone="error">Last run failed: {c.error}</Notice>
        </div>
      )}

      <div className="grid xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <div className="grid gap-4 min-w-0">
          {rev ? (
            <Panel title="Preview" meta={verifyCount ? `${verifyCount} facts to verify before publishing` : undefined} actions={<CopyButton text={file} size="sm" label="Copy Markdown" />}>
              <article className="md max-w-[72ch]" dangerouslySetInnerHTML={{ __html: renderMarkdown(rev.bodyMarkdown) }} />
            </Panel>
          ) : (
            <Panel>
              <p className="text-[13px] text-ink-2">No draft yet.</p>
            </Panel>
          )}
          {rev && (
            <details className="bg-card border border-line rounded-[12px]">
              <summary className="px-4 h-11 flex items-center text-[13px] font-medium cursor-pointer">Edit the Markdown</summary>
              <form action={A.saveRevisionAction.bind(null, projectId, c.id)} className="px-4 pb-4 grid gap-2">
                <input name="title" defaultValue={c.title} className={inputClass} aria-label="Title" />
                <textarea name="body" defaultValue={rev.bodyMarkdown} rows={24} className={textareaClass + " font-mono text-[12px]"} aria-label="Markdown" />
                <div className="flex justify-end">
                  <SubmitButton pendingText="Saving">Save as new revision</SubmitButton>
                </div>
              </form>
            </details>
          )}
        </div>

        <div className="grid gap-4">
          <Panel title="Ship it">
            <div className="grid gap-2">
              {gh ? (
                <form action={A.publishContentAction.bind(null, projectId, c.id)}>
                  <SubmitButton variant="primary" className="w-full" disabled={!rev || c.state === "writing" || !!c.prUrl} pendingText="Opening">
                    {c.prUrl ? "Pull request open" : `Open a pull request · ${CREDIT_COSTS.make_pr} credits`}
                  </SubmitButton>
                </form>
              ) : (
                <Link href={`/p/${projectId}/integrations`} className="text-[13px] text-ink-2 underline underline-offset-2 hover:text-ink">
                  Connect GitHub to open pull requests
                </Link>
              )}
              {c.prUrl && (
                <a href={c.prUrl} target="_blank" rel="noreferrer" className="text-[13px] underline underline-offset-2 break-all">
                  {c.prUrl}
                </a>
              )}
              {rev && (
                <a
                  href={`data:text/markdown;charset=utf-8,${encodeURIComponent(file)}`}
                  download={`${c.slug}.md`}
                  className="h-8 px-3 rounded-[8px] border border-line-strong bg-card text-[13px] font-medium inline-flex items-center justify-center hover:bg-raised"
                >
                  Download Markdown
                </a>
              )}
            </div>
            {c.state !== "published" && rev && (
              <form action={A.contentStateAction.bind(null, projectId, c.id, "published")} className="mt-4 pt-4 border-t border-line grid gap-2">
                <label className="text-[12px] font-medium text-ink-2" htmlFor="pub-url">
                  Published it yourself? Give the live URL
                </label>
                <input id="pub-url" name="url" defaultValue={c.publishedUrl ?? ""} placeholder="https://" className={inputClass} />
                <SubmitButton>Mark published</SubmitButton>
              </form>
            )}
          </Panel>

          {rev && c.state !== "writing" && (
            <Panel title="Request an edit">
              <form action={A.contentEditAction.bind(null, projectId, c.id)} className="grid gap-2">
                <textarea name="instruction" rows={3} placeholder="Shorter intro; add a comparison table with Fernbill" className={textareaClass} />
                <SubmitButton pendingText="Starting">Rewrite · ~{CREDIT_COSTS.article_quick} credits</SubmitButton>
              </form>
            </Panel>
          )}

          {rev?.plan && (
            <Panel title="Claims to verify" pad={false}>
              {rev.plan.claimsToCheck.length ? (
                <ul className="divide-y divide-line">
                  {rev.plan.claimsToCheck.map((x) => (
                    <li key={x} className="px-4 py-2 text-[13px]">
                      {x}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-3 text-[13px] text-ink-2">None listed.</p>
              )}
            </Panel>
          )}

          <Panel title="Revisions" pad={false}>
            <ul className="divide-y divide-line">
              {revisions.map((r) => (
                <li key={r.id} className="px-4 py-2 text-[12px] flex justify-between gap-2">
                  <Link href={`?rev=${r.id}`} className={r.id === rev?.id ? "font-medium" : "text-ink-2 hover:text-ink"}>
                    {fmtDate(r.createdAt, true)}
                  </Link>
                  <span className="text-ink-3 truncate">{r.instruction ?? (r.source === "jam" ? "Citewise" : r.source)}</span>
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
            <form action={A.contentStateAction.bind(null, projectId, c.id, "draft")}>
              <SubmitButton>Restore draft</SubmitButton>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
