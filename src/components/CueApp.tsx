"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppDialog } from "@/components/AppDialog";
import { BrandMark } from "@/components/BrandMark";
import { CueDeck } from "@/components/CueDeck";
import { MagicCuePlaylistMenu } from "@/components/MagicCuePlaylistMenu";
import { PlaylistTracks } from "@/components/PlaylistTracks";
import { formatDuration } from "@/lib/format";
import { errorText } from "@/lib/i18n/error";
import { useI18n } from "@/lib/i18n/react";
import {
  applyCuePresenceToStickSets,
  hasKnownCues,
  preserveKnownCues,
  readPlaylistCueCoverage,
  scanPlaylistMagic,
  stickCueCoverage,
  stickPlaylistMagicIo,
  stickTracksForMagic,
  tracksForPlaylistMagicWrite,
  unreadStickTracksForCues,
  writePlaylistMagic,
  type CueScan,
  type PlaylistMagicPass,
  type PlaylistMagicWrite,
} from "@/lib/playlist-magic-cues";
import type { RekordboxStickSet, StickTrack } from "@/lib/rekordbox-stick";
import { ensureStickWriteAccess } from "@/lib/stick-access";
import {
  hydrateStickMedia,
  isAbsentStickMiss,
  isPickerBlocked,
  loadPersistedStickHandle,
  pickAndRememberStick,
  prepareStickEject,
  readStickFromHandle,
  requestStickEject,
  requestStickRepair,
  stickPicker,
  stickPermission,
  type PersistableDir,
} from "@/lib/stick-session";
import {
  clearSavedVolumeName,
  desktopVolumeName,
  localStickVolume,
  saveVolumeName,
  savedVolumeHandle,
} from "@/lib/stick-volume-client";
import { formatMacBytes, type PioneerVolumeInfo } from "@/lib/stick-volumes";
import {
  enqueueWork,
  isRunningWorkCancelled,
  magicJobForPlaylist,
  yieldToUi,
} from "@/lib/work-queue";
import { useLiveWorkQueue } from "@/lib/work-queue-react";

type KindFilter = "all" | "playlist" | "history";
type CoverageFilter = "all" | "missing" | "complete";
type ConfirmKind = "all" | "eject" | "repair";

function stickDisplayName(label: string | null, stick: PersistableDir | null, fallback: string) {
  const volume = stick ? desktopVolumeName(stick) : null;
  if (volume) return volume;
  const first = (label ?? "").replaceAll("\\", "/").split("/").filter(Boolean)[0] ?? "";
  if (first && !["pioneer", ".pioneer", "rekordbox"].includes(first.toLowerCase())) return first;
  return label || fallback;
}

function firstPlayable(set: RekordboxStickSet): StickTrack | null {
  return set.tracks.find((track) => track.filePath.trim()) ?? set.tracks[0] ?? null;
}

