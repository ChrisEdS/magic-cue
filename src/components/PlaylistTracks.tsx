"use client";

import { useMemo, useRef, useState, type ReactNode, type UIEvent } from "react";
import { FilterField } from "@/components/FilterField";
import { formatDuration } from "@/lib/format";
import { useI18n } from "@/lib/i18n/react";
import { hasKnownCues, stickCueCoverage } from "@/lib/playlist-magic-cues";
import { filterPlaylistTracks } from "@/lib/playlist-track-skip";
import type { RekordboxStickSet, StickTrack } from "@/lib/rekordbox-stick";

export function PlaylistTracks({
  set,
  selectedId,
  checkedIds,
  onSelect,
  onCheckedIdsChange,
  onBack,
  unsavedPaths,
  filter,
  onFilterChange,
  batch,
}: {
  set: RekordboxStickSet;
  selectedId: string | null;
  checkedIds: readonly string[];
  onSelect: (track: StickTrack) => void;
  onCheckedIdsChange: (ids: string[]) => void;
  onBack: () => void;
  unsavedPaths?: ReadonlySet<string>;
  filter: string;
  onFilterChange: (value: string) => void;
  batch?: ReactNode;
}) {
  const { t } = useI18n();
  const lastCheckIndex = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const coverage = stickCueCoverage(set.tracks);
  const rowHeight = readTrackRowHeight();
  const windowSize = 80;
  const checked = useMemo(() => new Set(checkedIds), [checkedIds]);
  const visible = useMemo(() => filterPlaylistTracks(set.tracks, filter), [filter, set.tracks]);

  function toggleCheck(track: StickTrack, shiftKey: boolean) {
    const index = visible.findIndex((item) => item.id === track.id);
    if (index < 0) return;
    const next = new Set(checked);
    if (shiftKey && lastCheckIndex.current != null) {
      const from = Math.min(lastCheckIndex.current, index);
      const to = Math.max(lastCheckIndex.current, index);
      const add = !checked.has(track.id);
      for (let i = from; i <= to; i += 1) {
        const id = visible[i]?.id;
        if (!id) continue;
        if (add) next.add(id);
        else next.delete(id);
      }
    } else if (next.has(track.id)) next.delete(track.id);
    else next.add(track.id);
    lastCheckIndex.current = index;
    onCheckedIdsChange([...next]);
  }

  function selectVisible() {
    const next = new Set(checked);
    for (const track of visible) next.add(track.id);
    onCheckedIdsChange([...next]);
  }

  return (
    <section className="track-view">
      <header className="track-view-head">
        <button type="button" className="btn back" onClick={onBack}>
          {t("library.stick.back")}
        </button>
        <div className="track-view-title">
          <h2>{set.name}</h2>
          <p>
            {set.kind === "history" ? t("library.stick.kindHistory") : t("library.stick.kindPlaylist")}
            {" · "}
            {t("library.stick.tracks", { count: set.tracks.length })}
            {coverage.total ? ` · ${t("library.stick.coverage", { known: coverage.known, total: coverage.total })}` : ""}
            {checkedIds.length ? ` · ${t("library.stick.selectedCount", { count: checkedIds.length })}` : ""}
          </p>
        </div>
        {coverage.total ? (
          <div className="coverage-bar" aria-hidden="true">
            <span style={{ width: `${Math.round((coverage.known / coverage.total) * 100)}%` }} />
          </div>
        ) : null}
        <FilterField
          value={filter}
          onChange={onFilterChange}
          placeholder={t("library.stick.trackFilterPlaceholder")}
          ariaLabel={t("library.stick.trackFilterAria")}
          clearLabel={t("library.stick.filterClear")}
        />
        <div className="track-select-bar">
          <button type="button" className="btn ghost" onClick={selectVisible} disabled={visible.length === 0}>
            {t("library.stick.selectAll")}
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => onCheckedIdsChange([])}
            disabled={checkedIds.length === 0}
          >
            {t("library.stick.selectNone")}
          </button>
        </div>
        {batch}
      </header>
      {visible.length === 0 && set.tracks.length > 0 ? (
        <p className="empty-copy">{t("library.stick.trackFilterNone")}</p>
      ) : null}
      {visible.length ? (
        <ul
          className="track-list"
          onScroll={(event: UIEvent<HTMLUListElement>) => setScrollTop(event.currentTarget.scrollTop)}
        >
        {(() => {
          const virtual = visible.length > windowSize;
          const start = virtual ? Math.max(0, Math.floor(scrollTop / rowHeight) - 8) : 0;
          const end = virtual ? Math.min(visible.length, start + windowSize + 16) : visible.length;
          const slice = visible.slice(start, end);
          return (
            <>
              {virtual ? <li aria-hidden="true" style={{ height: start * rowHeight }} /> : null}
              {slice.map((track) => {
                const cued = hasKnownCues(track);
                const unknown = track.hasCues === undefined;
                const selected = selectedId === track.id;
                const isChecked = checked.has(track.id);
                const index = set.tracks.findIndex((item) => item.id === track.id) + 1;
                const name = track.title || track.filePath;
                const unsaved = Boolean(unsavedPaths?.has(track.filePath));
                return (
                  <li key={track.id}>
                    <div className={["track-line", selected ? "is-selected" : ""].filter(Boolean).join(" ")}>
                      <label className="track-check">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          aria-label={t("library.stick.trackCheckAria", { name })}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            toggleCheck(track, event.shiftKey);
                          }}
                          onChange={() => undefined}
                        />
                      </label>
                      <button
                        type="button"
                        className={["track-row", selected ? "is-selected" : ""].filter(Boolean).join(" ")}
                        onClick={() => onSelect(track)}
                      >
                        <span className="track-index">{String(index).padStart(2, "0")}</span>
                        <span className="track-meta">
                          <strong>{name}</strong>
                          <span>
                            {[track.artist, track.bpm ? t("library.stick.bpm", { bpm: track.bpm }) : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        <span className="track-side">
                          <span className="track-side-head">
                            {unsaved ? (
                              <span className="track-unsaved" data-tooltip={t("library.stick.unsavedTrack")}>
                                {t("deck.unsaved")}
                              </span>
                            ) : null}
                            <span
                              className={["track-cue", cued ? "is-on" : ""].join(" ")}
                              data-tooltip={
                                unknown
                                  ? t("library.stick.cuesUnknown")
                                  : cued
                                    ? t("library.stick.hasCues")
                                    : t("library.stick.noCues")
                              }
                              aria-label={
                                unknown
                                  ? t("library.stick.cuesUnknown")
                                  : cued
                                    ? t("library.stick.hasCues")
                                    : t("library.stick.noCues")
                              }
                            >
                              {cued ? "✓" : unknown ? "…" : ""}
                            </span>
                          </span>
                          <span className="track-time">{formatDuration(track.durationMs)}</span>
                        </span>
                      </button>
                    </div>
                  </li>
                );
              })}
              {virtual ? <li aria-hidden="true" style={{ height: Math.max(0, visible.length - end) * rowHeight }} /> : null}
            </>
          );
        })()}
      </ul>
      ) : null}
    </section>
  );
}

function readTrackRowHeight() {
  if (typeof document === "undefined") return 56;
  const next = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--row-track"));
  return Number.isFinite(next) && next > 0 ? next : 56;
}
