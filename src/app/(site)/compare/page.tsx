import { ArticleIndex } from "@/components/site/article";
import { COMPARISONS } from "@/content";
import { pathOf } from "@/content/paths";
import { pageMetadata } from "@/content/seo";

export const metadata = pageMetadata({
  title: "Vayl compared with other tools",
  description: "Vayl next to other AI visibility tools: who each one is for, what it costs, what it lacks and when to pick the other one. Written and published by Vayl.",
  path: "/compare",
});

export default function Compare() {
  return (
    <ArticleIndex
      title="Vayl compared with other tools"
      lead="We publish these, so every fact about another company links to that company's own page, with the date we read it."
      groups={[{ items: COMPARISONS.map((c) => ({ href: pathOf(c), h1: c.h1, blurb: c.blurb })) }]}
    />
  );
}
