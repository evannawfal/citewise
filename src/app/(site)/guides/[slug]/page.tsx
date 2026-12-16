import { notFound } from "next/navigation";
import { ArticlePage } from "@/components/site/article";
import { GUIDES } from "@/content";
import { articleMetadata } from "@/content/seo";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => GUIDES.map((g) => ({ slug: g.slug }));

const find = async (p: Props["params"]) => {
  const { slug } = await p;
  return GUIDES.find((g) => g.slug === slug) ?? notFound();
};

export async function generateMetadata({ params }: Props) {
  return articleMetadata(await find(params));
}

export default async function GuidePage({ params }: Props) {
  return <ArticlePage article={await find(params)} />;
}
