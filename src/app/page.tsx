import { redirect } from "next/navigation";
import { getSession, workspaceProjects } from "@/lib/auth";
import { HomePage } from "@/components/site/home";
import { SiteShell } from "@/components/site/shell";
import { StructuredData } from "@/components/site/structured-data";

export const metadata = { alternates: { canonical: "/" } };

// Visitors see the site; people who are signed in go straight to their work.
export default async function Home() {
  const sess = await getSession();
  if (sess) {
    const projects = await workspaceProjects(sess.workspaceId);
    redirect(projects.length ? `/p/${projects[0].id}` : "/onboarding");
  }
  return (
    <SiteShell>
      <StructuredData />
      <HomePage />
    </SiteShell>
  );
}
