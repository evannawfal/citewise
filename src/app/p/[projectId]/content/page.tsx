import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { Empty, PageHeader, Panel, Status, fmtAgo } from "@/components/ui";
import { AutoRefresh } from "@/components/client";

export const metadata = { title: "Content" };

const TONE = { writing: "amber", draft: "accent", published: "green", discarded: "gray", failed: "red" } as const;
const LABEL = { writing: "Writing", draft: "Draft", published: "Published", discarded: "Discarded", failed: "Failed" } as const;

export default async function Content({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  await requireProject(projectId);
  const db = await getDb();
  const rows = await db.select().from(s.content).where(eq(s.content.projectId, projectId)).orderBy(desc(s.content.updatedAt));
  return (
    <>
      <AutoRefresh active={rows.some((r) => r.state === "writing")} />
      <PageHeader title="Content" sub="Pages written from the plan. Drafts stay here until someone opens a pull request, downloads the Markdown or marks them published." />
      <Panel pad={false}>
        {rows.length ? (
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
              {rows.map((c) => (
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
                    {c.prUrl ? (
                      <a href={c.prUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                        Pull request
                      </a>
                    ) : c.publishedUrl ? (
                      <a href={c.publishedUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                        Live page
                      </a>
                    ) : (
                      "Not delivered"
                    )}
                  </td>
                  <td className="text-[12px] text-ink-3 tnum">{fmtAgo(c.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty title="No drafts yet" body={<>New-page actions on the plan can be drafted by Citewise. <Link href={`/p/${projectId}/plan?kind=new_page`} className="underline underline-offset-2">See new pages to write</Link>.</>} />
        )}
      </Panel>
    </>
  );
}
