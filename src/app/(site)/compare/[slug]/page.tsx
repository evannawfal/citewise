import { notFound } from "next/navigation";
import { ArticlePage } from "@/components/site/article";
import { COMPARISONS } from "@/content";
import { articleMetadata } from "@/content/seo";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => COMPARISONS.map((c) => ({ slug: c.slug }));

const find = async (p: Props["params"]) => {
  const { slug } = await p;
  return COMPARISONS.find((c) => c.slug === slug) ?? notFound();
};

export async function generateMetadata({ params }: Props) {
  return articleMetadata(await find(params));
}

export default async function ComparisonPage({ params }: Props) {
  return <ArticlePage article={await find(params)} />;
}
