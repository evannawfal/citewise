import { customAlphabet } from "nanoid";
import crypto from "node:crypto";

const alpha = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 14);

export const id = (prefix: string) => `${prefix}_${alpha()}`;

export const randomHex = (bytes: number) => crypto.randomBytes(bytes).toString("hex");

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export function slugify(s: string) {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}
