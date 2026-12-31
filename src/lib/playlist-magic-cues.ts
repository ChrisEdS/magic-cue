import type { AnlzBeat, AnlzCue, AnlzPhrase } from "@/lib/anlz-cues";
import type { MessageKey } from "@/lib/i18n/core";
import {
  MAGIC_PRESETS,
  learnMagicRules,
  learnedPreset,
  magicCues,
  magicToTrackCues,
  type MagicPreset,
  type MagicSample,
} from "@/lib/magic-cue";
import { getLearnedMagicRules, setLearnedMagicRules } from "@/lib/magic-preset-store";
import type { RekordboxStickSet } from "@/lib/rekordbox-stick";
import type { DirLike } from "@/lib/rekordbox-stick-write";
import type { TrackCue } from "@/lib/cue-types";
import {
  readStickBeatGridDetail,
  readStickHotCues,
  readStickPhrases,
  saveStickHotCues,
  stickHasTwoEx,
  type CueStickStatus,
} from "@/lib/stick-cues";
import { shouldWriteMagic } from "@/lib/cue-policy";

export type PlaylistMagicPass = "mix" | "out" | "phase" | "learn";
export type PlaylistMagicConflict = "skip" | "replace";
export type PlaylistMagicSkipReason =
  | "no-path"
  | "no-grid"
  | "no-phrases"
  | "unsupported-anlz"
  | "read-error"
  | "truncated"
  | "corrupt";

export type PlaylistMagicTrackInput = {
  pdbId: number;
  filePath: string;
};

export type PlaylistMagicReady = PlaylistMagicTrackInput & {
  beats: readonly AnlzBeat[];
  phrases: readonly AnlzPhrase[];
  hasCues: boolean;
  cues: readonly AnlzCue[];
};

export type PlaylistMagicScan = {
  ready: PlaylistMagicReady[];
  existingCount: number;
  skipped: { filePath: string; reason: PlaylistMagicSkipReason }[];
};

export type PlaylistMagicWrite = {
  filePath: string;
  pdbId: number;
  cues: TrackCue[];
};

export type PlaylistMagicWriteResult = {
  written: PlaylistMagicWrite[];
  failed: number;
};

export type CueScan = {
  done: number;
  total: number;
  setId?: string | null;
};

export function hasKnownCues(track: { hasCues?: boolean }): boolean {
  return track.hasCues === true;
}

export function cueStandKnown(track: { hasCues?: boolean }): boolean {
  return typeof track.hasCues === "boolean";
}

export function hasNoCues(track: { hasCues?: boolean }): boolean {
  return track.hasCues === false;
}

function skipReasonFromRead(error: unknown): PlaylistMagicSkipReason {
  const message = error instanceof Error ? error.message : "";
  if (message === "truncated") return "truncated";
  if (message === "corrupt") return "corrupt";
  if (message === "unsupported") return "unsupported-anlz";
  return "read-error";
}

export function stickCueCoverage(
  tracks: ReadonlyArray<{ hasCues?: boolean }>,
): { known: number; total: number } {
  let known = 0;
  for (const track of tracks) {
    if (hasKnownCues(track)) known += 1;
  }
  return { known, total: tracks.length };
}

export type PlaylistMagicIo = {
  readBeats: (pdbId: number, filePath: string) => Promise<readonly AnlzBeat[] | null>;
  readPhrases: (
    pdbId: number,
    beats: readonly AnlzBeat[],
    filePath: string,
  ) => Promise<readonly AnlzPhrase[] | null>;
  readCues: (pdbId: number, filePath: string) => Promise<readonly AnlzCue[] | null>;
  writeCues: (
    pdbId: number,
    cues: AnlzCue[],
    filePath: string,
    expectedLiveCues?: readonly AnlzCue[],
  ) => Promise<CueStickStatus>;
  hasTwoEx?: (pdbId: number, filePath: string) => Promise<boolean>;
  yieldEach?: () => Promise<void>;
  isCancelled?: () => boolean;
};

