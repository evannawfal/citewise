import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { requireProject, workspaceProjects } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { Nav, MobileNav } from "@/components/nav";
import { Logo } from "@/components/logo";
import { AutoRefresh, SubmitButton } from "@/components/client";
import { fmtAgo, fmtDate } from "@/components/ui";
import { balance } from "@/lib/credits";
import { runProgress, activePlatforms } from "@/lib/scans";
import { platformInfo } from "@/lib/platforms";
import { CADENCE_LABEL } from "@/lib/plans";
import { isAccessAdmin, pendingRequests } from "@/lib/access";
import { ThemeToggle } from "@/components/theme-toggle";
import { runScan } from "./actions";
import { signOut } from "@/app/actions";
import { ProjectSwitcher } from "./switcher";

export default async function ProjectLayout({ children, params }: { children: React.ReactNode; params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { session, project } = await requireProject(projectId);
  const db = await getDb();
  // The sidebar badges in one round trip instead of seven
  const [projects, credits, [latest], counts] = await Promise.all([
    workspaceProjects(session.workspaceId),
    balance(session.workspaceId),
    db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.projectId, projectId)).orderBy(desc(s.visibilityRuns.createdAt)).limit(1),
    db.execute<{ actions: number; flags: number; drafts: number; posts: number; approve: number; runs: number; unread: number }>(sql`select
      (select count(*) from ${s.actions} where ${s.actions.projectId} = ${projectId} and ${s.actions.status} = 'suggested')::int as actions,
      (select count(*) from ${s.accuracyFlags} where ${s.accuracyFlags.projectId} = ${projectId} and ${s.accuracyFlags.status} = 'open')::int as flags,
      (select count(*) from ${s.content} where ${s.content.projectId} = ${projectId} and ${s.content.state} = 'draft')::int as drafts,
      (select count(*) from ${s.socialPosts} where ${s.socialPosts.projectId} = ${projectId} and ${s.socialPosts.status} = 'new' and ${s.socialPosts.intent} = 'asking_for_recommendation')::int as posts,
      (select count(*) from ${s.outreachMessages} join ${s.campaigns} on ${s.campaigns.id} = ${s.outreachMessages.campaignId} where ${s.campaigns.projectId} = ${projectId} and ${s.outreachMessages.status} = 'draft')::int as approve,
      (select count(*) from ${s.workflowRuns} where ${s.workflowRuns.projectId} = ${projectId} and ${s.workflowRuns.status} = 'waiting_approval')::int as runs,
      (select count(*) from ${s.notifications} where ${s.notifications.workspaceId} = ${session.workspaceId} and ${s.notifications.readAt} is null)::int as unread`),
  ]);
  const c = (counts as unknown as { rows?: Record<string, number>[] }).rows?.[0] ?? (counts as unknown as Record<string, number>[])[0] ?? {};
  // One scan runs at a time, so a running one is always the latest
  const running = latest && (latest.status === "queued" || latest.status === "running") ? latest : null;
  const progress = running ? await runProgress(running.id) : null;
  const platforms = activePlatforms(project);
  const admin = isAccessAdmin(session.email);
  const waiting = admin ? await pendingRequests() : 0;
  const runScanBound = runScan.bind(null, projectId);

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="hidden lg:flex flex-col gap-5 border-r border-line bg-rail px-3 py-4 sticky top-0 h-dvh overflow-y-auto">
        <div className="px-2">
          <Logo />
        </div>
        <ProjectSwitcher current={{ id: project.id, name: project.name, domain: project.domain }} projects={projects.map((p) => ({ id: p.id, name: p.name, domain: p.domain, isDemo: p.isDemo }))} />
        <Nav projectId={projectId} counts={{ "/plan": Number(c.actions ?? 0), "/accuracy": Number(c.flags ?? 0), "/content": Number(c.drafts ?? 0), "/social": Number(c.posts ?? 0), "/outreach": Number(c.approve ?? 0), "/workflows": Number(c.runs ?? 0), "/notifications": Number(c.unread ?? 0) }} />
        <div className="mt-auto px-2 grid gap-3 text-[12px]">
          {admin && (
            <Link href="/admin/access" className="flex items-center justify-between text-ink-2 hover:text-ink">
              <span>Access requests</span>
              <span className="font-mono tnum">{waiting}</span>
            </Link>
          )}
          <ThemeToggle className="justify-self-start text-ink-2 hover:text-ink" />
          <Link href={`/p/${projectId}/billing`} className="flex items-center justify-between text-ink-2 hover:text-ink">
            <span>Work credits</span>
            <span className="font-mono tnum">{credits.toLocaleString()}</span>
          </Link>
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-ink-3" title={session.email}>
              {session.email}
            </span>
            <form action={signOut}>
              <button className="text-ink-3 hover:text-ink">Sign out</button>
            </form>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex flex-col">
        <header className="h-14 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-line bg-card sticky top-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="lg:hidden hidden sm:block">
              <Logo />
            </div>
            <span className="text-[13px] text-ink-2 truncate">
              <span className="text-ink font-medium">{project.name}</span>
              <span className="hidden sm:inline text-ink-3"> {project.domain}</span>
            </span>
            {project.isDemo && (
              <span className="text-[12px] text-warn bg-warn-soft rounded-[3px] px-1.5 h-5 inline-flex items-center whitespace-nowrap shrink-0" title="Answers in this project are generated by the demo engine about fictional companies">
                Sample data
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {progress ? (
              <span className="text-[12px] text-ink-2 tnum">
                Scanning: <span className="font-mono">{progress.done}/{progress.total}</span>
                {progress.failed ? <span className="text-neg">, {progress.failed} failed</span> : null}
              </span>
            ) : (
              <span className="hidden md:inline text-[12px] text-ink-3" title={project.lastScanAt ? fmtDate(project.lastScanAt, true) : undefined}>
                {latest?.status === "failed" ? (
                  <Link href={`/p/${projectId}/runs`} className="text-neg underline underline-offset-2">
                    Last scan failed {fmtAgo(project.lastScanAt)}
                  </Link>
                ) : (
                  <>Last scan {fmtAgo(project.lastScanAt)}</>
                )}
                . {CADENCE_LABEL[project.cadence]}
                {project.nextScanAt ? `, next ${fmtDate(project.nextScanAt)}` : ""}
              </span>
            )}
            <form action={runScanBound}>
              <SubmitButton size="sm" variant="secondary" disabled={!!progress || !platforms.length} title={!platforms.length ? "Connect an answer engine first" : `Scan ${platforms.map((p) => platformInfo(p).short).join(", ")}`} pendingText="Starting">
                {progress ? "Scan running" : "Run scan"}
              </SubmitButton>
            </form>
          </div>
        </header>
        <MobileNav projectId={projectId} />
        <AutoRefresh active={!!progress} everyMs={5000} />
        <main className="px-4 sm:px-6 py-6 max-w-[1520px] w-full">{children}</main>
      </div>
    </div>
  );
}
