"use client";

import { useMemo, useState } from "react";
import { formatDuration } from "@/lib/format";
import { useI18n } from "@/lib/i18n/react";
import { hasKnownCues, stickCueCoverage } from "@/lib/playlist-magic-cues";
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
  const [filter, setFilter] = useState("");
  const coverage = stickCueCoverage(set.tracks);
  const visible = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return set.tracks;
    return set.tracks.filter((track) => {
      const hay = `${track.title} ${track.artist} ${track.filePath}`.toLowerCase();
      return hay.includes(query);
    });
  }, [filter, set.tracks]);

  return (
    <section className="track-view">
      <header className="track-view-head">
        <button type="button" className="btn back" onClick={onBack}>
          {t("library.stick.back")}
        </button>
        <div>
          <h2>{set.name}</h2>
          <p>
            {set.kind === "history" ? t("library.stick.kindHistory") : t("library.stick.kindPlaylist")}
            {" · "}
            {t("library.stick.tracks", { count: set.tracks.length })}
            {coverage.total ? ` · ${t("library.stick.coverage", { known: coverage.known, total: coverage.total })}` : ""}
          </p>
        </div>
        {coverage.total ? (
          <div className="coverage-bar" aria-hidden="true">
            <span style={{ width: `${Math.round((coverage.known / coverage.total) * 100)}%` }} />
          </div>
        ) : null}
        <input
          className="filter"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t("library.stick.trackFilterPlaceholder")}
          aria-label={t("library.stick.trackFilterAria")}
        />
      </header>
      {visible.length === 0 ? <p className="empty-copy">{t("library.stick.trackFilterNone")}</p> : null}
      <ul className="track-list">
        {visible.map((track) => {
          const cued = hasKnownCues(track);
          const selected = selectedId === track.id;
          const index = set.tracks.findIndex((item) => item.id === track.id) + 1;
          return (
            <li key={track.id}>
              <button
                type="button"
                className={["track-row", selected ? "is-selected" : ""].filter(Boolean).join(" ")}
                onClick={() => onSelect(track)}
              >
                <span className="track-index">{String(index).padStart(2, "0")}</span>
                <span className="track-meta">
                  <strong>{track.title || track.filePath}</strong>
                  <span>
                    {[track.artist, track.bpm ? `${track.bpm} BPM` : ""].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="track-side">
                  <span
                    className={["track-cue", cued ? "is-on" : ""].join(" ")}
                    aria-label={cued ? t("library.stick.hasCues") : t("library.stick.noCues")}
                  >
                    {cued ? "✓" : ""}
                  </span>
                  <span className="track-time">{formatDuration(track.durationMs)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
