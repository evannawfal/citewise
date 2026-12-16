import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { BRAND, SITE_URL } from "@/lib/brand";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist-sans", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: BRAND.title, template: `%s | ${BRAND.name}` },
  description: BRAND.description,
  // "./" is the address of whichever page is being rendered
  openGraph: { siteName: BRAND.name, type: "website", url: "./" },
  verification: { google: process.env.GOOGLE_SITE_VERIFICATION || undefined },
};

// Runs before first paint so a saved light theme never flashes dark.
const THEME = `try{var t=localStorage.getItem("vayl-theme");if(t==="light")document.documentElement.dataset.theme="light"}catch(e){}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="min-h-dvh">
        <script dangerouslySetInnerHTML={{ __html: THEME }} />
        {children}
      </body>
    </html>
  );
}
