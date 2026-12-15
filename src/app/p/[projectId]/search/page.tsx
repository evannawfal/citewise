import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { googleConnectConfigured } from "@/lib/google";
import { listSites, topQueries } from "@/lib/gsc";
import { Empty, PageHeader, Panel, fmtAgo, fmtNum, selectClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { gscPickSite, gscSync, suggestPrompts } from "../actions-search";

export const metadata = { title: "Search Console" };

// What people type into Google, next to what AI answers say for the same
// question. Question-shaped queries feed prompt suggestions.
export default async function Search({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const [site] = await db.select().from(s.searchConsoleSites).where(eq(s.searchConsoleSites.projectId, projectId));
  const conns = await db.select().from(s.googleConnections).where(and(eq(s.googleConnections.workspaceId, session.workspaceId), eq(s.googleConnections.purpose, "search_console")));
  const pickConn = sp.connection ?? (!site ? conns[0]?.id : undefined);
  let sites: { siteUrl: string }[] = [];
  let siteError: string | null = null;
  if (pickConn) {
    try {
      sites = await listSites(pickConn);
    } catch (e) {
      siteError = (e as Error).message;
    }
  }
  const rows = site ? await topQueries(projectId, { questionsOnly: sp.view === "questions", limit: 300 }) : [];
  const prompts = rows.some((r) => r.promptId) ? await db.select({ id: s.prompts.id, text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(eq(s.prompts.projectId, projectId)) : [];
  const promptText = new Map(prompts.map((p) => [p.id, p.text]));
  const base = `/p/${projectId}/search`;
  const totals = rows.reduce((t, r) => ({ clicks: t.clicks + r.clicks, impr: t.impr + r.impressions }), { clicks: 0, impr: 0 });

  return (
    <>
      <Flash sp={sp} />
      <PageHeader
        title="Search Console"
        sub="Google queries for the last 28 days next to your tracked prompts. Question-shaped queries are the buyer's own words, and the best source for new prompts."
        actions={
          site ? (
            <>
              <form action={gscSync.bind(null, projectId)}>
                <SubmitButton pendingText="Syncing">Sync now</SubmitButton>
              </form>
              <form action={suggestPrompts.bind(null, projectId)}>
                <input type="hidden" name="count" value="10" />
                <SubmitButton variant="primary">Suggest prompts from these</SubmitButton>
              </form>
            </>
          ) : undefined
        }
      />

      {(!site || pickConn) && (
        <Panel title="Connect" className="mb-4">
          {!googleConnectConfigured() ? (
            <p className="text-[13px] text-ink-2">Needs a Google OAuth client: set AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET, and enable the Search Console API in that Google Cloud project.</p>
          ) : pickConn && sites.length ? (
            <form action={gscPickSite.bind(null, projectId)} className="flex flex-wrap gap-2 items-center">
              <input type="hidden" name="connectionId" value={pickConn} />
              <select name="siteUrl" className={selectClass + " max-w-[420px]"} aria-label="Property">
                {sites.map((x) => (
                  <option key={x.siteUrl}>{x.siteUrl}</option>
                ))}
              </select>
              <SubmitButton variant="primary" pendingText="Syncing">
                Use this property
              </SubmitButton>
            </form>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[13px] text-ink-2">{siteError ?? (pickConn ? "That Google account has no verified Search Console properties." : "Sign in with the Google account that can see this site in Search Console. Access is read only.")}</p>
              <a href={`/api/google/connect?purpose=search_console&projectId=${projectId}&returnTo=${encodeURIComponent(base)}`} className="h-8 px-3 inline-flex items-center rounded-[3px] bg-accent text-on-accent hover:bg-accent-ink text-[13px] font-medium">
                Connect Search Console
              </a>
            </div>
          )}
        </Panel>
      )}

      {site && (
        <>
          <p className="text-[12px] text-ink-3 mb-3">
            {site.siteUrl}, synced {fmtAgo(site.lastSyncAt)}. {fmtNum(totals.clicks)} clicks from {fmtNum(totals.impr)} impressions across these queries.
            {site.syncError && <span className="text-neg"> Last sync failed: {site.syncError}</span>}
          </p>
          <div className="flex gap-1 mb-3">
            <Link href={base} className={`h-7 px-2.5 rounded-[3px] text-[12px] inline-flex items-center border ${sp.view !== "questions" ? "bg-card border-line-strong font-medium" : "border-transparent text-ink-2"}`}>
              All queries
            </Link>
            <Link href={`${base}?view=questions`} className={`h-7 px-2.5 rounded-[3px] text-[12px] inline-flex items-center border ${sp.view === "questions" ? "bg-card border-line-strong font-medium" : "border-transparent text-ink-2"}`}>
              Questions
            </Link>
          </div>
          <Panel pad={false}>
            {rows.length ? (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Query</th>
                      <th className="num">Clicks</th>
                      <th className="num">Impressions</th>
                      <th className="num">CTR</th>
                      <th className="num">Position</th>
                      <th>Closest tracked prompt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td>
                          {r.query}
                          {r.page && <div className="text-[11px] text-ink-3 truncate max-w-[48ch]">{r.page}</div>}
                        </td>
                        <td className="num">{fmtNum(r.clicks)}</td>
                        <td className="num">{fmtNum(r.impressions)}</td>
                        <td className="num">{(r.ctr * 100).toFixed(1)}%</td>
                        <td className="num">{r.position.toFixed(1)}</td>
                        <td className="text-[12px] text-ink-2">{r.promptId ? promptText.get(r.promptId) : <span className="text-ink-3">Not tracked</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No queries" body="Sync to load the last 28 days. New properties can take a few days to show data." />
            )}
          </Panel>
        </>
      )}
    </>
  );
}
