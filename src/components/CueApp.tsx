"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppDialog } from "@/components/AppDialog";
import { BrandMark } from "@/components/BrandMark";
import { CueDeck } from "@/components/CueDeck";
import { CueTip } from "@/components/CueTip";
import { FilterField } from "@/components/FilterField";
import { MagicCuePlaylistMenu } from "@/components/MagicCuePlaylistMenu";
import { PlaylistTracks } from "@/components/PlaylistTracks";
import { WorkQueueList } from "@/components/WorkQueueList";
import { formatDuration } from "@/lib/format";
import { errorText } from "@/lib/i18n/error";
import { useI18n } from "@/lib/i18n/react";
import {
  applyCuePresenceToStickSets,
  hasKnownCues,
  hasNoCues,
  learnPlaylistMagic,
  libraryMagicTrackGroups,
  preserveKnownCues,
  readPlaylistCueCoverage,
  scanPlaylistMagic,
  stickCueCoverage,
  stickPlaylistMagicIo,
  stickTracksForMagic,
  tracksForMagicSelection,
  tracksForPlaylistMagicWrite,
  uniqueStickTracksFromSets,
  unreadStickTracksForCues,
  writePlaylistMagic,
  type CueScan,
  type PlaylistMagicPass,
  type PlaylistMagicTrackRef,
} from "@/lib/playlist-magic-cues";
import { getLearnedMagicRules, subscribeLearnedMagic } from "@/lib/magic-preset-store";
import type { RekordboxStickSet, StickTrack } from "@/lib/rekordbox-stick";
import { ensureStickWriteAccess } from "@/lib/stick-access";
import { cueWriteMessageKey } from "@/lib/cue-write-status";
import {
  bindCueDraftSession,
  clearAllCueDrafts,
  cueDraftCount,
  getCueDraftView,
  subscribeCueDrafts,
  unbindCueDraftSession,
} from "@/lib/cue-draft-store";
import { filterPlaylistTracks, visibleTrackSkip } from "@/lib/playlist-track-skip";
import {
  saveAllCueDrafts,
  subscribeCueSaves,
  type BulkSaveProgress,
  type CueSaveResult,
} from "@/lib/cue-save-queue";
import { stickWriteBlock, withStickMutation } from "@/lib/stick-write-guard";
import {
  readStickHotCues,
  restoreStickHotCues,
} from "@/lib/stick-cues";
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
  isWorkCancelled,
  magicJobForPlaylist,
  reportWorkProgress,
  yieldToUi,
} from "@/lib/work-queue";
import { useLiveWorkQueue } from "@/lib/work-queue-react";

type KindFilter = "all" | "playlist" | "history";
type CoverageFilter = "all" | "missing" | "complete";
type ConfirmKind = "all" | "eject" | "eject-unsaved" | "discard" | "repair" | "bulk";
type MagicConfirmScope = "playlist" | "library" | "selected";
type MagicConfirm = {
  pass: PlaylistMagicPass;
  scope: MagicConfirmScope;
  set?: RekordboxStickSet;
  count: number;
  playlists?: number;
  trackIds?: string[];
};

