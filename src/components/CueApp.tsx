"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
  isPickerBlocked,
  loadPersistedStickHandle,
  pickAndRememberStick,
  readStickFromHandle,
  stickPicker,
  stickPermission,
  type PersistableDir,
} from "@/lib/stick-session";
import {
  desktopVolumeName,
  localStickVolume,
  saveVolumeName,
  savedVolumeHandle,
} from "@/lib/stick-volume-client";
import type { PioneerVolumeInfo } from "@/lib/stick-volumes";
import {
  enqueueWork,
  isRunningWorkCancelled,
  magicJobForPlaylist,
  yieldToUi,
} from "@/lib/work-queue";
import { useLiveWorkQueue } from "@/lib/work-queue-react";

type KindFilter = "all" | "playlist" | "history";

function ConfirmAll({
  pass,
  count,
  onCancel,
  onConfirm,
}: {
  pass: PlaylistMagicPass;
  count: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="dialog-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="dialog"
        role="dialog"
        aria-labelledby="confirm-all-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-all-title">{t("library.stick.confirmAllTitle")}</h2>
        <p>
          {pass === "out"
            ? t("library.stick.confirmAllOut", { count })
            : t("library.stick.confirmAllMix", { count })}
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>
            {t("library.stick.cancel")}
          </button>
          <button type="button" className="btn danger" onClick={onConfirm}>
            {t("library.stick.confirmAll")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function CueApp() {
  const { t, lang, setLang } = useI18n();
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
  const [filter, setFilter] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [openSetId, setOpenSetId] = useState<string | null>(null);
  const [openTrackId, setOpenTrackId] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState<{ set: RekordboxStickSet; pass: PlaylistMagicPass } | null>(
    null,
  );
  const hydrateGen = useRef(0);
  const stickRef = useRef<PersistableDir | null>(null);

  const stickReady = Boolean(stick);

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
        setError(errorText(caught, t, "exports.stick.notFound"));
      } finally {
        setReading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/desktop/volumes");
        if (response.ok) {
          const payload = (await response.json()) as { volumes?: PioneerVolumeInfo[] };
          if (!cancelled && Array.isArray(payload.volumes)) setVolumes(payload.volumes);
        }
      } catch {
        /* browser without the desktop volume API */
      }
      const saved = savedVolumeHandle();
      if (saved && !cancelled) {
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
  }, [loadStick]);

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
      if (!query) return true;
      return set.name.toLowerCase().includes(query) || set.path.toLowerCase().includes(query);
    });
  }, [filter, kind, sets]);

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

  function coverageClass(set: RekordboxStickSet, busy: boolean) {
    const coverage = stickCueCoverage(set.tracks);
    const tone =
      coverage.total === 0
        ? ""
        : coverage.known >= coverage.total
          ? "is-complete"
          : "is-incomplete";
    return ["playlist-row", tone, busy ? "is-busy" : ""].filter(Boolean).join(" ");
  }

  function openPlaylist(set: RekordboxStickSet) {
    setOpenSetId(set.id);
    setOpenTrackId(null);
  }

  function selectTrack(track: StickTrack) {
    setOpenTrackId(track.id);
  }

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>{t("app.title")}</h1>
          <p>{t("app.tagline")}</p>
        </div>
        <div className="lang-switch" role="group" aria-label={t("app.lang.aria")}>
          <button type="button" aria-pressed={lang === "de"} onClick={() => setLang("de")}>
            {t("app.lang.de")}
          </button>
          <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")}>
            {t("app.lang.en")}
          </button>
        </div>
      </header>

      {stickReady ? (
        <section className="stick-bar">
          <div>
            <p className="stick-kicker">{t("library.stick.connected")}</p>
            <strong>{label ?? t("library.stick.title")}</strong>
            <p>
              {t("library.stick.playlistsLoaded", { count: sets.length })}
              {overall.total
                ? ` · ${t("library.stick.coverage", { known: overall.known, total: overall.total })}`
                : ""}
            </p>
          </div>
          <div className="stick-actions">
            {canPickFolder ? (
              <button type="button" className="btn" disabled={reading} onClick={() => void chooseFolder()}>
                {t("library.stick.change")}
              </button>
            ) : null}
          </div>
        </section>
      ) : (
        <section className="onboard">
          <h2>{t("library.stick.onboardTitle")}</h2>
          <ol>
            <li>{t("library.stick.onboardPlug")}</li>
            <li>{t("library.stick.onboardPick")}</li>
          </ol>
          <p>{t("library.stick.onboardPioneer")}</p>
        </section>
      )}

      {!stickReady && volumes.length > 0 ? (
        <ul className="volume-grid" aria-label={t("library.stick.volumesAria")}>
          {volumes.map((volume) => (
            <li key={volume.name}>
              <button
                type="button"
                className="volume-card"
                disabled={reading}
                onClick={() => void connectVolume(volume.name)}
              >
                <strong>{volume.name}</strong>
                <p>
                  {volume.playlists != null && volume.tracks != null
                    ? t("library.stick.volumeCounts", {
                        playlists: volume.playlists,
                        tracks: volume.tracks,
                      })
                    : t("library.stick.volumeConnect")}
                </p>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {!stickReady ? (
        <div className="stick-actions onboard-actions">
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

      {error ? <p className="banner error">{error}</p> : null}
      {status ? <p className="banner">{status}</p> : null}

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
        <>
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
              onSaved={(filePath) => {
                setSets((current) =>
                  applyCuePresenceToStickSets(current, new Map([[filePath, true]]), openSet.id),
                );
              }}
            />
          ) : null}
        </>
      ) : sets.length ? (
        <>
          <div className="playlist-toolbar">
            <input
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
          </div>
          {visible.length === 0 ? <p>{t("library.stick.filterNone")}</p> : null}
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
              return (
                <li key={set.id} className={coverageClass(set, Boolean(magicJob))}>
                  <button
                    type="button"
                    className="playlist-open"
                    onClick={() => openPlaylist(set)}
                    aria-label={`${t("library.stick.openPlaylist")}: ${set.name}`}
                  >
                    <strong>{set.name}</strong>
                    <p>
                      {set.kind === "history"
                        ? t("library.stick.kindHistory")
                        : t("library.stick.kindPlaylist")}
                      {" · "}
                      {t("library.stick.tracks", { count: set.tracks.length })}
                      {duration ? ` · ${formatDuration(duration)}` : ""}
                      {coverage.total ? ` · ${coverage.known}/${coverage.total}` : ""}
                    </p>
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
        <p>{t("library.stick.readingHint")}</p>
      ) : stickReady ? (
        <p>{t("library.stick.filterNone")}</p>
      ) : null}

      {confirmAll ? (
        <ConfirmAll
          pass={confirmAll.pass}
          count={confirmAll.set.tracks.filter((track) => track.filePath.trim()).length}
          onCancel={() => setConfirmAll(null)}
          onConfirm={() => {
            const next = confirmAll;
            setConfirmAll(null);
            void writePlaylistMagicMode(next.set, next.pass, "all");
          }}
        />
      ) : null}
    </div>
  );
}
