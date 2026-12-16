import { SITE_URL } from "@/lib/brand";
import type { Article } from "./types";

export const pathOf = (a: Article) => `/${a.kind}/${a.slug}`;
export const urlOf = (a: Article) => `${SITE_URL}${pathOf(a)}`;
