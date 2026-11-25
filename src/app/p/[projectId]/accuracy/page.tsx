import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { platformInfo } from "@/lib/platforms";
import { Empty, PageHeader, Panel, Tag, ButtonLink, fmtDate } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { FilterBar } from "@/components/filters";
import { Flash } from "@/components/flash";
import { accuracyAction } from "../actions";

export const metadata = { title: "Accuracy" };

export default async function Accuracy({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const status = (sp.status ?? "open") as "open" | "confirmed" | "dismissed";
  const [brand] = await db.select().from(s.brands).where(eq(s.brands.projectId, projectId));
  const flags = await db
    .select({ f: s.accuracyFlags, platform: s.answers.platform, observedAt: s.answers.observedAt, prompt: s.promptVersions.text })
    .from(s.accuracyFlags)
    .innerJoin(s.answers, eq(s.answers.id, s.accuracyFlags.answerId))
    .innerJoin(s.promptVersions, eq(s.promptVersions.id, s.answers.promptVersionId))
    .where(and(eq(s.accuracyFlags.projectId, projectId), eq(s.accuracyFlags.status, status)))
    .orderBy(desc(s.accuracyFlags.confidence), desc(s.answers.observedAt))
    .limit(200);
  const cats = [...new Set(flags.map((x) => x.f.category))];

  return (
    <>
      <Flash sp={sp} />
      <PageHeader
        title="Accuracy"
        sub={`Statements about ${brand.name} that disagree with your brand facts. A person confirms each one before it drives work on the plan.`}
        actions={<ButtonLink href={`/p/${projectId}/settings#facts`}>Edit brand facts</ButtonLink>}
      />
      <FilterBar
        base={`/p/${projectId}/accuracy`}
        params={sp}
        groups={[{ key: "status", label: "Status", options: [{ value: "open", label: "To review" }, { value: "confirmed", label: "Confirmed wrong" }, { value: "dismissed", label: "Dismissed" }], defaultValue: "open" }]}
      />
      {!brand.facts.length && (
        <Panel className="mb-4">
          <p className="text-[13px] text-ink-2">
            No brand facts yet. Add your pricing, plans, integrations and availability so answers can be checked against them.
          </p>
        </Panel>
      )}
      <Panel title={`${flags.length} flags`} meta={cats.length ? cats.join(", ") : undefined} pad={false}>
        {flags.length ? (
          <ul className="divide-y divide-line">
            {flags.map(({ f, platform, observedAt, prompt }) => (
              <li key={f.id} className="px-4 py-3 grid md:grid-cols-[1fr_auto] gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
                    <Tag>{f.category}</Tag>
                    <span>
                      {platformInfo(platform).short} · {fmtDate(observedAt)} · &ldquo;{prompt}&rdquo;
                    </span>
                  </div>
                  <p className="text-[13px] mt-1.5">&ldquo;{f.claim}&rdquo;</p>
                  {f.expected && <p className="text-[13px] text-ink-2 mt-1">Your facts: {f.expected}</p>}
                  <p className="text-[12px] text-ink-3 mt-1">
                    {f.explanation} · confidence {(f.confidence * 100).toFixed(0)}% ·{" "}
                    <Link href={`/p/${projectId}/answers/${f.answerId}`} className="underline underline-offset-2 hover:text-ink">
                      Open the answer
                    </Link>
                  </p>
                </div>
                <div className="flex md:flex-col gap-2 items-start md:items-end">
                  {status !== "confirmed" && (
                    <form action={accuracyAction.bind(null, projectId, f.id, "confirmed")}>
                      <SubmitButton size="sm">Confirm it is wrong</SubmitButton>
                    </form>
                  )}
                  {status !== "dismissed" && (
                    <form action={accuracyAction.bind(null, projectId, f.id, "dismissed")}>
                      <SubmitButton size="sm" variant="ghost">
                        Not an error
                      </SubmitButton>
                    </form>
                  )}
                  {status !== "open" && (
                    <form action={accuracyAction.bind(null, projectId, f.id, "open")}>
                      <SubmitButton size="sm" variant="ghost">
                        Reopen
                      </SubmitButton>
                    </form>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title={status === "open" ? "Nothing to review" : "None here"} body="Flags appear when an answer states pricing, features or availability that disagree with your brand facts." />
        )}
      </Panel>
    </>
  );
}
