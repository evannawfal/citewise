import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { listOpportunities } from "@/lib/content/opportunities";
import { CREDIT_COSTS } from "@/lib/plans";
import { Empty, PageHeader, Panel, Status, Tabs, fmtAgo, selectClass } from "@/components/ui";
import { AutoRefresh, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { planNow } from "../actions-content";

export const metadata = { title: "Content" };

const TONE = { writing: "amber", draft: "accent", published: "green", discarded: "gray", failed: "red" } as const;
const LABEL = { writing: "Writing", draft: "Draft", published: "Live", discarded: "Discarded", failed: "Failed" } as const;
const OPP: Record<string, { tone: "green" | "red" | "amber" | "gray" | "accent" | "blue"; label: string }> = {
  planned: { tone: "gray", label: "Not started" },
  writing: { tone: "amber", label: "Writing" },
  claimed: { tone: "blue", label: "An agent is writing" },
  open: { tone: "accent", label: "Draft ready" },
  creation_failed: { tone: "red", label: "Failed" },
  dismissed: { tone: "gray", label: "Dismissed" },
};

export default async function Content({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const [rows, opps] = await Promise.all([db.select().from(s.content).where(eq(s.content.projectId, projectId)).orderBy(desc(s.content.updatedAt)), listOpportunities(projectId)]);
  const visible = rows.filter((r) => (sp.view === "discarded" ? r.state === "discarded" : r.state !== "discarded"));
  const planned = opps.filter((o) => o.state === "planned" || o.state === "creation_failed");
  const base = `/p/${projectId}/content`;

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={rows.some((r) => r.state === "writing")} />
      <PageHeader
        title="Content"
        sub="Pages written from the plan, in your voice, with every claim about you checked against your facts. Drafts wait here for review; publishing opens a pull request or a Webflow draft."
        actions={
          planned.length > 0 ? (
            <form action={planNow.bind(null, projectId)} className="flex items-center gap-2">
              <select name="count" defaultValue="3" className={selectClass + " w-[72px]"} aria-label="How many">
                {[1, 2, 3, 5, 10].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <SubmitButton variant="primary" pendingText="Starting" confirm={`Draft the top pages now? About ${CREDIT_COSTS.article_agent} credits each.`}>
                Draft the top pages
              </SubmitButton>
            </form>
          ) : undefined
        }
      />
      <Tabs
        current={sp.view === "discarded" ? `${base}?view=discarded` : base}
        items={[
          { href: base, label: "Drafts and pages", count: rows.filter((r) => r.state !== "discarded").length },
          { href: `${base}/slideshows`, label: "Slideshows" },
          { href: `${base}?view=discarded`, label: "Discarded" },
        ]}
      />

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
        <Panel pad={false}>
          {visible.length ? (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>State</th>
                  <th>Delivery</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/p/${projectId}/content/${c.id}`} className="hover:underline underline-offset-4">
                        {c.title}
                      </Link>
                      <div className="text-[12px] text-ink-3 font-mono">/{c.slug}</div>
                    </td>
                    <td>
                      <Status tone={TONE[c.state]}>{LABEL[c.state]}</Status>
                    </td>
                    <td className="text-[12px] text-ink-2">
                      {c.publishedUrl && c.state === "published" ? (
                        <a href={c.publishedUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                          Live page
                        </a>
                      ) : c.prUrl ? (
                        <a href={c.prUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                          Pull request
                        </a>
                      ) : (
                        "Not published"
                      )}
                    </td>
                    <td className="text-[12px] text-ink-3 tnum">{fmtAgo(c.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty title={sp.view === "discarded" ? "Nothing discarded" : "No drafts yet"} body={<>New pages on the plan can be drafted by Citewise or by your own agent through the API.</>} />
          )}
        </Panel>

        <Panel title="Pages to write" meta={`${planned.length} not started`} pad={false}>
          {opps.length ? (
            <ul className="divide-y divide-line">
              {opps
                .filter((o) => o.state !== "dismissed" && o.state !== "open")
                .slice(0, 12)
                .map((o) => (
                  <li key={o.id} className="px-4 py-2.5 grid gap-1">
                    <Link href={`/p/${projectId}/plan/${o.id}`} className="text-[13px] hover:underline underline-offset-4 line-clamp-2">
                      {o.title}
                    </Link>
                    <span className="text-[12px] text-ink-3">
                      <Status tone={OPP[o.state].tone}>{OPP[o.state].label}</Status>
                      {o.creationFailure ? ` ${o.creationFailure.message}` : ""}
                    </span>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="px-4 py-4 text-[13px] text-ink-2">Research proposes pages to write after the first scan.</p>
          )}
        </Panel>
      </div>
    </>
  );
}
