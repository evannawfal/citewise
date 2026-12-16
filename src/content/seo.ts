import type { Metadata } from "next";
import { BRAND, SITE_URL } from "@/lib/brand";
import { pathOf, urlOf } from "./paths";
import type { Article } from "./types";

export const KIND_LABEL = { guides: "Guides", compare: "Comparisons" } as const;

const IMAGE = { url: `${SITE_URL}/opengraph-image`, width: 1200, height: 630, alt: `${BRAND.name}: ${BRAND.headline}` };

// A page's openGraph replaces the one in the root layout, so every field is set
export function pageMetadata(p: { title: string; description: string; path: string; article?: { published: string; updated: string } }): Metadata {
  const shared = { siteName: BRAND.name, url: p.path, title: p.title, description: p.description, images: [IMAGE] };
  return {
    title: p.title,
    description: p.description,
    alternates: { canonical: p.path },
    openGraph: p.article ? { ...shared, type: "article", publishedTime: p.article.published, modifiedTime: p.article.updated } : { ...shared, type: "website" },
    twitter: { card: "summary_large_image", title: p.title, description: p.description, images: [IMAGE.url] },
  };
}

export const articleMetadata = (a: Article) => pageMetadata({ title: a.title, description: a.description, path: pathOf(a), article: a });

const crumbs = (items: [name: string, url: string][]) => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })),
});

export function articleData(a: Article) {
  const url = urlOf(a);
  const org = { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: BRAND.name, url: `${SITE_URL}/`, logo: `${SITE_URL}/icon.svg` };
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Article", "@id": `${url}#article`, headline: a.h1, description: a.description, image: IMAGE.url, datePublished: a.published, dateModified: a.updated, inLanguage: "en", author: org, publisher: org, mainEntityOfPage: url },
      crumbs([["Home", `${SITE_URL}/`], [KIND_LABEL[a.kind], `${SITE_URL}/${a.kind}`], [a.h1, url]]),
      ...(a.faq ? [{ "@type": "FAQPage", "@id": `${url}#faq`, mainEntity: a.faq.map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })) }] : []),
    ],
  };
}
