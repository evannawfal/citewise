import { ArticleIndex } from "@/components/site/article";
import { GUIDES, STANDALONE } from "@/content";
import { pathOf } from "@/content/paths";
import { pageMetadata } from "@/content/seo";
import { GROUPS } from "@/content/types";

export const metadata = pageMetadata({
  title: "Guides to AI visibility tracking",
  description: "Guides to choosing an AI visibility tool, measuring how AI assistants answer your buyers, and what tracking costs. Written and published by Vayl.",
  path: "/guides",
});

export default function Guides() {
  const items = [...GUIDES.map((g) => ({ href: pathOf(g), h1: g.h1, blurb: g.blurb, group: g.group })), ...STANDALONE];
  return (
    <ArticleIndex
      title="Guides to AI visibility tracking"
      lead="Each guide answers one question buyers ask about tracking AI answers. Vayl writes them, and says where another tool fits better."
      groups={GROUPS.map((name) => ({ name, items: items.filter((x) => x.group === name) }))}
    />
  );
}
