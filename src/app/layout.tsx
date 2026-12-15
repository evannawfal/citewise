import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist-sans", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL || "https://tryvayl.com"),
  title: { default: "Vayl: see and change what AI says about your company", template: "%s | Vayl" },
  description: "Vayl tracks how ChatGPT, Gemini, Google AI and other assistants answer your buyers' questions, finds the pages behind those answers, and drafts the fixes.",
  openGraph: { siteName: "Vayl", type: "website" },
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