export function stickPlaylistMagicIo(
  root: DirLike,
  extras?: Pick<PlaylistMagicIo, "yieldEach" | "isCancelled">,
): PlaylistMagicIo {
  return {
    async readBeats(pdbId, filePath) {
      const read = await readStickBeatGridDetail(root, pdbId, filePath).catch(() => null);
      return read?.beats ?? null;
    },
    readPhrases: (pdbId, beats, filePath) =>
      readStickPhrases(root, pdbId, beats, filePath),
    readCues: (pdbId, filePath) => readStickHotCues(root, pdbId, filePath),
    writeCues: (pdbId, cues, filePath, expectedLiveCues) =>
      saveStickHotCues(root, pdbId, cues, filePath, {
        requireGrid: true,
        requirePhrases: true,
        expectedLiveCues,
      }),
    hasTwoEx: (pdbId, filePath) => stickHasTwoEx(root, pdbId, filePath),
    ...extras,
  };
}

export function playlistMagicPreset(pass: PlaylistMagicPass): MagicPreset {
  if (pass === "learn") return learnedPreset(getLearnedMagicRules() ?? []);
  if (pass === "out") return MAGIC_PRESETS.find((preset) => preset.id === "out") ?? { id: "out", pass: "skip" };
  if (pass === "phase") return MAGIC_PRESETS.find((preset) => preset.id === "phase") ?? { id: "phase" };
  return MAGIC_PRESETS.find((preset) => preset.id === "mix") ?? { id: "mix", pass: "play" };
}

export function stickTracksForMagic(
  tracks: ReadonlyArray<{ id: string; filePath: string }>,
): PlaylistMagicTrackInput[] {
  return tracks.flatMap((track) => {
    const filePath = track.filePath.trim();
    if (!filePath) return [];
    const parsed = Number(track.id);
    return [{ pdbId: Number.isFinite(parsed) && parsed > 0 ? parsed : 0, filePath }];
  });
}

export type PlaylistMagicTrackRef = {
  id: string;
  filePath: string;
  hasCues?: boolean;
};

/** First copy of each path wins; any known A–H on a later copy counts as cued. */
export function uniqueStickTracksByPath(
  tracks: ReadonlyArray<PlaylistMagicTrackRef>,
): PlaylistMagicTrackRef[] {
  const seen = new Map<string, PlaylistMagicTrackRef>();
  for (const track of tracks) {
    const filePath = track.filePath.trim();
    if (!filePath) continue;
    const prev = seen.get(filePath);
    if (!prev) {
      seen.set(filePath, { id: track.id, filePath, hasCues: track.hasCues });
      continue;
    }
    if (hasKnownCues(track)) {
      seen.set(filePath, { ...prev, hasCues: true });
    } else if (prev.hasCues === undefined && typeof track.hasCues === "boolean") {
      seen.set(filePath, { ...prev, hasCues: track.hasCues });
    }
  }
  return [...seen.values()];
}

export function uniqueStickTracksFromSets(
  sets: ReadonlyArray<{ tracks: readonly PlaylistMagicTrackRef[] }>,
): PlaylistMagicTrackRef[] {
  return uniqueStickTracksByPath(sets.flatMap((set) => set.tracks));
}

export type LibraryMagicTrackGroup<TSet> = {
  set: TSet;
  tracks: PlaylistMagicTrackInput[];
};

/**
 * Unique files across playlists, assigned to the first playlist that lists them.
 * Missing mode drops paths that already have A–H on any copy.
 */
export function libraryMagicTrackGroups<
  TSet extends { tracks: readonly PlaylistMagicTrackRef[] },
