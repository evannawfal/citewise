import { ImageResponse } from "next/og";
import { BRAND } from "@/lib/brand";

export const alt = `${BRAND.name}: ${BRAND.headline}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const bar = (width: number, background = "#302e2a") => <div style={{ width, height: 26, background }} />;

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", background: "#161513", color: "#ece9e1", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 44 }}>
          <svg width="44" height="44" viewBox="0 0 18 18">
            <path d="M1 1h16v8l-8 8H1z" fill="#ece9e1" />
            <path d="M17 9v8H9z" fill="#f7d94c" />
          </svg>
          {BRAND.name}
        </div>
        <div style={{ display: "flex", fontSize: 84, lineHeight: 1.05, letterSpacing: -3, maxWidth: 900 }}>{BRAND.headline}</div>
        <div style={{ display: "flex", gap: 14 }}>
          {bar(210)}
          {bar(120)}
          {bar(190, "#f7d94c")}
          {bar(260)}
          {bar(150)}
        </div>
      </div>
    ),
    size,
  );
}
