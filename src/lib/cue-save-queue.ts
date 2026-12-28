/**
 * Session write for cached cue and beatgrid drafts.
 * Nothing here writes on edit. The DJ writes once, after the editing session.
 * Each written track still goes through saveStickHotCues: backup, stale-cue
 * and stale-grid checks, truncated/corrupt ANLZ refusal, and rekordbox/SETBUILDER locks.
 */

import type { AnlzBeat, AnlzCue } from "@/lib/anlz-cues";
import { cuesMatch } from "@/lib/anlz-cues";
import { gridsEqual } from "@/lib/beatgrid-edit";
import {
  cloneCueList,
  cueDraftDirty,
  getCueDraft,
  listCueDrafts,
  settleCueDraftAfterWrite,
  type CueDraft,
} from "@/lib/cue-draft-store";
import type { DirLike } from "@/lib/rekordbox-stick-write";
import {
  readStickBeatGrid,
  readStickHotCues,
  saveStickHotCues,
  type CueStickStatus,
  type CueWriteOptions,
} from "@/lib/stick-cues";

export type CueSaveResult = {
  filePath: string;
  pdbId: number;
  title: string;
  status: CueStickStatus;
  hasCues: boolean;
};

export type BulkSaveProgress = {
  done: number;
  total: number;
  current?: string;
};

export type CueDraftWriter = (
  root: DirLike,
  pdbId: number,
  cues: AnlzCue[],
  filePath: string,
  options: CueWriteOptions,
) => Promise<CueStickStatus>;

export type CueDraftReader = (
  root: DirLike,
  pdbId: number,
  filePath: string,
) => Promise<AnlzCue[] | null>;

export type CueDraftGridReader = (
  root: DirLike,
  pdbId: number,
  filePath: string,
) => Promise<AnlzBeat[] | null>;

type SaveIo = {
  write?: CueDraftWriter;
  read?: CueDraftReader;
  readGrid?: CueDraftGridReader;
};

type SaveListener = (result: CueSaveResult) => void;

const saveListeners = new Set<SaveListener>();
let saveBusy = 0;
const busyListeners = new Set<() => void>();

export function cueSaveBusy(): boolean {
  return saveBusy > 0;
}

export function subscribeCueSaveBusy(listener: () => void): () => void {
  busyListeners.add(listener);
  return () => {
    busyListeners.delete(listener);
  };
}

function setSaveBusy(delta: number): void {
  saveBusy = Math.max(0, saveBusy + delta);
  for (const listener of busyListeners) listener();
}

export function subscribeCueSaves(listener: SaveListener): () => void {
  saveListeners.add(listener);
  return () => {
    saveListeners.delete(listener);
  };
}

function emitSave(result: CueSaveResult): void {
  for (const listener of saveListeners) listener(result);
}

function writeOptions(draft: CueDraft): CueWriteOptions {
  return {
    durationMs: draft.durationMs,
    beats: draft.beats,
    phrases: draft.phrases,
    requireGrid: draft.requireGrid,
    expectedLiveCues: draft.expectedLiveCues,
    expectedLiveBeats: draft.expectedLiveBeats,
  };
}

/** Tracks that still have cached edits. Unedited tracks are absent. */
export function dirtyCueDraftsForWrite(): readonly CueDraft[] {
  return listCueDrafts();
}

export async function saveCueDraft(
  root: DirLike,
  filePath: string,
  io: SaveIo = {},
): Promise<CueSaveResult | null> {
  const draft = getCueDraft(filePath);
  if (!draft) return null;
  const snapshot = cloneCueList(draft.cues);
  const write = io.write ?? saveStickHotCues;
  const read = io.read ?? readStickHotCues;
  const readGrid = io.readGrid ?? readStickBeatGrid;
  let status: CueStickStatus;
  setSaveBusy(1);
  try {
    try {
      status = await write(root, draft.pdbId, snapshot, draft.filePath, writeOptions(draft));
    } catch {
      status = "rejected";
    }
    let live = snapshot;
    if (status === "written") {
      try {
        live = (await read(root, draft.pdbId, draft.filePath)) ?? snapshot;
      } catch {
        live = snapshot;
      }
      let liveBeats: AnlzBeat[] | null = draft.beats ?? null;
      try {
        liveBeats = (await readGrid(root, draft.pdbId, draft.filePath)) ?? liveBeats;
      } catch {
        /* keep the draft grid if the read-back fails */
      }
      settleCueDraftAfterWrite(filePath, live, liveBeats);
    }
    const result: CueSaveResult = {
      filePath: draft.filePath,
      pdbId: draft.pdbId,
      title: draft.title,
      status,
      hasCues: live.length > 0,
    };
    emitSave(result);
    return result;
  } finally {
    setSaveBusy(-1);
  }
}

export async function saveAllCueDrafts(
  root: DirLike,
  onProgress?: (progress: BulkSaveProgress) => void,
  io: SaveIo = {},
): Promise<{ written: CueSaveResult[]; failed: CueSaveResult[] }> {
  const queue = dirtyCueDraftsForWrite().map((draft) => draft.filePath);
  const written: CueSaveResult[] = [];
  const failed: CueSaveResult[] = [];
  const total = queue.length;
  onProgress?.({ done: 0, total });
  for (let index = 0; index < queue.length; index += 1) {
    const filePath = queue[index]!;
    const draft = getCueDraft(filePath);
    onProgress?.({ done: index, total, current: draft?.title });
    const result = await saveCueDraft(root, filePath, io);
    if (!result) continue;
    if (result.status === "written") written.push(result);
    else failed.push(result);
    onProgress?.({ done: index + 1, total, current: result.title });
  }
  return { written, failed };
}

/** Tests only. */
export function resetCueSaveQueueForTests(): void {
  saveBusy = 0;
}

export function draftStillDirty(
  filePath: string,
  live: readonly AnlzCue[],
  liveBeats?: readonly AnlzBeat[] | null,
): boolean {
  const draft = getCueDraft(filePath);
  if (!draft) return false;
  if (!cuesMatch(draft.cues, live)) return true;
  if (!draft.beats || !liveBeats) return cueDraftDirty(draft);
  return !gridsEqual(draft.beats, liveBeats);
}
