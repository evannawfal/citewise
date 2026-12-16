import { requireSession, workspaceProjects } from "@/lib/auth";
import { Logo } from "@/components/logo";
import { REAL_PLATFORMS, platformConfigured } from "@/lib/platforms";
import { engineModel, resolveEngineModel } from "@/lib/engine-models";
import { llmAvailable } from "@/lib/llm";
import { createDemo } from "../actions";
import { SubmitButton } from "@/components/client";
import { Flow } from "./flow";
import Link from "next/link";
import { appUrl } from "@/lib/notify";

export const metadata = { title: "Set up a project" };

export default async function Onboarding() {
  const sess = await requireSession();
  const projects = await workspaceProjects(sess.workspaceId);
  const engines = REAL_PLATFORMS.map((p) => ({ id: p.id, label: p.label, connected: platformConfigured(p.id), requires: p.requires, addon: !!p.addon, usd: engineModel(p.id, resolveEngineModel(p.id, null))?.usd?.manual ?? null }));
  return (
    <main className="min-h-dvh">
      <header className="h-14 px-6 flex items-center justify-between border-b border-line bg-card">
        <Logo />
        {projects.length > 0 && (
          <Link href={`/p/${projects[0].id}`} className="text-[13px] text-ink-2 hover:text-ink">
            Back to {projects[0].name}
          </Link>
        )}
      </header>
      <div className="max-w-[960px] mx-auto px-6 py-10">
        {!projects.some((p) => p.isDemo) && (
          <form action={createDemo} className="mb-8 pb-6 border-b border-line flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-[14px] font-medium">Want to see it working first?</p>
              <p className="text-[13px] text-ink-2">Open a sample workspace for a fictional invoicing company, with five weeks of generated answers. No setup, nothing spent.</p>
            </div>
            <SubmitButton pendingText="Building the sample">Open the sample workspace</SubmitButton>
          </form>
        )}
        <Flow engines={engines} modelAvailable={llmAvailable()} />
        <section className="mt-10 pt-6 border-t border-line grid md:grid-cols-2 gap-6">
          <div>
            <p className="text-[14px] font-medium">Let your agent set it up</p>
            <p className="text-[13px] text-ink-2 mt-1">Claude Code, Cursor or any agent with your site in front of it can propose the setup. It gets a link and a code to show you; you approve here.</p>
            <pre className="mt-2 font-mono text-[11px] leading-[16px] bg-raised p-3 rounded-[3px] overflow-x-auto">{`POST ${appUrl("/api/v1/agent-connect")}
{"site": "yourcompany.com", "competitors": [...], "prompts": [...]}`}</pre>
          </div>
          <div>
            <p className="text-[14px] font-medium">Bring your team</p>
            <p className="text-[13px] text-ink-2 mt-1">Everyone in a workspace shares projects, the plan and credits. Invite people from Team once the project exists, or skip this; every step here is optional.</p>
            {projects[0] && (
              <Link href={`/p/${projects[0].id}/team`} className="mt-2 inline-block text-[13px] underline underline-offset-2">
                Invite teammates
              </Link>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