>(sets: readonly TSet[], mode: "missing" | "all"): LibraryMagicTrackGroup<TSet>[] {
  const unique = uniqueStickTracksFromSets(sets);
  const wanted = new Set(
    (mode === "missing" ? unique.filter((track) => !hasKnownCues(track)) : unique).map(
      (track) => track.filePath,
    ),
  );
  const seen = new Set<string>();
  const groups: LibraryMagicTrackGroup<TSet>[] = [];
  for (const set of sets) {
    const tracks: PlaylistMagicTrackInput[] = [];
    for (const track of set.tracks) {
      const filePath = track.filePath.trim();
      if (!filePath || seen.has(filePath) || !wanted.has(filePath)) continue;
      seen.add(filePath);
      tracks.push(...stickTracksForMagic([{ id: track.id, filePath }]));
    }
    if (tracks.length) groups.push({ set, tracks });
  }
  return groups;
}

export function tracksForMagicSelection(
  tracks: ReadonlyArray<PlaylistMagicTrackRef>,
  selectedIds: ReadonlySet<string> | readonly string[],
  mode: "missing" | "all",
): PlaylistMagicTrackRef[] {
  const ids = selectedIds instanceof Set ? selectedIds : new Set(selectedIds);
  const selected = uniqueStickTracksByPath(tracks.filter((track) => ids.has(track.id)));
  if (mode === "missing") return selected.filter((track) => !hasKnownCues(track));
  return selected;
}

export function unreadStickTracksForCues(
  sets: readonly RekordboxStickSet[],
): PlaylistMagicTrackInput[] {
  const knownPaths = new Set<string>();
  const unread = new Map<string, PlaylistMagicTrackInput>();
  for (const set of sets) {
    for (const track of set.tracks) {
      const filePath = track.filePath.trim();
      if (!filePath) continue;
      if (typeof track.hasCues === "boolean") {
        knownPaths.add(filePath);
        unread.delete(filePath);
        continue;
      }
      if (knownPaths.has(filePath) || unread.has(filePath)) continue;
      const parsed = Number(track.id);
      unread.set(filePath, {
        pdbId: Number.isFinite(parsed) && parsed > 0 ? parsed : 0,
        filePath,
      });
    }
  }
  return [...unread.values()];
}

export type CueReadProgress = (
  done: number,
  total: number,
  presence?: ReadonlyMap<string, boolean>,
) => void;

export type MagicTrackProgress = (done: number, total: number) => void;

const CUE_READ_CONCURRENCY = 6;
const CUE_YIELD_EVERY = 8;

export async function readPlaylistCueCoverage(
  tracks: readonly PlaylistMagicTrackInput[],
  io: Pick<PlaylistMagicIo, "readCues" | "yieldEach" | "isCancelled">,
  onProgress?: CueReadProgress,
): Promise<Map<string, boolean>> {
  const presence = new Map<string, boolean>();
  const pending: PlaylistMagicTrackInput[] = [];
  const seen = new Set<string>();
  for (const track of tracks) {
    const filePath = track.filePath.trim();
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    pending.push({ ...track, filePath });
  }
  onProgress?.(0, pending.length, presence);
  if (!pending.length) return presence;

  let cursor = 0;
  let done = 0;
  async function worker(): Promise<void> {
    while (true) {
      if (io.isCancelled?.()) return;
      const index = cursor;
      cursor += 1;
      if (index >= pending.length) return;
      const track = pending[index];
      if (!track) return;
      try {
        const cues = await io.readCues(track.pdbId, track.filePath);
        presence.set(track.filePath, Boolean(cues?.length));
      } catch {
        // Leave the path unset so the UI keeps the cue stand unknown.
      }
      const n = (done += 1);
      onProgress?.(n, pending.length, presence);
      if (n % CUE_YIELD_EVERY === 0 || n === pending.length) {
        if (io.yieldEach) await io.yieldEach();
        else {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 0);
          });
        }
      }
    }
  }

  const pool = Math.min(CUE_READ_CONCURRENCY, pending.length);
  await Promise.all(Array.from({ length: pool }, () => worker()));
  return presence;
}

