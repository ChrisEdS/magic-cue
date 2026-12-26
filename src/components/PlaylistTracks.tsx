"use client";

import { formatDuration } from "@/lib/format";
import { useI18n } from "@/lib/i18n/react";
import { hasKnownCues } from "@/lib/playlist-magic-cues";
import type { RekordboxStickSet, StickTrack } from "@/lib/rekordbox-stick";

export function PlaylistTracks({
  set,
  selectedId,
  onSelect,
  onBack,
}: {
  set: RekordboxStickSet;
  selectedId: string | null;
  onSelect: (track: StickTrack) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();

  return (
    <section className="track-view">
      <button type="button" className="btn back" onClick={onBack}>
        {t("library.stick.back")}
      </button>
      <header className="track-view-head">
        <h2>{set.name}</h2>
        <p>
          {set.kind === "history" ? t("library.stick.kindHistory") : t("library.stick.kindPlaylist")}
          {" · "}
          {t("library.stick.tracks", { count: set.tracks.length })}
        </p>
      </header>
      <ul className="track-list">
        {set.tracks.map((track) => {
          const cued = hasKnownCues(track);
          const selected = selectedId === track.id;
          return (
            <li key={track.id}>
              <button
                type="button"
                className={["track-row", selected ? "is-selected" : ""].filter(Boolean).join(" ")}
                onClick={() => onSelect(track)}
              >
                <span className={["track-cue", cued ? "is-on" : ""].join(" ")} aria-label={cued ? t("library.stick.hasCues") : t("library.stick.noCues")}>
                  {cued ? "✓" : "·"}
                </span>
                <span className="track-meta">
                  <strong>{track.title || track.filePath}</strong>
                  <span>
                    {[track.artist, track.bpm ? `${track.bpm} BPM` : "", formatDuration(track.durationMs)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
