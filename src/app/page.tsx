import { redirect } from "next/navigation";
import { getSession, workspaceProjects } from "@/lib/auth";

export default async function Home() {
  const sess = await getSession();
  if (!sess) redirect("/signin");
  const projects = await workspaceProjects(sess.workspaceId);
  redirect(projects.length ? `/p/${projects[0].id}` : "/onboarding");
}