type LastStickWrite = { filePath: string; pdbId: number };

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
  const waitingJobCount = workQueue.jobs.filter((job) => job.status === "queued").length;
  const [stick, setStick] = useState<PersistableDir | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [sets, setSets] = useState<RekordboxStickSet[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorRetry, setErrorRetry] = useState(false);
  const [failedWrites, setFailedWrites] = useState<CueSaveResult[]>([]);
  const [deckEpoch, setDeckEpoch] = useState(0);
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
  const [trackFilter, setTrackFilter] = useState("");
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [confirmAll, setConfirmAll] = useState<MagicConfirm | null>(null);
  const [confirmKind, setConfirmKind] = useState<ConfirmKind | null>(null);
  const [lastWrites, setLastWrites] = useState<LastStickWrite[]>([]);
  const learnedRules = useSyncExternalStore(subscribeLearnedMagic, getLearnedMagicRules, () => null);
  const learnedReady = Boolean(learnedRules?.length);
  const [stickBusy, setStickBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<BulkSaveProgress | null>(null);
  const hydrateGen = useRef(0);
  const stickRef = useRef<PersistableDir | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const draftView = useSyncExternalStore(subscribeCueDrafts, getCueDraftView, getCueDraftView);
  const unsavedPaths = useMemo(
    () => new Set(draftView.drafts.map((draft) => draft.filePath)),
    [draftView],
  );

  const stickReady = Boolean(stick);
  const volumeName = stick ? desktopVolumeName(stick) : null;
  const displayName = stickDisplayName(label, stick, t("library.stick.title"));

  const refreshVolumes = useCallback(async () => {
    try {
      const response = await fetch("/api/desktop/volumes");
      if (response.ok) {
        const payload = (await response.json()) as { volumes?: PioneerVolumeInfo[] };
        if (Array.isArray(payload.volumes)) setVolumes(payload.volumes);
      } else {
        setFailedWrites([]);
        setErrorRetry(true);
        setError(t("library.stick.volumesFailed"));
      }
    } catch {
      /* browser without the desktop volume API */
    } finally {
      setVolumesLoading(false);
    }
  }, [t]);

  const loadStick = useCallback(
    async (handle: PersistableDir) => {
      setReading(true);
      setError(null);
      setErrorRetry(false);
      setFailedWrites([]);
      setStatus(t("library.stick.reading"));
      setOpenSetId(null);
      setOpenTrackId(null);
      setCheckedIds([]);
      try {
        if (!(await stickPermission(handle, "read", true))) {
          throw new Error(t("exports.stick.denied"));
        }
        const read = await readStickFromHandle(handle);
        stickRef.current = handle;
        setStick(handle);
        setLabel(read.label);
        bindCueDraftSession(desktopVolumeName(handle) || read.label || handle.name || "stick");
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
          setFailedWrites([]);
          setErrorRetry(true);
          setError(`${t("library.stick.notMounted.text")} ${t("library.stick.notMounted.hint")}`);
        } else {
          setFailedWrites([]);
          setErrorRetry(true);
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

  function clearError() {
    setError(null);
    setErrorRetry(false);
    setFailedWrites([]);
  }

  function discardCueSession() {
    clearAllCueDrafts();
    setDeckEpoch((current) => current + 1);
    clearError();
    setConfirmKind(null);
    setStatus(t("deck.discardDone"));
  }

  async function chooseFolder() {
    clearError();
    try {
      const handle = await pickAndRememberStick("readwrite");
      if (!handle) return;
      await loadStick(handle);
    } catch (caught) {
      if (isPickerBlocked(caught)) {
        setFailedWrites([]);
        setErrorRetry(false);
        setError(t("library.stick.blocked.text"));
        return;
      }
      setFailedWrites([]);
      setErrorRetry(true);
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
    setCheckedIds([]);
    setTrackFilter("");
    setCueScan(null);
    setCuesReady(true);
    setReading(false);
    clearAllCueDrafts();
    unbindCueDraftSession();
  }

  async function ejectConnectedStick() {
    if (!volumeName) return;
    if (cueDraftCount()) {
      setConfirmKind("eject-unsaved");
      return;
    }
    setStickBusy(true);
    clearError();
    setStatus(t("library.stick.ejecting"));
    try {
      await prepareStickEject();
      await requestStickEject(volumeName);
      clearSavedVolumeName();
      resetLibrary();
      setStatus(t("library.stick.ejected", { name: volumeName }));
      await refreshVolumes();
    } catch (caught) {
      setFailedWrites([]);
      setErrorRetry(false);
      setError(errorText(caught, t, "library.stick.ejectFailed"));
      setStatus(null);
    } finally {
      setStickBusy(false);
    }
  }

  async function repairConnectedStick() {
    if (!volumeName) return;
    setStickBusy(true);
    clearError();
    setStatus(t("library.stick.repairing"));
    try {
      await requestStickRepair(volumeName);
      setStatus(t("library.stick.repaired", { name: volumeName }));
      const handle = stickRef.current;
      if (handle) await loadStick(handle);
    } catch (caught) {
      setFailedWrites([]);
      setErrorRetry(false);
      setError(errorText(caught, t, "library.stick.repairFailed"));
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
    const blocked = await stickWriteBlock(writable);
    if (blocked) {
      setStatus(t(cueWriteMessageKey(blocked)));
      return null;
    }
    return writable;
  }

  async function writeCachedCueSession() {
    const total = cueDraftCount();
    if (!total) return;
    const root = await playlistRoot(true);
    if (!root) return;
    setBulkProgress({ done: 0, total });
    clearError();
    try {
      const outcome = await saveAllCueDrafts(root, (progress) => setBulkProgress(progress));
      const presence = new Map<string, boolean>();
      for (const item of outcome.written) presence.set(item.filePath, item.hasCues);
      if (presence.size) {
        setSets((current) => applyCuePresenceToStickSets(current, presence));
      }
      if (outcome.written.length) {
        setLastWrites(outcome.written.map((item) => ({ filePath: item.filePath, pdbId: item.pdbId })));
      }
      if (outcome.failed.length) {
        setErrorRetry(false);
        setFailedWrites(outcome.failed);
        setError(t("deck.bulkSaveFailed", { failed: String(outcome.failed.length) }));
      }
      if (outcome.written.length) {
        setStatus(t("deck.bulkSaveDone", { written: String(outcome.written.length) }));
      } else if (!outcome.failed.length) {
        setStatus(t("deck.saveFailed"));
      }
    } catch (caught) {
      setFailedWrites([]);
      setErrorRetry(false);
      setError(errorText(caught, t, "deck.saveFailed"));
    } finally {
      setBulkProgress(null);
    }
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
          reportWorkProgress(done, total);
        });
        setSets((current) => applyCuePresenceToStickSets(current, presence, set.id));
        if (isRunningWorkCancelled()) return;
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
    )
      .catch((error: unknown) => {
        if (!isWorkCancelled(error)) throw error;
        setStatus(t("library.stick.jobCancelled"));
      })
      .finally(() => setCueScan(null));
  }

  function magicStatus(
    result: { written: { length: number }; failed: number },
    pass: PlaylistMagicPass,
    skippedExisting = 0,
    skipped: { reason: string }[] = [],
  ) {
    const passLabel =
      pass === "out"
        ? t("library.stick.magicOut")
        : pass === "phase"
          ? t("library.stick.magicPhase")
          : pass === "learn"
            ? t("library.stick.magicLearn")
            : t("library.stick.magicMix");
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
    const grid = skipped.filter((item) => item.reason === "no-grid").length;
    const phrases = skipped.filter((item) => item.reason === "no-phrases").length;
    const other = skipped.length - grid - phrases;
    const skipNote =
      skipped.length > 0
        ? ` ${t("library.stick.magicSkipped", {
            grid: String(grid),
            phrases: String(phrases),
            other: String(other),
          })}`
        : "";
    setStatus(
      result.failed
        ? `${done} ${t("library.stick.magicFailed", { failed: String(result.failed) })}${skipNote}`
        : `${done}${skipNote}`,
    );
  }

  function magicWriteLabel(pass: PlaylistMagicPass, mode: "missing" | "all", selected = false) {
    if (selected) {
      if (mode === "missing") {
        return pass === "phase"
          ? t("library.stick.magicSelectedMissingPhase")
          : pass === "out"
            ? t("library.stick.magicSelectedMissingOut")
            : pass === "learn"
              ? t("library.stick.magicSelectedMissingLearn")
              : t("library.stick.magicSelectedMissingMix");
      }
      return pass === "phase"
        ? t("library.stick.magicSelectedAllPhase")
        : pass === "out"
          ? t("library.stick.magicSelectedAllOut")
          : pass === "learn"
            ? t("library.stick.magicSelectedAllLearn")
            : t("library.stick.magicSelectedAllMix");
    }
    if (mode === "missing") {
      return pass === "phase"
        ? t("library.stick.magicMissingPhase")
        : pass === "out"
          ? t("library.stick.magicMissingOut")
          : pass === "learn"
            ? t("library.stick.magicMissingLearn")
            : t("library.stick.magicMissingMix");
    }
    return pass === "phase"
      ? t("library.stick.magicAllPhase")
      : pass === "out"
        ? t("library.stick.magicAllOut")
        : pass === "learn"
          ? t("library.stick.magicAllLearn")
          : t("library.stick.magicAllMix");
  }

  async function writePlaylistMagicMode(
    set: RekordboxStickSet,
    pass: PlaylistMagicPass,
    mode: "missing" | "all",
    options?: { trackIds?: readonly string[] },
  ) {
    const selected = Boolean(options?.trackIds);
    const source = options?.trackIds
      ? tracksForMagicSelection(set.tracks, options.trackIds, "all")
      : set.tracks;
    const withPath = source.filter((track) => track.filePath.trim());
    const targets =
      mode === "missing" ? withPath.filter((track) => !hasKnownCues(track)) : withPath;
    const inputs = stickTracksForMagic(targets);
    if (!withPath.length) {
      setStatus(selected ? t("library.stick.magicNoneSelected") : t("library.stick.magicNoFile"));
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
        await withStickMutation(root, async () => {
          const scan = await scanPlaylistMagic(inputs, io, reportWorkProgress);
          const ready = tracksForPlaylistMagicWrite(scan, mode === "missing" ? "skip" : "replace");
          if (!ready.length) {
            if (!isRunningWorkCancelled()) {
              setStatus(
                mode === "missing" ? t("library.stick.magicNoneMissing") : t("library.stick.magicNone"),
              );
            }
            return;
          }
          const result = await writePlaylistMagic(ready, pass, (key) => t(key), io, reportWorkProgress);
          setLastWrites(result.written.map((item) => ({ filePath: item.filePath, pdbId: item.pdbId })));
          const presence = new Map<string, boolean>();
          for (const item of result.written) {
            try {
              const cues = await readStickHotCues(root, item.pdbId, item.filePath);
              presence.set(item.filePath, Boolean(cues?.length));
            } catch {
              presence.set(item.filePath, false);
            }
          }
          if (presence.size) {
            setSets((current) => applyCuePresenceToStickSets(current, presence));
          }
          if (isRunningWorkCancelled()) return;
          magicStatus(result, pass, mode === "missing" ? scan.existingCount : 0, scan.skipped);
        });
      },
      {
        operation: "magic-cues",
        key: selected
          ? `magic:selected:${mode}:${pass}:${set.id}`
          : `magic:${mode}:${pass}:${set.id}`,
        label: magicWriteLabel(pass, mode, selected),
        target: set.name,
      },
    ).catch((error: unknown) => {
      if (!isWorkCancelled(error)) throw error;
      setStatus(t("library.stick.jobCancelled"));
    });
  }

  async function writeLibraryMagicMode(pass: PlaylistMagicPass, mode: "missing" | "all") {
    const unique = uniqueStickTracksFromSets(visible);
    const groups = libraryMagicTrackGroups(visible, mode);
    if (!unique.length) {
      setStatus(t("library.stick.magicNoFileLibrary"));
      return;
    }
    if (!groups.length) {
      setStatus(
        mode === "missing" ? t("library.stick.magicNoneMissingLibrary") : t("library.stick.magicNone"),
      );
      return;
    }
    const root = await playlistRoot(true);
    if (!root) return;
    const io = stickPlaylistMagicIo(root, {
      yieldEach: yieldToUi,
      isCancelled: isRunningWorkCancelled,
    });
    let written = 0;
    let failed = 0;
    let skipped = 0;
    const writes: LastStickWrite[] = [];
    for (const group of groups) {
      try {
        await enqueueWork(
          async () => {
            await withStickMutation(root, async () => {
              const scan = await scanPlaylistMagic(group.tracks, io, reportWorkProgress);
              const ready = tracksForPlaylistMagicWrite(scan, mode === "missing" ? "skip" : "replace");
              if (!ready.length) {
                skipped += mode === "missing" ? scan.existingCount : 0;
                return;
              }
              const result = await writePlaylistMagic(ready, pass, (key) => t(key), io, reportWorkProgress);
              written += result.written.length;
              failed += result.failed;
              writes.push(...result.written.map((item) => ({ filePath: item.filePath, pdbId: item.pdbId })));
              if (mode === "missing") skipped += scan.existingCount;
              const presence = new Map<string, boolean>();
              for (const item of result.written) {
                try {
                  const cues = await readStickHotCues(root, item.pdbId, item.filePath);
                  presence.set(item.filePath, Boolean(cues?.length));
                } catch {
                  presence.set(item.filePath, false);
                }
              }
              if (presence.size) {
                setSets((current) => applyCuePresenceToStickSets(current, presence));
              }
            });
          },
          {
            operation: "magic-cues",
            key: `magic:${mode}:${pass}:${group.set.id}`,
            label: magicWriteLabel(pass, mode),
            target: group.set.name,
          },
        );
      } catch (error) {
        if (!isWorkCancelled(error)) throw error;
        if (writes.length) setLastWrites(writes);
        setStatus(t("library.stick.jobCancelled"));
        return;
      }
    }
    if (writes.length) setLastWrites(writes);
    magicStatus({ written: { length: written }, failed }, pass, skipped);
  }

  function magicConfirmTitle(confirm: MagicConfirm) {
    if (confirm.scope === "library") return t("library.stick.confirmLibraryTitle");
    if (confirm.scope === "selected") return t("library.stick.confirmSelectedTitle");
    return confirm.pass === "phase"
      ? t("library.stick.confirmAllTitlePhase")
      : t("library.stick.confirmAllTitle");
  }

  function magicConfirmBody(confirm: MagicConfirm) {
    const count = confirm.count;
    const playlists = confirm.playlists ?? 0;
    if (confirm.scope === "library") {
      return confirm.pass === "phase"
        ? t("library.stick.confirmLibraryPhase", { count, playlists })
        : confirm.pass === "out"
          ? t("library.stick.confirmLibraryOut", { count, playlists })
          : confirm.pass === "learn"
            ? t("library.stick.confirmLibraryLearn", { count, playlists })
            : t("library.stick.confirmLibraryMix", { count, playlists });
    }
    if (confirm.scope === "selected") {
      return confirm.pass === "phase"
        ? t("library.stick.confirmSelectedPhase", { count })
        : confirm.pass === "out"
          ? t("library.stick.confirmSelectedOut", { count })
          : confirm.pass === "learn"
            ? t("library.stick.confirmSelectedLearn", { count })
            : t("library.stick.confirmSelectedMix", { count });
    }
    return confirm.pass === "phase"
      ? t("library.stick.confirmAllPhase", { count })
      : confirm.pass === "out"
        ? t("library.stick.confirmAllOut", { count })
        : confirm.pass === "learn"
          ? t("library.stick.confirmAllLearn", { count })
          : t("library.stick.confirmAllMix", { count });
  }

  function runMagicConfirm(confirm: MagicConfirm) {
    if (confirm.scope === "library") {
      void writeLibraryMagicMode(confirm.pass, "all");
      return;
    }
    if (!confirm.set) return;
    if (confirm.scope === "selected") {
      void writePlaylistMagicMode(confirm.set, confirm.pass, "all", {
        trackIds: confirm.trackIds ?? [],
      });
      return;
    }
    void writePlaylistMagicMode(confirm.set, confirm.pass, "all");
  }

  async function learnMagicFromTracks(
    tracks: readonly PlaylistMagicTrackRef[],
    key: string,
    target?: string,
  ) {
    const inputs = stickTracksForMagic(tracks);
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
        const result = await learnPlaylistMagic(inputs, io, reportWorkProgress);
        if (isRunningWorkCancelled()) return;
        setStatus(
          result.saved
            ? t("library.stick.magicLearnDone", { tracks: result.samples, pads: result.pads })
            : t("library.stick.magicLearnNone"),
        );
      },
      {
        operation: "magic-cues",
        key,
        label: t("library.stick.magicLearnFromCues"),
        target,
      },
    ).catch((error: unknown) => {
      if (!isWorkCancelled(error)) throw error;
      setStatus(t("library.stick.jobCancelled"));
    });
  }

  async function undoLastMagicWrites() {
    const writes = lastWrites;
    if (!writes.length) return;
    const root = await playlistRoot(true);
    if (!root) return;
    await enqueueWork(
      async () => {
        await withStickMutation(root, async () => {
          const presence = new Map<string, boolean>();
          let restored = 0;
          reportWorkProgress(0, writes.length);
          for (let index = 0; index < writes.length; index += 1) {
            if (isRunningWorkCancelled()) break;
            const item = writes[index];
            if (!item) break;
            const status = await restoreStickHotCues(root, item.pdbId, item.filePath);
            if (status === "restored") {
              restored += 1;
              const cues = await readStickHotCues(root, item.pdbId, item.filePath);
              presence.set(item.filePath, Boolean(cues?.length));
            }
            reportWorkProgress(index + 1, writes.length);
            await yieldToUi();
          }
          if (presence.size) {
            setSets((current) => applyCuePresenceToStickSets(current, presence));
          }
          if (isRunningWorkCancelled()) {
            if (restored) setLastWrites(writes);
            return;
          }
          setLastWrites([]);
          setStatus(t("library.stick.magicUndone", { count: restored }));
        });
      },
      {
        operation: "magic-cues",
        key: "magic:undo",
        label: t("library.stick.magicUndo"),
      },
    ).catch((error: unknown) => {
      if (!isWorkCancelled(error)) throw error;
      setStatus(t("library.stick.jobCancelled"));
    });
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

  const { visible, libraryMagic } = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const next = sets.filter((set) => {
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
    const tracks = uniqueStickTracksFromSets(next);
    return {
      visible: next,
      libraryMagic: {
        playlists: next.length,
        fileCount: tracks.length,
        missingCount: tracks.filter((track) => hasNoCues(track)).length,
      },
    };
  }, [coverageFilter, filter, kind, sets]);

  const openSet = useMemo(
    () => (openSetId ? (sets.find((set) => set.id === openSetId) ?? null) : null),
    [openSetId, sets],
  );
  const openTrack = useMemo(
    () => (openSet && openTrackId ? (openSet.tracks.find((track) => track.id === openTrackId) ?? null) : null),
    [openSet, openTrackId],
  );
  const visibleOpenTracks = useMemo(
    () => (openSet ? filterPlaylistTracks(openSet.tracks, trackFilter) : []),
    [openSet, trackFilter],
  );
  const openTrackSkip = visibleTrackSkip(visibleOpenTracks, openTrack?.id ?? null);
  const selectedFileCount = openSet
    ? tracksForMagicSelection(openSet.tracks, checkedIds, "all").length
    : 0;
  const selectedMissingCount = openSet
    ? tracksForMagicSelection(openSet.tracks, checkedIds, "missing").length
    : 0;
  const openMagicJob = openSet ? magicJobForPlaylist(workQueue.jobs, openSet.id) : undefined;
  const openCueScan = openSet && cueScan && cueScan.setId === openSet.id ? cueScan : null;
  const openFileCount = openSet
    ? openSet.tracks.filter((track) => track.filePath.trim()).length
    : 0;
  const openMissingCount = openSet
    ? openSet.tracks.filter((track) => track.filePath.trim() && hasNoCues(track)).length
    : 0;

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

  function closePlaylist() {
    setOpenSetId(null);
    setOpenTrackId(null);
    setCheckedIds([]);
    setTrackFilter("");
  }

  function openPlaylist(set: RekordboxStickSet) {
    setCheckedIds([]);
    setTrackFilter("");
    setOpenSetId(set.id);
    setOpenTrackId(firstPlayable(set)?.id ?? null);
  }

  function selectTrack(track: StickTrack) {
    setOpenTrackId(track.id);
  }

  function stepTrack(delta: number) {
    if (!openTrack) return;
    const next = delta < 0 ? openTrackSkip.prev : openTrackSkip.next;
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
        if (filter && filterRef.current === document.activeElement) {
          setFilter("");
          return;
        }
        if (document.querySelector(".menu-panel")) return;
        if (lastWrites.length) {
          setLastWrites([]);
          return;
        }
        if (checkedIds.length) {
          setCheckedIds([]);
          return;
        }
        if (openSet) closePlaylist();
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

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!cueDraftCount()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  useEffect(() => {
    return subscribeCueSaves((result) => {
      if (result.status !== "written") return;
      setSets((current) => applyCuePresenceToStickSets(current, new Map([[result.filePath, result.hasCues]])));
    });
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <BrandMark size={32} title={t("app.logoAlt")} />
          <div className="brand-copy">
            <h1>{t("app.title")}</h1>
            <p>{t("app.tagline")}</p>
          </div>
        </div>
        {stickReady ? (
          <div className="stick-chip">
            <span className="stick-dot" aria-hidden="true" />
            <div>
              <strong>{displayName}</strong>
              <p>{t("library.stick.playlistsLoaded", { count: sets.length })}</p>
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
                    onClick={() => {
                      if (cueDraftCount()) {
                        setConfirmKind("eject-unsaved");
                        return;
                      }
                      setConfirmKind("eject");
                    }}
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
        ) : (
          <p className="topbar-status">{t("library.stick.heroKicker")}</p>
        )}
        <div className="topbar-end">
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
              <p className="volume-kicker">{t("library.stick.heroKicker")}</p>
              <h2>{t("library.stick.onboardTitle")}</h2>
              <p>{t("library.stick.onboardPioneer")}</p>
            </div>
            <ol className="hero-steps">
              <li>
                <span>01</span>
                <strong>{t("library.stick.stepPlug")}</strong>
                <p>{t("library.stick.onboardPlug")}</p>
              </li>
              <li>
                <span>02</span>
                <strong>{t("library.stick.stepPick")}</strong>
                <p>{t("library.stick.onboardPick")}</p>
              </li>
              <li>
                <span>03</span>
                <strong>{t("library.stick.stepCue")}</strong>
                <p>{t("app.tagline")}</p>
              </li>
            </ol>
            {volumesLoading ? <p className="empty-copy">{t("library.stick.volumesLoading")}</p> : null}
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
                        {volume.freeBytes ? (
                          <>
                            {" · "}
                            <span className="volume-card-free">
                              {t("library.stick.freeSpace", { size: formatMacBytes(volume.freeBytes, locale) })}
                            </span>
                          </>
                        ) : null}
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
            <div className="progress-track">
              <div
                className={["progress-bar", cueScan ? "" : "is-indeterminate"].filter(Boolean).join(" ")}
                style={cueScan ? { width: `${progressPct}%` } : undefined}
              />
            </div>
            <p>
              {cueScan
                ? t("library.stick.cuesScan", { done: cueScan.done, total: cueScan.total })
                : t("library.stick.reading")}
            </p>
          </div>
        ) : null}

        {workQueue.magicPlaylistJobs.length ? (
          <WorkQueueList jobs={workQueue.magicPlaylistJobs} waitingCount={waitingJobCount} />
        ) : null}

        {draftView.count > 0 || bulkProgress ? (
          <div className="cue-session-bar">
            <p>
              {bulkProgress
                ? t("deck.bulkSaving", { done: bulkProgress.done, total: bulkProgress.total })
                : t("deck.unsavedCount", { count: draftView.count })}
            </p>
            <div className="cue-session-actions">
              <CueTip text={t("deck.discardSessionTip")}>
                <button
                  type="button"
                  className="btn"
                  disabled={Boolean(bulkProgress) || draftView.count === 0}
                  onClick={() => setConfirmKind("discard")}
                >
                  {t("deck.discardSession")}
                </button>
              </CueTip>
              <CueTip text={t("deck.bulkSaveTip")}>
                <button
                  type="button"
                  className="btn primary"
                  disabled={Boolean(bulkProgress) || draftView.count === 0}
                  onClick={() => setConfirmKind("bulk")}
                >
                  {t("deck.bulkSave")}
                </button>
              </CueTip>
            </div>
          </div>
        ) : null}

        {openSet && stick ? (
          <div className="workspace">
            <PlaylistTracks
              set={openSet}
              selectedId={openTrackId}
              checkedIds={checkedIds}
              unsavedPaths={unsavedPaths}
              filter={trackFilter}
              onFilterChange={setTrackFilter}
              onSelect={selectTrack}
              onCheckedIdsChange={setCheckedIds}
              onBack={closePlaylist}
              batch={
                <MagicCuePlaylistMenu
                  layout="groups"
                  ariaLabel={`${t("library.stick.magicAria", { name: openSet.name })}. ${t("library.stick.magicCoverageAria", { known: stickCueCoverage(openSet.tracks).known, total: stickCueCoverage(openSet.tracks).total })}`}
                  moreAria={t("library.stick.moreAria", { name: openSet.name })}
                  busy={Boolean(openMagicJob)}
                  busyHint={
                    openMagicJob
                      ? openMagicJob.status === "running"
                        ? t("library.stick.magicBusyNamed", { name: openSet.name })
                        : t("library.stick.magicQueueWaiting", { position: openMagicJob.position })
                      : undefined
                  }
                  stickReady={stickReady}
                  cuesReady={cuesReady && !openCueScan}
                  cuesProgress={openCueScan ?? (cuesReady ? null : cueScan)}
                  fileCount={openFileCount}
                  missingCount={openMissingCount}
                  selectedCount={selectedFileCount}
                  selectedMissingCount={selectedMissingCount}
                  learnedReady={learnedReady}
                  knownCount={stickCueCoverage(openSet.tracks).known}
                  onChooseStick={() => void chooseFolder()}
                  onRead={() => void readPlaylistCues(openSet)}
                  onLearnFromCues={() => void learnMagicFromTracks(openSet.tracks, `magic:learn:${openSet.id}`, openSet.name)}
                  onMissingPhase={() => void writePlaylistMagicMode(openSet, "phase", "missing")}
                  onMissingMix={() => void writePlaylistMagicMode(openSet, "mix", "missing")}
                  onMissingOut={() => void writePlaylistMagicMode(openSet, "out", "missing")}
                  onMissingLearn={() => void writePlaylistMagicMode(openSet, "learn", "missing")}
                  onAllPhase={() =>
                    setConfirmAll({
                      set: openSet,
                      pass: "phase",
                      scope: "playlist",
                      count: openFileCount,
                    })
                  }
                  onAllMix={() =>
                    setConfirmAll({
                      set: openSet,
                      pass: "mix",
                      scope: "playlist",
                      count: openFileCount,
                    })
                  }
                  onAllOut={() =>
                    setConfirmAll({
                      set: openSet,
                      pass: "out",
                      scope: "playlist",
                      count: openFileCount,
                    })
                  }
                  onAllLearn={() =>
                    setConfirmAll({
                      set: openSet,
                      pass: "learn",
                      scope: "playlist",
                      count: openFileCount,
                    })
                  }
                  onSelectedMissingPhase={() =>
                    void writePlaylistMagicMode(openSet, "phase", "missing", { trackIds: checkedIds })
                  }
                  onSelectedMissingMix={() =>
                    void writePlaylistMagicMode(openSet, "mix", "missing", { trackIds: checkedIds })
                  }
                  onSelectedMissingOut={() =>
                    void writePlaylistMagicMode(openSet, "out", "missing", { trackIds: checkedIds })
                  }
                  onSelectedMissingLearn={() =>
                    void writePlaylistMagicMode(openSet, "learn", "missing", { trackIds: checkedIds })
                  }
                  onSelectedAllPhase={() =>
                    setConfirmAll({
                      set: openSet,
                      pass: "phase",
                      scope: "selected",
                      count: selectedFileCount,
                      trackIds: checkedIds,
                    })
                  }
                  onSelectedAllMix={() =>
                    setConfirmAll({
                      set: openSet,
                      pass: "mix",
                      scope: "selected",
                      count: selectedFileCount,
                      trackIds: checkedIds,
                    })
                  }
                  onSelectedAllOut={() =>
                    setConfirmAll({
                      set: openSet,
                      pass: "out",
                      scope: "selected",
                      count: selectedFileCount,
                      trackIds: checkedIds,
                    })
                  }
                  onSelectedAllLearn={() =>
                    setConfirmAll({
                      set: openSet,
                      pass: "learn",
                      scope: "selected",
                      count: selectedFileCount,
                      trackIds: checkedIds,
                    })
                  }
                />
              }
            />
            {openTrack ? (
              <CueDeck
                key={`${openTrack.id}:${deckEpoch}`}
                track={openTrack}
                root={stick}
                onPrev={() => stepTrack(-1)}
                onNext={() => stepTrack(1)}
                canPrev={openTrackSkip.canPrev}
                canNext={openTrackSkip.canNext}
                onSaved={(filePath, hasCues = true) => {
                  setSets((current) =>
                    applyCuePresenceToStickSets(current, new Map([[filePath, hasCues]]), openSet.id),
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
              <article className="stat-card stat-card-cues">
                <p>{t("library.stick.magic")}</p>
                <strong>{overall.total ? `${overall.known}/${overall.total}` : "—"}</strong>
                {overall.total ? (
                  <div className="coverage-bar" aria-hidden="true">
                    <span style={{ width: `${Math.max(coveragePct, overall.known ? 2 : 0)}%` }} />
                  </div>
                ) : null}
                {overall.total ? <p>{coverageLabel}</p> : null}
              </article>
            </div>
            <div className="playlist-toolbar">
              <FilterField
                inputRef={filterRef}
                value={filter}
                onChange={setFilter}
                placeholder={t("library.stick.filterPlaceholder")}
                ariaLabel={t("library.stick.filterAria")}
                clearLabel={t("library.stick.filterClear")}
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
            {visible.length ? (
              <div className="library-magic">
                <div className="library-magic-copy">
                  <strong>{t("library.stick.magicLibrary")}</strong>
                  <p>
                    {t("library.stick.magicLibraryHint", {
                      playlists: libraryMagic.playlists,
                      tracks: libraryMagic.fileCount,
                      missing: libraryMagic.missingCount,
                    })}
                  </p>
                </div>
                <MagicCuePlaylistMenu
                  layout="groups"
                  ariaLabel={t("library.stick.magicLibraryAria")}
                  moreAria={t("library.stick.magicLibraryMoreAria")}
                  busy={workQueue.magicPlaylistJobs.length > 0}
                  busyHint={t("library.stick.magicLibraryBusy")}
                  stickReady={stickReady}
                  cuesReady={cuesReady}
                  cuesProgress={cuesReady ? null : cueScan}
                  fileCount={libraryMagic.fileCount}
                  missingCount={libraryMagic.missingCount}
                  learnedReady={learnedReady}
                  knownCount={libraryMagic.fileCount - libraryMagic.missingCount}
                  onChooseStick={() => void chooseFolder()}
                  onLearnFromCues={() =>
                    void learnMagicFromTracks(uniqueStickTracksFromSets(visible), "magic:learn:library")
                  }
                  onMissingPhase={() => void writeLibraryMagicMode("phase", "missing")}
                  onMissingMix={() => void writeLibraryMagicMode("mix", "missing")}
                  onMissingOut={() => void writeLibraryMagicMode("out", "missing")}
                  onMissingLearn={() => void writeLibraryMagicMode("learn", "missing")}
                  onAllPhase={() =>
                    setConfirmAll({
                      pass: "phase",
                      scope: "library",
                      count: libraryMagic.fileCount,
                      playlists: libraryMagic.playlists,
                    })
                  }
                  onAllMix={() =>
                    setConfirmAll({
                      pass: "mix",
                      scope: "library",
                      count: libraryMagic.fileCount,
                      playlists: libraryMagic.playlists,
                    })
                  }
                  onAllOut={() =>
                    setConfirmAll({
                      pass: "out",
                      scope: "library",
                      count: libraryMagic.fileCount,
                      playlists: libraryMagic.playlists,
                    })
                  }
                  onAllLearn={() =>
                    setConfirmAll({
                      pass: "learn",
                      scope: "library",
                      count: libraryMagic.fileCount,
                      playlists: libraryMagic.playlists,
                    })
                  }
                />
              </div>
            ) : null}
            {visible.length === 0 ? <p className="empty-copy">{t("library.stick.filterNone")}</p> : null}
            {visible.length ? (
              <ul className="playlist-list">
              {visible.map((set) => {
                const fileCount = set.tracks.filter((track) => track.filePath.trim()).length;
                const coverage = stickCueCoverage(set.tracks);
                const missingCount = set.tracks.filter(
                  (track) => track.filePath.trim() && hasNoCues(track),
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
                      learnedReady={learnedReady}
                      knownCount={coverage.known}
                      onChooseStick={() => void chooseFolder()}
                      onRead={() => void readPlaylistCues(set)}
                      onLearnFromCues={() => void learnMagicFromTracks(set.tracks, `magic:learn:${set.id}`, set.name)}
                      onMissingPhase={() => void writePlaylistMagicMode(set, "phase", "missing")}
                      onMissingMix={() => void writePlaylistMagicMode(set, "mix", "missing")}
                      onMissingOut={() => void writePlaylistMagicMode(set, "out", "missing")}
                      onMissingLearn={() => void writePlaylistMagicMode(set, "learn", "missing")}
                      onAllPhase={() =>
                        setConfirmAll({ set, pass: "phase", scope: "playlist", count: fileCount })
                      }
                      onAllMix={() =>
                        setConfirmAll({ set, pass: "mix", scope: "playlist", count: fileCount })
                      }
                      onAllOut={() =>
                        setConfirmAll({ set, pass: "out", scope: "playlist", count: fileCount })
                      }
                      onAllLearn={() =>
                        setConfirmAll({ set, pass: "learn", scope: "playlist", count: fileCount })
                      }
                    />
                  </li>
                );
              })}
            </ul>
            ) : null}
          </>
        ) : reading ? (
          <p className="empty-copy">{t("library.stick.readingHint")}</p>
        ) : stickReady && sets.length === 0 ? (
          <p className="empty-copy">{t("library.stick.libraryEmpty")}</p>
        ) : stickReady ? (
          <p className="empty-copy">{t("library.stick.filterNone")}</p>
        ) : null}
      </main>

      {error || status || lastWrites.length ? (
        <div className="toast-stack">
          {error ? (
            <div className="toast error" role="alert">
              <div className="toast-copy">
                <p>{error}</p>
                {failedWrites.length ? (
                  <ul className="toast-list">
                    {failedWrites.map((item) => (
                      <li key={item.filePath}>
                        <strong>{item.title}</strong>
                        <span>{t(cueWriteMessageKey(item.status))}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              {errorRetry ? (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => {
                    clearError();
                    void refreshVolumes();
                    const handle = stickRef.current;
                    if (handle) void loadStick(handle);
                  }}
                >
                  {t("library.stick.retry")}
                </button>
              ) : null}
              <button type="button" className="icon-btn" aria-label={t("app.dismiss")} onClick={() => clearError()}>
                ×
              </button>
            </div>
          ) : null}
          {status ? (
            <div className="toast" role="status">
              <div className="toast-copy">
                <p>{status}</p>
              </div>
              <button type="button" className="icon-btn" aria-label={t("app.dismiss")} onClick={() => setStatus(null)}>
                ×
              </button>
            </div>
          ) : null}
          {lastWrites.length ? (
            <div className="toast undo" role="status">
              <p>{t("library.stick.magicUndoHint")}</p>
              <button type="button" className="btn" onClick={() => void undoLastMagicWrites()}>
                {t("library.stick.magicUndoAction")}
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={t("app.dismiss")}
                onClick={() => setLastWrites([])}
              >
                ×
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {confirmAll ? (
        <AppDialog
          title={magicConfirmTitle(confirmAll)}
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
                  runMagicConfirm(next);
                }}
              >
                {t("library.stick.confirmAll")}
              </button>
            </>
          }
        >
          <p>{magicConfirmBody(confirmAll)}</p>
        </AppDialog>
      ) : null}

      {confirmKind === "bulk" ? (
        <AppDialog
          title={t("deck.bulkSaveConfirmTitle")}
          onClose={() => {
            if (!bulkProgress) setConfirmKind(null);
          }}
          actions={
            <>
              <button
                type="button"
                className="btn"
                disabled={Boolean(bulkProgress)}
                onClick={() => setConfirmKind(null)}
              >
                {t("library.stick.cancel")}
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={Boolean(bulkProgress) || draftView.count === 0}
                onClick={() => {
                  setConfirmKind(null);
                  void writeCachedCueSession();
                }}
              >
                {t("deck.bulkSaveConfirm", { count: draftView.count })}
              </button>
            </>
          }
        >
          <p>{t("deck.bulkSaveConfirmBody", { count: draftView.count })}</p>
        </AppDialog>
      ) : null}

      {confirmKind === "discard" ? (
        <AppDialog
          title={t("deck.discardConfirmTitle")}
          onClose={() => setConfirmKind(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setConfirmKind(null)}>
                {t("library.stick.cancel")}
              </button>
              <button type="button" className="btn danger" onClick={() => discardCueSession()}>
                {t("deck.discardConfirm")}
              </button>
            </>
          }
        >
          <p>{t("deck.discardConfirmBody", { count: draftView.count })}</p>
        </AppDialog>
      ) : null}

      {confirmKind === "eject-unsaved" && volumeName ? (
        <AppDialog
          title={t("deck.unsavedEjectTitle")}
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
                  discardCueSession();
                  void ejectConnectedStick();
                }}
              >
                {t("deck.discardAndEject")}
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => setConfirmKind("bulk")}
              >
                {t("deck.bulkSave")}
              </button>
            </>
          }
        >
          <p>{t("deck.unsavedEjectBody", { count: draftView.count, name: volumeName })}</p>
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
