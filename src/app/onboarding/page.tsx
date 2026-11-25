import { requireSession, workspaceProjects } from "@/lib/auth";
import { Logo } from "@/components/logo";
import { REAL_PLATFORMS, platformConfigured } from "@/lib/platforms";
import { llmAvailable } from "@/lib/llm";
import { createDemo } from "../actions";
import { SubmitButton } from "@/components/client";
import { Flow } from "./flow";
import Link from "next/link";

export const metadata = { title: "Set up a project" };

export default async function Onboarding() {
  const sess = await requireSession();
  const projects = await workspaceProjects(sess.workspaceId);
  const engines = REAL_PLATFORMS.map((p) => ({ id: p.id, label: p.label, connected: platformConfigured(p.id), requires: p.requires }));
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
        <Flow engines={engines} modelAvailable={llmAvailable()} />
        {!projects.some((p) => p.isDemo) && (
          <form action={createDemo} className="mt-10 pt-6 border-t border-line flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-[14px] font-medium">Look around first</p>
              <p className="text-[13px] text-ink-2">A sample workspace for a fictional invoicing company, with five weeks of generated answers. It spends nothing.</p>
            </div>
            <SubmitButton pendingText="Building the sample">Open the sample workspace</SubmitButton>
          </form>
        )}
      </div>
    </main>
  );
}
