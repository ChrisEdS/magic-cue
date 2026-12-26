import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Barlow_Condensed, IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { CueTipLayer } from "@/components/CueTip";
import { I18nProvider } from "@/lib/i18n/react";
import "./globals.css";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin", "latin-ext"],
  display: "swap",
  variable: "--font-sans",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-mono",
});

const barlow = Barlow_Condensed({
  subsets: ["latin", "latin-ext"],
  weight: ["500", "600", "700", "800"],
  display: "swap",
  variable: "--font-display",
});

export const metadata: Metadata = {
  title: "Magic Cue",
  description: "Cue points on rekordbox playlists from a USB stick.",
  applicationName: "Magic Cue",
  appleWebApp: {
    capable: true,
    title: "Magic Cue",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  themeColor: "#e6e2d8",
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de" className={`${plexSans.variable} ${plexMono.variable} ${barlow.variable}`}>
      <body>
        <I18nProvider>
          {children}
          <CueTipLayer />
        </I18nProvider>
      </body>
    </html>
  );
}
