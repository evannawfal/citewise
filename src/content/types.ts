import type { ReactNode } from "react";

export const GROUPS = ["Choosing a tool", "Tracking and measuring", "Agencies and clients", "Cost", "API and automation"] as const;
export type Group = (typeof GROUPS)[number];

export type Link = { label: string; href: string };
export type Section = { title: string; body: ReactNode };

// One public article. `answer` opens the page and `faq` ends it; both are plain
// text because structured data repeats them word for word.
type Base = {
  slug: string;
  title: string;
  h1: string;
  description: string;
  // One line for the index page
  blurb: string;
  answer: string;
  published: string;
  updated: string;
  sections: Section[];
  faq?: { q: string; a: string }[];
  sources: Link[];
  related: Link[];
  closing: string;
};

export type Guide = Base & { kind: "guides"; group: Group };
export type Comparison = Base & { kind: "compare"; rival: string; verdict: { vayl: string[]; rival: string[] } };
export type Article = Guide | Comparison;
