import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Magic Cue",
    short_name: "Magic Cue",
    description: "Cue points on rekordbox playlists from a USB stick.",
    start_url: "/",
    display: "standalone",
    background_color: "#e6e2d8",
    theme_color: "#e6e2d8",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
