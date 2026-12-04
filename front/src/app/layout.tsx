import type { Metadata } from "next";
import { Inter } from "next/font/google";
import type { ReactNode } from "react";
import "@/styles/tokens.css";
import "@/styles/globals.css";
import { Providers } from "./providers";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: "EventHub · Ynov Connect",
  description: "Catalogue et gestion des événements Ynov — Atelier 6.",
  openGraph: {
    type: "website",
    siteName: "EventHub",
    locale: "fr_FR",
    title: "EventHub · Ynov Connect",
    description: "Catalogue et gestion des événements Ynov — Atelier 6.",
  },
  twitter: { card: "summary_large_image" },
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" className={inter.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