export function CueApp() {
  const { t, lang, setLang, locale } = useI18n();
  const workQueue = useLiveWorkQueue();
  const [stick, setStick] = useState<PersistableDir | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [sets, setSets] = useState<RekordboxStickSet[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [cuesReady, setCuesReady] = useState(true);
  const [cueScan, setCueScan] = useState<CueScan | null>(null);
  const [volumes, setVolumes] = useState<PioneerVolumeInfo[]>([]);
  const [volumesLoading, setVolumesLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [coverageFilter, setCoverageFilter] = useState<CoverageFilter>("all");
  const [openSetId, setOpenSetId] = useState<string | null>(null);
  const [openTrackId, setOpenTrackId] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState<{ set: RekordboxStickSet; pass: PlaylistMagicPass } | null>(
    null,
  );
  const [confirmKind, setConfirmKind] = useState<ConfirmKind | null>(null);
  const [stickBusy, setStickBusy] = useState(false);
  const hydrateGen = useRef(0);
  const stickRef = useRef<PersistableDir | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);

  const stickReady = Boolean(stick);
  const volumeName = stick ? desktopVolumeName(stick) : null;
  const displayName = stickDisplayName(label, stick, t("library.stick.title"));

  const refreshVolumes = useCallback(async () => {
    try {
      const response = await fetch("/api/desktop/volumes");
      if (response.ok) {
        const payload = (await response.json()) as { volumes?: PioneerVolumeInfo[] };
        if (Array.isArray(payload.volumes)) setVolumes(payload.volumes);
      }
    } catch {
      /* browser without the desktop volume API */
    } finally {
      setVolumesLoading(false);
    }
  }, []);

  const loadStick = useCallback(
    async (handle: PersistableDir) => {
      setReading(true);
      setError(null);
      setStatus(t("library.stick.reading"));
      setOpenSetId(null);
      setOpenTrackId(null);
      try {
        if (!(await stickPermission(handle, "read", true))) {
          throw new Error(t("exports.stick.denied"));
        }
        const read = await readStickFromHandle(handle);
        stickRef.current = handle;
        setStick(handle);
        setLabel(read.label);
        setSets((current) => preserveKnownCues(current, read.sets));
        setStatus(null);
        setReading(false);
        const gen = ++hydrateGen.current;
        const unread = unreadStickTracksForCues(read.sets);
        if (!unread.length) {
          setCuesReady(true);
          return;
        }
        setCuesReady(false);
        const io = stickPlaylistMagicIo(handle, {
          isCancelled: () => gen !== hydrateGen.current,
        });
        const presence = await readPlaylistCueCoverage(unread, io, (done, total, map) => {
          if (gen !== hydrateGen.current) return;
          setCueScan({ done, total, setId: null });
          if (map?.size) {
            setSets((current) => applyCuePresenceToStickSets(current, new Map(map)));
          }
        });
        if (gen !== hydrateGen.current) return;
        if (presence.size) {
          setSets((current) => applyCuePresenceToStickSets(current, presence));
        }
        setCuesReady(true);
        setCueScan(null);
      } catch (caught) {
        if (desktopVolumeName(handle) && isAbsentStickMiss(caught)) {
          clearSavedVolumeName();
          setError(t("library.stick.notMounted.text"));
        } else {
          setError(errorText(caught, t, "exports.stick.notFound"));
        }
      } finally {
        setReading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await refreshVolumes();
      if (cancelled) return;
      const saved = savedVolumeHandle();
      if (saved) {
        await loadStick(saved);
        return;
      }
      const persisted = await loadPersistedStickHandle().catch(() => null);
      if (persisted && !cancelled && (await stickPermission(persisted, "read", false))) {
        await loadStick(persisted);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadStick, refreshVolumes]);

  useEffect(() => {
    if (stickReady) return;
    const onFocus = () => void refreshVolumes();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshVolumes, stickReady]);

  useEffect(() => {
    if (!status) return;
    const id = window.setTimeout(() => setStatus(null), 5200);
    return () => window.clearTimeout(id);
  }, [status]);

  async function chooseFolder() {
    setError(null);
    try {
      const handle = await pickAndRememberStick("readwrite");
      if (!handle) return;
      await loadStick(handle);
    } catch (caught) {
      if (isPickerBlocked(caught)) {
        setError(t("library.stick.blocked.text"));
        return;
      }
      setError(errorText(caught, t, "exports.stick.notFound"));
    }
  }

  async function connectVolume(name: string) {
    saveVolumeName(name);
    await loadStick(localStickVolume(name));
  }

  function resetLibrary() {
    hydrateGen.current += 1;
    stickRef.current = null;
    setStick(null);
    setLabel(null);
    setSets([]);
    setOpenSetId(null);
    setOpenTrackId(null);
    setCueScan(null);
    setCuesReady(true);
    setReading(false);
  }

  async function ejectConnectedStick() {
    if (!volumeName) return;
    setStickBusy(true);
    setError(null);
    setStatus(t("library.stick.ejecting"));
    try {
      await prepareStickEject();
      await requestStickEject(volumeName);
      clearSavedVolumeName();
      resetLibrary();
      setStatus(t("library.stick.ejected", { name: volumeName }));
      await refreshVolumes();
    } catch {
      setError(t("library.stick.ejectFailed"));
      setStatus(null);
    } finally {
      setStickBusy(false);
    }
  }

  async function repairConnectedStick() {
    if (!volumeName) return;
    setStickBusy(true);
    setError(null);
    setStatus(t("library.stick.repairing"));
    try {
      await requestStickRepair(volumeName);
      setStatus(t("library.stick.repaired", { name: volumeName }));
    } catch {
      setError(t("library.stick.repairFailed"));
      setStatus(null);
    } finally {
      setStickBusy(false);
    }
  }

  async function playlistRoot(write: boolean) {
    const root =
      stickRef.current ??
      savedVolumeHandle() ??
      (await loadPersistedStickHandle().catch(() => null));
    if (!root) {
      setStatus(t("library.stick.magicNoStick"));
      return null;
    }
    if (!write) return root;
    const writable = await ensureStickWriteAccess(root);
    if (!writable) {
      setStatus(t("library.stick.magicNoStick"));
      return null;
    }
    return writable;
  }

  async function readPlaylistCues(set: RekordboxStickSet) {
    const inputs = stickTracksForMagic(set.tracks);
    if (!inputs.length) {
      setStatus(t("library.stick.magicNoFile"));
      return;
    }
    const root = await playlistRoot(false);
    if (!root) return;
    const io = stickPlaylistMagicIo(root, {
      yieldEach: yieldToUi,
      isCancelled: isRunningWorkCancelled,
    });
    await enqueueWork(
      async () => {
        const presence = await readPlaylistCueCoverage(inputs, io, (done, total) => {
          setCueScan({ done, total, setId: set.id });
        });
        setSets((current) => applyCuePresenceToStickSets(current, presence, set.id));
        const coverage = {
          known: [...presence.values()].filter(Boolean).length,
          total: presence.size,
        };
        setStatus(
          t("library.stick.magicReadDone", {
            known: String(coverage.known),
            total: String(coverage.total),
          }),
        );
      },
      {
        operation: "magic-cues",
        key: `magic:read:${set.id}`,
        label: t("library.stick.magicRead"),
        target: set.name,
      },
    ).finally(() => setCueScan(null));
  }

  function magicStatus(
    result: { written: readonly PlaylistMagicWrite[]; failed: number },
    pass: PlaylistMagicPass,
    skippedExisting = 0,
  ) {
    const passLabel = pass === "out" ? t("library.stick.magicOut") : t("library.stick.magicMix");
    if (!result.written.length) {
      setStatus(
        result.failed
          ? t("library.stick.magicFailed", { failed: String(result.failed) })
          : t("library.stick.magicNone"),
      );
      return;
    }
    const done =
      skippedExisting > 0
        ? t("library.stick.magicDoneSkip", {
            written: String(result.written.length),
            skipped: String(skippedExisting),
            pass: passLabel,
          })
        : t("library.stick.magicDone", {
            written: String(result.written.length),
            pass: passLabel,
          });
    setStatus(
      result.failed
        ? `${done} ${t("library.stick.magicFailed", { failed: String(result.failed) })}`
        : done,
    );
  }

  async function writePlaylistMagicMode(
    set: RekordboxStickSet,
    pass: PlaylistMagicPass,
    mode: "missing" | "all",
  ) {
    const withPath = set.tracks.filter((track) => track.filePath.trim());
    const targets =
      mode === "missing" ? withPath.filter((track) => !hasKnownCues(track)) : withPath;
    const inputs = stickTracksForMagic(targets);
    if (!withPath.length) {
      setStatus(t("library.stick.magicNoFile"));
      return;
    }
    if (!inputs.length) {
      setStatus(t("library.stick.magicNoneMissing"));
      return;
    }
    const root = await playlistRoot(true);
    if (!root) return;
    const io = stickPlaylistMagicIo(root, {
      yieldEach: yieldToUi,
      isCancelled: isRunningWorkCancelled,
    });
    await enqueueWork(
      async () => {
        const scan = await scanPlaylistMagic(inputs, io);
        const ready = tracksForPlaylistMagicWrite(scan, mode === "missing" ? "skip" : "replace");
        if (!ready.length) {
          setStatus(
            mode === "missing" ? t("library.stick.magicNoneMissing") : t("library.stick.magicNone"),
          );
          return;
        }
        const result = await writePlaylistMagic(ready, pass, (key) => t(key), io);
        setSets((current) =>
          applyCuePresenceToStickSets(
            current,
            new Map(result.written.map((item) => [item.filePath, true])),
            set.id,
          ),
        );
        magicStatus(result, pass, mode === "missing" ? scan.existingCount : 0);
      },
      {
        operation: "magic-cues",
        key: `magic:${mode}:${pass}:${set.id}`,
        label:
          mode === "missing"
            ? pass === "out"
              ? t("library.stick.magicMissingOut")
              : t("library.stick.magicMissingMix")
            : pass === "out"
              ? t("library.stick.magicAllOut")
              : t("library.stick.magicAllMix"),
        target: set.name,
      },
    );
  }

  const overall = useMemo(() => {
    let known = 0;
    let total = 0;
    for (const set of sets) {
      const coverage = stickCueCoverage(set.tracks);
      known += coverage.known;
      total += coverage.total;
    }
    return { known, total };
  }, [sets]);

  const visible = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return sets.filter((set) => {
      if (kind !== "all" && set.kind !== kind) return false;
      if (coverageFilter !== "all") {
        const coverage = stickCueCoverage(set.tracks);
        const complete = coverage.total > 0 && coverage.known >= coverage.total;
        if (coverageFilter === "complete" && !complete) return false;
        if (coverageFilter === "missing" && complete) return false;
      }
      if (!query) return true;
      return set.name.toLowerCase().includes(query) || set.path.toLowerCase().includes(query);
    });
  }, [coverageFilter, filter, kind, sets]);

  const openSet = useMemo(
    () => (openSetId ? (sets.find((set) => set.id === openSetId) ?? null) : null),
    [openSetId, sets],
  );
  const openTrack = useMemo(
    () => (openSet && openTrackId ? (openSet.tracks.find((track) => track.id === openTrackId) ?? null) : null),
    [openSet, openTrackId],
  );

  useEffect(() => {
    if (!openSet || !stick || desktopVolumeName(stick)) return;
    const paths = openSet.tracks.map((track) => track.filePath).filter(Boolean);
    if (!paths.length) return;
    void hydrateStickMedia(stick, paths);
  }, [openSet, stick]);

  const canPickFolder = useSyncExternalStore(
    () => () => undefined,
    () => Boolean(stickPicker()),
    () => false,
  );

  const progressTotal = cueScan?.total ?? 0;
  const progressDone = cueScan?.done ?? 0;
  const progressPct = progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0;
  const coveragePct = overall.total > 0 ? Math.round((overall.known / overall.total) * 100) : 0;
  const coverageLabel =
    overall.total > 0 && overall.known > 0 && coveragePct === 0 ? "<1%" : `${coveragePct}%`;

  function openPlaylist(set: RekordboxStickSet) {
    setOpenSetId(set.id);
    setOpenTrackId(firstPlayable(set)?.id ?? null);
  }

  function selectTrack(track: StickTrack) {
    setOpenTrackId(track.id);
  }

  function stepTrack(delta: number) {
    if (!openSet || !openTrack) return;
    const index = openSet.tracks.findIndex((track) => track.id === openTrack.id);
    const next = openSet.tracks[index + delta];
    if (next) setOpenTrackId(next.id);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "/" && !typing && !openSet) {
        event.preventDefault();
        filterRef.current?.focus();
      }
      if (event.key === "Escape" && !confirmAll && !confirmKind) {
        if (openSet) {
          setOpenSetId(null);
          setOpenTrackId(null);
        }
      }
      if (!typing && openSet && (event.key === "ArrowDown" || event.key === "j")) {
        event.preventDefault();
        stepTrack(1);
      }
      if (!typing && openSet && (event.key === "ArrowUp" || event.key === "k")) {
        event.preventDefault();
        stepTrack(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <BrandMark size={40} title={t("app.logoAlt")} />
          <div className="brand-copy">
            <h1>{t("app.title")}</h1>
            <p>{t("app.tagline")}</p>
          </div>
        </div>
        <div className="topbar-end">
          {stickReady ? (
            <div className="stick-chip">
              <span className="stick-dot" aria-hidden="true" />
              <div>
                <strong>{displayName}</strong>
                <p>
                  {t("library.stick.playlistsLoaded", { count: sets.length })}
                  {overall.total
                    ? ` · ${t("library.stick.coverage", { known: overall.known, total: overall.total })}`
                    : ""}
                </p>
              </div>
              <div className="stick-chip-actions">
                {volumeName ? (
                  <>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={stickBusy || reading}
                      onClick={() => setConfirmKind("repair")}
                    >
                      {t("library.stick.repair")}
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={stickBusy || reading}
                      onClick={() => setConfirmKind("eject")}
                    >
                      {t("library.stick.eject")}
                    </button>
                  </>
                ) : null}
                {canPickFolder ? (
                  <button type="button" className="btn" disabled={reading || stickBusy} onClick={() => void chooseFolder()}>
                    {t("library.stick.change")}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="lang-switch" role="group" aria-label={t("app.lang.aria")}>
            <button type="button" aria-pressed={lang === "de"} onClick={() => setLang("de")}>
              {t("app.lang.de")}
            </button>
            <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")}>
              {t("app.lang.en")}
            </button>
          </div>
        </div>
      </header>

      <main className="shell">
        {!stickReady ? (
          <section className="hero">
            <div className="hero-brand">
              <BrandMark size={64} />
              <div>
                <p className="volume-kicker">{t("library.stick.heroKicker")}</p>
                <h2>{t("library.stick.onboardTitle")}</h2>
                <p>{t("library.stick.onboardPioneer")}</p>
              </div>
            </div>
            <ol className="hero-steps">
              <li>
                <span>01</span>
                <strong>{t("library.stick.stepPlug")}</strong>
                {t("library.stick.onboardPlug")}
              </li>
              <li>
                <span>02</span>
                <strong>{t("library.stick.stepPick")}</strong>
                {t("library.stick.onboardPick")}
              </li>
              <li>
                <span>03</span>
                <strong>{t("library.stick.stepCue")}</strong>
                {t("app.tagline")}
              </li>
            </ol>
            {volumesLoading ? <p>{t("library.stick.volumesLoading")}</p> : null}
            {volumes.length > 0 ? (
              <ul className="volume-grid" aria-label={t("library.stick.volumesAria")}>
                {volumes.map((volume) => (
                  <li key={volume.name}>
                    <button
                      type="button"
                      className="volume-card"
                      disabled={reading}
                      onClick={() => void connectVolume(volume.name)}
                    >
                      <span className="volume-kicker">{t("library.stick.volumeConnect")}</span>
                      <strong>{volume.name}</strong>
                      <p>
                        {volume.playlists != null && volume.tracks != null
                          ? t("library.stick.volumeCounts", {
                              playlists: volume.playlists,
                              tracks: volume.tracks,
                            })
                          : t("library.stick.volumeConnect")}
                        {volume.freeBytes
                          ? ` · ${t("library.stick.freeSpace", { size: formatMacBytes(volume.freeBytes, locale) })}`
                          : ""}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="onboard-actions">
              {canPickFolder ? (
                <button type="button" className="btn primary" disabled={reading} onClick={() => void chooseFolder()}>
                  {t("library.stick.chooseFolder")}
                </button>
              ) : volumes.length === 0 ? (
                <button type="button" className="btn primary" disabled={reading} onClick={() => void chooseFolder()}>
                  {t("library.stick.choose")}
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {reading || cueScan ? (
          <div
            className="progress"
            role="progressbar"
            aria-label={t("library.stick.progressAria")}
            aria-valuemin={0}
            aria-valuemax={progressTotal || 100}
            aria-valuenow={cueScan ? progressDone : undefined}
          >
            <div
              className={["progress-bar", cueScan ? "" : "is-indeterminate"].filter(Boolean).join(" ")}
              style={cueScan ? { width: `${progressPct}%` } : undefined}
            />
            <p>
              {cueScan
                ? t("library.stick.cuesScan", { done: cueScan.done, total: cueScan.total })
                : t("library.stick.reading")}
            </p>
          </div>
        ) : null}

        {workQueue.magicPlaylistJobs.length ? (
          <ul className="job-list">
            {workQueue.magicPlaylistJobs.map((job) => (
              <li key={job.id} className="job-strip">
                <strong>{job.target ?? job.label}</strong>
                <span>
                  {job.label}
                  {job.status === "queued"
                    ? ` · ${t("library.stick.magicQueueWaiting", { position: job.position })}`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        {openSet && stick ? (
          <div className="workspace">
            <PlaylistTracks
              set={openSet}
              selectedId={openTrackId}
              onSelect={selectTrack}
              onBack={() => {
                setOpenSetId(null);
                setOpenTrackId(null);
              }}
            />
            {openTrack ? (
              <CueDeck
                key={openTrack.id}
                track={openTrack}
                root={stick}
                onPrev={() => stepTrack(-1)}
                onNext={() => stepTrack(1)}
                onSaved={(filePath) => {
                  setSets((current) =>
                    applyCuePresenceToStickSets(current, new Map([[filePath, true]]), openSet.id),
                  );
                }}
              />
            ) : (
              <div className="workspace-empty">
                <p>{t("library.stick.pickTrack")}</p>
              </div>
            )}
          </div>
        ) : sets.length ? (
          <>
            <div className="library-head">
              <div>
                <p className="page-kicker">{displayName}</p>
                <h2>{t("library.stick.libraryTitle")}</h2>
              </div>
            </div>
            <div className="stat-grid">
              <article className="stat-card">
                <p>{t("library.stick.kindPlaylist")}</p>
                <strong>{sets.length}</strong>
              </article>
              <article className="stat-card">
                <p>{t("library.stick.magic")}</p>
                <strong>
                  {overall.total ? `${overall.known}/${overall.total}` : "—"}
                </strong>
                {overall.total ? (
                  <div className="coverage-bar" aria-hidden="true">
                    <span style={{ width: `${Math.max(coveragePct, overall.known ? 2 : 0)}%` }} />
                  </div>
                ) : null}
                {overall.total ? <p>{coverageLabel}</p> : null}
              </article>
            </div>
            <div className="playlist-toolbar">
              <input
                ref={filterRef}
                className="filter"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={t("library.stick.filterPlaceholder")}
                aria-label={t("library.stick.filterAria")}
              />
              <div className="kind-switch" role="group" aria-label={t("library.stick.filterKindAria")}>
                {(["all", "playlist", "history"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={kind === value}
                    onClick={() => setKind(value)}
                  >
                    {value === "all"
                      ? t("library.stick.kindAll")
                      : value === "history"
                        ? t("library.stick.kindHistory")
                        : t("library.stick.kindPlaylist")}
                  </button>
                ))}
              </div>
              <div className="coverage-switch" role="group" aria-label={t("library.stick.filterCoverageAria")}>
                {(["all", "missing", "complete"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={coverageFilter === value}
                    onClick={() => setCoverageFilter(value)}
                  >
                    {value === "all"
                      ? t("library.stick.coverageAll")
                      : value === "missing"
                        ? t("library.stick.coverageMissing")
                        : t("library.stick.coverageComplete")}
                  </button>
                ))}
              </div>
            </div>
            {visible.length === 0 ? <p className="empty-copy">{t("library.stick.filterNone")}</p> : null}
            <ul className="playlist-list">
              {visible.map((set) => {
                const fileCount = set.tracks.filter((track) => track.filePath.trim()).length;
                const coverage = stickCueCoverage(set.tracks);
                const missingCount = set.tracks.filter(
                  (track) => track.filePath.trim() && !hasKnownCues(track),
                ).length;
                const magicJob = magicJobForPlaylist(workQueue.jobs, set.id);
                const cueScanForSet = cueScan && cueScan.setId === set.id ? cueScan : null;
                const duration = set.tracks.reduce((sum, track) => sum + (track.durationMs || 0), 0);
                const pct = coverage.total ? Math.round((coverage.known / coverage.total) * 100) : 0;
                return (
                  <li key={set.id} className={["playlist-row", magicJob ? "is-busy" : ""].filter(Boolean).join(" ")}>
                    <button
                      type="button"
                      className="playlist-open"
                      onClick={() => openPlaylist(set)}
                      aria-label={`${t("library.stick.openPlaylist")}: ${set.name}`}
                    >
                      <strong>{set.name}</strong>
                      <div className="playlist-meta">
                        <span className="kind-tag">
                          {set.kind === "history"
                            ? t("library.stick.kindHistory")
                            : t("library.stick.kindPlaylist")}
                        </span>
                        <p>
                          {t("library.stick.tracks", { count: set.tracks.length })}
                          {duration ? ` · ${formatDuration(duration)}` : ""}
                          {coverage.total ? ` · ${coverage.known}/${coverage.total}` : ""}
                          {missingCount ? ` · ${t("library.stick.missingCount", { count: missingCount })}` : ""}
                        </p>
                      </div>
                      {coverage.total ? (
                        <div className="coverage-bar" aria-hidden="true">
                          <span style={{ width: `${pct}%` }} />
                        </div>
                      ) : null}
                    </button>
                    <MagicCuePlaylistMenu
                      ariaLabel={`${t("library.stick.magicAria", { name: set.name })}. ${t("library.stick.magicCoverageAria", { known: coverage.known, total: coverage.total })}`}
                      moreAria={t("library.stick.moreAria", { name: set.name })}
                      busy={Boolean(magicJob)}
                      busyHint={
                        magicJob
                          ? magicJob.status === "running"
                            ? t("library.stick.magicBusyNamed", { name: set.name })
                            : t("library.stick.magicQueueWaiting", { position: magicJob.position })
                          : undefined
                      }
                      stickReady={stickReady}
                      cuesReady={cuesReady && !cueScanForSet}
                      cuesProgress={cueScanForSet ?? (cuesReady ? null : cueScan)}
                      fileCount={fileCount}
                      missingCount={missingCount}
                      onChooseStick={() => void chooseFolder()}
                      onRead={() => void readPlaylistCues(set)}
                      onMissingMix={() => void writePlaylistMagicMode(set, "mix", "missing")}
                      onMissingOut={() => void writePlaylistMagicMode(set, "out", "missing")}
                      onAllMix={() => setConfirmAll({ set, pass: "mix" })}
                      onAllOut={() => setConfirmAll({ set, pass: "out" })}
                    />
                  </li>
                );
              })}
            </ul>
          </>
        ) : reading ? (
          <p className="empty-copy">{t("library.stick.readingHint")}</p>
        ) : stickReady ? (
          <p className="empty-copy">{t("library.stick.filterNone")}</p>
        ) : null}
      </main>

      {error || status ? (
        <div className="toast-stack">
          {error ? (
            <div className="toast error" role="alert">
              <p>{error}</p>
              <button type="button" className="icon-btn" aria-label={t("app.dismiss")} onClick={() => setError(null)}>
                ×
              </button>
            </div>
          ) : null}
          {status ? (
            <div className="toast" role="status">
              <p>{status}</p>
              <button type="button" className="icon-btn" aria-label={t("app.dismiss")} onClick={() => setStatus(null)}>
                ×
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {confirmAll ? (
        <AppDialog
          title={t("library.stick.confirmAllTitle")}
          onClose={() => setConfirmAll(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setConfirmAll(null)}>
                {t("library.stick.cancel")}
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  const next = confirmAll;
                  setConfirmAll(null);
                  void writePlaylistMagicMode(next.set, next.pass, "all");
                }}
              >
                {t("library.stick.confirmAll")}
              </button>
            </>
          }
        >
          <p>
            {confirmAll.pass === "out"
              ? t("library.stick.confirmAllOut", {
                  count: confirmAll.set.tracks.filter((track) => track.filePath.trim()).length,
                })
              : t("library.stick.confirmAllMix", {
                  count: confirmAll.set.tracks.filter((track) => track.filePath.trim()).length,
                })}
          </p>
        </AppDialog>
      ) : null}

      {confirmKind === "eject" && volumeName ? (
        <AppDialog
          title={t("library.stick.ejectTitle")}
          onClose={() => setConfirmKind(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setConfirmKind(null)}>
                {t("library.stick.cancel")}
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  setConfirmKind(null);
                  void ejectConnectedStick();
                }}
              >
                {t("library.stick.ejectConfirm")}
              </button>
            </>
          }
        >
          <p>{t("library.stick.ejectBody", { name: volumeName })}</p>
        </AppDialog>
      ) : null}

      {confirmKind === "repair" && volumeName ? (
        <AppDialog
          title={t("library.stick.repairTitle")}
          onClose={() => setConfirmKind(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setConfirmKind(null)}>
                {t("library.stick.cancel")}
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setConfirmKind(null);
                  void repairConnectedStick();
                }}
              >
                {t("library.stick.repairConfirm")}
              </button>
            </>
          }
        >
          <p>{t("library.stick.repairBody", { name: volumeName })}</p>
        </AppDialog>
      ) : null}
    </div>
  );
}