export function applyCuePresenceToStickSets(
  sets: readonly RekordboxStickSet[],
  presence: ReadonlyMap<string, boolean>,
  setId?: string | null,
): RekordboxStickSet[] {
  if (presence.size === 0) return sets as RekordboxStickSet[];
  let changed = false;
  const next = sets.map((set) => {
    if (setId && set.id !== setId) return set;
    let tracksChanged = false;
    const tracks = set.tracks.map((track) => {
      const path = track.filePath.trim();
      if (!path || !presence.has(path)) return track;
      const hasCues = presence.get(path) === true;
      if (track.hasCues === hasCues) return track;
      tracksChanged = true;
      return { ...track, hasCues };
    });
    if (!tracksChanged) return set;
    changed = true;
    return { ...set, tracks };
  });
  return changed ? next : (sets as RekordboxStickSet[]);
}

export function preserveKnownCues(
  previous: readonly RekordboxStickSet[],
  next: readonly RekordboxStickSet[],
): RekordboxStickSet[] {
  if (previous.length === 0 || next.length === 0) return next as RekordboxStickSet[];
  const byId = new Map<string, boolean>();
  const byPath = new Map<string, boolean>();
  for (const set of previous) {
    for (const track of set.tracks) {
      if (typeof track.hasCues !== "boolean") continue;
      byId.set(track.id, track.hasCues);
      const path = track.filePath.trim();
      if (path) byPath.set(path, track.hasCues);
    }
  }
  if (byId.size === 0 && byPath.size === 0) return next as RekordboxStickSet[];
  let changed = false;
  const merged = next.map((set) => {
    const tracks = set.tracks.map((track) => {
      if (typeof track.hasCues === "boolean") return track;
      const kept = byId.get(track.id) ?? byPath.get(track.filePath.trim());
      if (kept === undefined) return track;
      changed = true;
      return { ...track, hasCues: kept };
    });
    return tracks.every((track, index) => track === set.tracks[index])
      ? set
      : { ...set, tracks };
  });
  return changed ? merged : (next as RekordboxStickSet[]);
}

export function playlistMagicCuesForTrack(
  track: Pick<PlaylistMagicReady, "phrases" | "beats">,
  pass: PlaylistMagicPass,
  nameOf: (key: MessageKey) => string,
): TrackCue[] {
  return magicToTrackCues(
    magicCues(track.phrases, track.beats, true, playlistMagicPreset(pass)),
    nameOf,
  );
}

export function tracksForPlaylistMagicWrite(
  scan: PlaylistMagicScan,
  conflict: PlaylistMagicConflict,
): PlaylistMagicReady[] {
  if (conflict === "skip") {
    return scan.ready.filter((track) =>
      shouldWriteMagic(track.hasCues ? [{ slot: 0, timeMs: 0, name: "" }] : [], "skip"),
    );
  }
  return [...scan.ready];
}

export async function scanPlaylistMagic(
  tracks: readonly PlaylistMagicTrackInput[],
  io: PlaylistMagicIo,
  onProgress?: MagicTrackProgress,
): Promise<PlaylistMagicScan> {
  const ready: PlaylistMagicReady[] = [];
  const skipped: PlaylistMagicScan["skipped"] = [];
  onProgress?.(0, tracks.length);
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index];
    if (!track) break;
    if (io.isCancelled?.()) break;
    try {
      if (!track.filePath.trim()) {
        skipped.push({ filePath: track.filePath, reason: "no-path" });
        continue;
      }
      let beats: readonly AnlzBeat[] | null;
      try {
        beats = await io.readBeats(track.pdbId, track.filePath);
      } catch (error) {
        skipped.push({ filePath: track.filePath, reason: skipReasonFromRead(error) });
        await io.yieldEach?.();
        continue;
      }
      if (!beats?.length) {
        skipped.push({ filePath: track.filePath, reason: "no-grid" });
        await io.yieldEach?.();
        continue;
      }
      let phrases: readonly AnlzPhrase[] | null;
      try {
        phrases = await io.readPhrases(track.pdbId, beats, track.filePath);
      } catch (error) {
        skipped.push({ filePath: track.filePath, reason: skipReasonFromRead(error) });
        await io.yieldEach?.();
        continue;
      }
      if (!phrases?.length) {
        const twoEx = io.hasTwoEx ? await io.hasTwoEx(track.pdbId, track.filePath) : false;
        skipped.push({ filePath: track.filePath, reason: twoEx ? "unsupported-anlz" : "no-phrases" });
        await io.yieldEach?.();
        continue;
      }
      let cues: readonly AnlzCue[] | null;
      try {
        cues = await io.readCues(track.pdbId, track.filePath);
      } catch (error) {
        skipped.push({ filePath: track.filePath, reason: skipReasonFromRead(error) });
        await io.yieldEach?.();
        continue;
      }
      ready.push({
        pdbId: track.pdbId,
        filePath: track.filePath,
        beats,
        phrases,
        hasCues: Boolean(cues?.length),
        cues: cues ?? [],
      });
      await io.yieldEach?.();
    } finally {
      onProgress?.(index + 1, tracks.length);
    }
  }
  return {
    ready,
    existingCount: ready.filter((track) => track.hasCues).length,
    skipped,
  };
}

