import { redirect } from "next/navigation";

export default async function Outreach({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  redirect(`/p/${projectId}/outreach/campaigns`);
}
