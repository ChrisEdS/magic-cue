import type { ReactNode } from "react";
import type { Metadata } from "next";
import { I18nProvider } from "@/lib/i18n/react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Magic Cue",
  description: "Cue points on rekordbox playlists from a USB stick.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <body>
        <I18nProvider>{children}</I18nProvider>
      </body>
    </html>
  );
}