export async function writePlaylistMagic(
  tracks: readonly PlaylistMagicReady[],
  pass: PlaylistMagicPass,
  nameOf: (key: MessageKey) => string,
  io: PlaylistMagicIo,
  onProgress?: MagicTrackProgress,
): Promise<PlaylistMagicWriteResult> {
  const written: PlaylistMagicWrite[] = [];
  let failed = 0;
  onProgress?.(0, tracks.length);
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index];
    if (!track) break;
    if (io.isCancelled?.()) break;
    try {
      const cues = playlistMagicCuesForTrack(track, pass, nameOf);
      if (!cues.length) {
        failed += 1;
        await io.yieldEach?.();
        continue;
      }
      const status = await io.writeCues(track.pdbId, cues, track.filePath, track.cues);
      if (status === "written") {
        try {
          const back = await io.readCues(track.pdbId, track.filePath);
          if (!back?.length) {
            failed += 1;
          } else {
            written.push({ filePath: track.filePath, pdbId: track.pdbId, cues });
          }
        } catch {
          failed += 1;
        }
      } else failed += 1;
      await io.yieldEach?.();
    } finally {
      onProgress?.(index + 1, tracks.length);
    }
  }
  return { written, failed };
}

export type PlaylistMagicLearnResult = {
  samples: number;
  pads: number;
  saved: boolean;
};

/**
 * Build a pad map from titles that already have hot cues, phrases, and a grid.
 * Too few samples: nothing is stored.
 */
export async function learnPlaylistMagic(
  tracks: readonly PlaylistMagicTrackInput[],
  io: PlaylistMagicIo,
  onProgress?: MagicTrackProgress,
): Promise<PlaylistMagicLearnResult> {
  const samples: MagicSample[] = [];
  onProgress?.(0, tracks.length);
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index];
    if (!track) break;
    if (io.isCancelled?.()) break;
    try {
      if (!track.filePath.trim()) continue;
      const beats = await io.readBeats(track.pdbId, track.filePath);
      if (!beats?.length) {
        await io.yieldEach?.();
        continue;
      }
      const phrases = await io.readPhrases(track.pdbId, beats, track.filePath);
      if (!phrases?.length) {
        await io.yieldEach?.();
        continue;
      }
      const cues = await io.readCues(track.pdbId, track.filePath);
      if (!cues?.length) {
        await io.yieldEach?.();
        continue;
      }
      samples.push({ cues, phrases, beats });
      await io.yieldEach?.();
    } finally {
      onProgress?.(index + 1, tracks.length);
    }
  }
  if (io.isCancelled?.()) return { samples: samples.length, pads: 0, saved: false };
  if (!samples.length) return { samples: 0, pads: 0, saved: false };
  const rules = learnMagicRules(samples);
  if (!rules.length) return { samples: samples.length, pads: 0, saved: false };
  setLearnedMagicRules(rules, samples.length);
  return { samples: samples.length, pads: rules.length, saved: true };
}
