import { Notice } from "./ui";

export function Flash({ sp }: { sp: { ok?: string; notice?: string } }) {
  if (sp.notice) return <div className="mb-4"><Notice tone="error">{sp.notice}</Notice></div>;
  if (sp.ok) return <div className="mb-4"><Notice>{sp.ok}</Notice></div>;
  return null;
}
