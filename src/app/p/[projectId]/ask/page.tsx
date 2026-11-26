import { redirect } from "next/navigation";

// Ask became Chat: read-only questions take the same fast path there.
export default async function Ask({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  redirect(`/p/${projectId}/chat`);
}
