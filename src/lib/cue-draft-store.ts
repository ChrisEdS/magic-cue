/**
 * Unsaved cue and beatgrid edits for the current editing session. A track is
 * dirty only after the DJ changed its pads, applied a magic map, or moved the
 * grid. Opening a track does not create a draft. Pad undo/redo lives with the
 * same session so switching tracks does not drop it. sessionStorage keeps the
 * session across a reload; a reload never writes the stick.
 */

import { cuesMatch, type AnlzBeat, type AnlzCue, type AnlzPhrase } from "@/lib/anlz-cues";
import { gridsEqual } from "@/lib/beatgrid-edit";
import { CUE_DRAFT_SESSION_KEY } from "@/lib/storage-keys";

export type CueDraft = {
  filePath: string;
  pdbId: number;
  trackId: string;
  title: string;
  cues: AnlzCue[];
  expectedLiveCues: AnlzCue[];
  durationMs: number;
  requireGrid: boolean;
  beats?: AnlzBeat[];
  expectedLiveBeats?: AnlzBeat[];
  phrases?: AnlzPhrase[];
};

export type CuePadHistory = {
  past: AnlzCue[][];
  future: AnlzCue[][];
};

type Listener = () => void;

type StoredDraft = CueDraft;

type StoredSession = {
  v: 1;
  stickId: string;
  drafts: StoredDraft[];
  histories: Record<string, CuePadHistory>;
};

const HISTORY_MAX = 40;
const drafts = new Map<string, CueDraft>();
const histories = new Map<string, CuePadHistory>();
const listeners = new Set<Listener>();
let snapshot: readonly CueDraft[] = [];
let view: CueDraftView = { drafts: snapshot, count: 0 };
let boundStickId: string | null = null;

export type CueDraftView = {
  drafts: readonly CueDraft[];
  count: number;
};

function cloneCues(cues: readonly AnlzCue[]): AnlzCue[] {
  return cues.map((cue) => ({ ...cue }));
}

function cloneCueStack(stack: readonly (readonly AnlzCue[])[]): AnlzCue[][] {
  return stack.map((cues) => cloneCues(cues));
}

function cloneDraft(draft: CueDraft): CueDraft {
  return {
    ...draft,
    cues: cloneCues(draft.cues),
    expectedLiveCues: cloneCues(draft.expectedLiveCues),
    beats: draft.beats?.map((beat) => ({ ...beat })),
    expectedLiveBeats: draft.expectedLiveBeats?.map((beat) => ({ ...beat })),
    phrases: draft.phrases?.map((phrase) => ({ ...phrase })),
  };
}

function cloneBeats(beats: readonly AnlzBeat[] | undefined): AnlzBeat[] | undefined {
  return beats?.map((beat) => ({ timeMs: beat.timeMs, beat: beat.beat }));
}

function clonePhrases(phrases: readonly AnlzPhrase[] | undefined): AnlzPhrase[] | undefined {
  return phrases?.map((phrase) => ({ ...phrase }));
}

/** True when cues or the beatgrid still differ from the stick. */
export function cueDraftDirty(draft: Pick<CueDraft, "cues" | "expectedLiveCues" | "beats" | "expectedLiveBeats">): boolean {
  if (!cuesMatch(draft.cues, draft.expectedLiveCues)) return true;
  if (!draft.beats || !draft.expectedLiveBeats) return false;
  return !gridsEqual(draft.beats, draft.expectedLiveBeats);
}

function cloneHistory(history: CuePadHistory): CuePadHistory {
  return {
    past: cloneCueStack(history.past).slice(-HISTORY_MAX),
    future: cloneCueStack(history.future).slice(-HISTORY_MAX),
  };
}

function historyEmpty(history: CuePadHistory): boolean {
  return history.past.length === 0 && history.future.length === 0;
}

function sessionStorageOrNull(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

function storedDraft(draft: CueDraft): StoredDraft {
  return {
    filePath: draft.filePath,
    pdbId: draft.pdbId,
    trackId: draft.trackId,
    title: draft.title,
    cues: cloneCues(draft.cues),
    expectedLiveCues: cloneCues(draft.expectedLiveCues),
    durationMs: draft.durationMs,
    requireGrid: draft.requireGrid,
    beats: cloneBeats(draft.beats),
    expectedLiveBeats: cloneBeats(draft.expectedLiveBeats),
    phrases: clonePhrases(draft.phrases),
  };
}

function isBeat(value: unknown): value is AnlzBeat {
  if (!value || typeof value !== "object") return false;
  const beat = value as AnlzBeat;
  return typeof beat.timeMs === "number" && typeof beat.beat === "number";
}

function parseBeatList(value: unknown): AnlzBeat[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value) || !value.every(isBeat)) return undefined;
  return cloneBeats(value);
}

function isPhrase(value: unknown): value is AnlzPhrase {
  if (!value || typeof value !== "object") return false;
  const phrase = value as AnlzPhrase;
  return (
    typeof phrase.beat === "number" &&
    typeof phrase.endBeat === "number" &&
    typeof phrase.timeMs === "number" &&
    typeof phrase.endMs === "number" &&
    typeof phrase.name === "string"
  );
}

function parsePhraseList(value: unknown): AnlzPhrase[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value) || !value.every(isPhrase)) return undefined;
  return clonePhrases(value);
}

function isCue(value: unknown): value is AnlzCue {
  if (!value || typeof value !== "object") return false;
  const cue = value as AnlzCue;
  return (
    typeof cue.slot === "number" &&
    typeof cue.timeMs === "number" &&
    typeof cue.name === "string"
  );
}

function parseCueList(value: unknown): AnlzCue[] | null {
  if (!Array.isArray(value) || !value.every(isCue)) return null;
  return cloneCues(value);
}

function parseCueStack(value: unknown): AnlzCue[][] | null {
  if (!Array.isArray(value)) return null;
  const stack: AnlzCue[][] = [];
  for (const item of value) {
    const cues = parseCueList(item);
    if (!cues) return null;
    stack.push(cues);
  }
  return stack;
}

function parseStoredDraft(value: unknown): CueDraft | null {
  if (!value || typeof value !== "object") return null;
  const row = value as StoredDraft;
  const filePath = typeof row.filePath === "string" ? row.filePath.trim() : "";
  const cues = parseCueList(row.cues);
  const expectedLiveCues = parseCueList(row.expectedLiveCues);
  if (!filePath || !cues || !expectedLiveCues) return null;
  if (typeof row.pdbId !== "number" || typeof row.durationMs !== "number") return null;
  return {
    filePath,
    pdbId: row.pdbId,
    trackId: typeof row.trackId === "string" ? row.trackId : filePath,
    title: typeof row.title === "string" ? row.title : filePath,
    cues,
    expectedLiveCues,
    durationMs: row.durationMs,
    requireGrid: Boolean(row.requireGrid),
    beats: parseBeatList(row.beats),
    expectedLiveBeats: parseBeatList(row.expectedLiveBeats),
    phrases: parsePhraseList(row.phrases),
  };
}

function parseStoredSession(raw: string | null): StoredSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed || parsed.v !== 1 || typeof parsed.stickId !== "string") return null;
    if (!Array.isArray(parsed.drafts) || !parsed.histories || typeof parsed.histories !== "object") {
      return null;
    }
    const draftsOut: StoredDraft[] = [];
    for (const item of parsed.drafts) {
      const draft = parseStoredDraft(item);
      if (draft) draftsOut.push(storedDraft(draft));
    }
    const historiesOut: Record<string, CuePadHistory> = {};
    for (const [path, history] of Object.entries(parsed.histories)) {
      if (!path.trim() || !history || typeof history !== "object") continue;
      const past = parseCueStack(history.past);
      const future = parseCueStack(history.future);
      if (!past || !future) continue;
      historiesOut[path] = cloneHistory({ past, future });
    }
    return { v: 1, stickId: parsed.stickId, drafts: draftsOut, histories: historiesOut };
  } catch {
    return null;
  }
}

function persistSession(): void {
  const storage = sessionStorageOrNull();
  if (!storage || !boundStickId) return;
  const payload: StoredSession = {
    v: 1,
    stickId: boundStickId,
    drafts: [...drafts.values()].map(storedDraft),
    histories: Object.fromEntries(
      [...histories.entries()].map(([path, history]) => [path, cloneHistory(history)]),
    ),
  };
  try {
    if (!payload.drafts.length && !Object.keys(payload.histories).length) {
      storage.removeItem(CUE_DRAFT_SESSION_KEY);
      return;
    }
    storage.setItem(CUE_DRAFT_SESSION_KEY, JSON.stringify(payload));
  } catch {
    /* quota or private mode */
  }
}

function readStoredSession(): StoredSession | null {
  const storage = sessionStorageOrNull();
  if (!storage) return null;
  try {
    return parseStoredSession(storage.getItem(CUE_DRAFT_SESSION_KEY));
  } catch {
    return null;
  }
}

function dropStoredSession(): void {
  const storage = sessionStorageOrNull();
  if (!storage) return;
  try {
    storage.removeItem(CUE_DRAFT_SESSION_KEY);
  } catch {
    /* ignore */
  }
}

function publish(): void {
  snapshot = [...drafts.values()].map(cloneDraft);
  view = {
    drafts: snapshot,
    count: drafts.size,
  };
  persistSession();
  for (const listener of listeners) listener();
}

export function cloneCueList(cues: readonly AnlzCue[]): AnlzCue[] {
  return cloneCues(cues);
}

/** Record or replace unsaved cues or beatgrid for a track the DJ edited. */
export function upsertCueDraft(draft: CueDraft): void {
  const path = draft.filePath.trim();
  if (!path) return;
  if (!cueDraftDirty(draft)) {
    if (!drafts.has(path)) return;
    drafts.delete(path);
    publish();
    return;
  }
  drafts.set(path, cloneDraft({ ...draft, filePath: path }));
  publish();
}

export function clearCueDraft(filePath: string): void {
  if (!drafts.delete(filePath)) return;
  publish();
}

export function clearAllCueDrafts(): void {
  const had = drafts.size > 0 || histories.size > 0;
  drafts.clear();
  histories.clear();
  if (boundStickId) dropStoredSession();
  if (!had) return;
  publish();
}

export function getCueDraft(filePath: string): CueDraft | null {
  const draft = drafts.get(filePath);
  return draft ? cloneDraft(draft) : null;
}

export function listCueDrafts(): readonly CueDraft[] {
  return snapshot;
}

export function getCueDraftView(): CueDraftView {
  return view;
}

export function cueDraftCount(): number {
  return drafts.size;
}

export function cueDraftPaths(): ReadonlySet<string> {
  return new Set(drafts.keys());
}

export function subscribeCueDrafts(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** After a successful write, keep the draft only if the DJ edited again. */
export function settleCueDraftAfterWrite(
  filePath: string,
  written: readonly AnlzCue[],
  writtenBeats?: readonly AnlzBeat[] | null,
): void {
  const current = drafts.get(filePath);
  if (!current) {
    if (histories.delete(filePath)) persistSession();
    return;
  }
  const liveBeats = writtenBeats?.length ? cloneBeats(writtenBeats) : current.expectedLiveBeats;
  const next: CueDraft = {
    ...current,
    expectedLiveCues: cloneCues(written),
    expectedLiveBeats: liveBeats,
    beats: current.beats ?? liveBeats,
  };
  if (!cueDraftDirty(next)) {
    drafts.delete(filePath);
    histories.delete(filePath);
    publish();
    return;
  }
  drafts.set(filePath, next);
  publish();
}

export function saveCuePadHistory(filePath: string, history: CuePadHistory): void {
  const path = filePath.trim();
  if (!path) return;
  const next = cloneHistory(history);
  if (historyEmpty(next)) {
    if (!histories.delete(path)) return;
    persistSession();
    return;
  }
  histories.set(path, next);
  persistSession();
}

export function getCuePadHistory(filePath: string): CuePadHistory | null {
  const history = histories.get(filePath);
  return history ? cloneHistory(history) : null;
}

export function clearCuePadHistory(filePath: string): void {
  if (!histories.delete(filePath)) return;
  persistSession();
}

/**
 * Attach this page to a stick. Restores a matching sessionStorage cache after
 * a reload. Switching sticks drops the previous in-memory session.
 */
export function bindCueDraftSession(stickId: string): void {
  const id = stickId.trim();
  if (!id) return;
  if (boundStickId && boundStickId !== id) {
    drafts.clear();
    histories.clear();
    snapshot = [];
    view = { drafts: snapshot, count: 0 };
  }
  boundStickId = id;
  if (!drafts.size && !histories.size) {
    const stored = readStoredSession();
    if (stored?.stickId === id) {
      for (const draft of stored.drafts) {
        if (!cueDraftDirty(draft)) continue;
        drafts.set(draft.filePath, cloneDraft(draft));
      }
      for (const [path, history] of Object.entries(stored.histories)) {
        if (!historyEmpty(history)) histories.set(path, cloneHistory(history));
      }
    }
  }
  persistSession();
  snapshot = [...drafts.values()].map(cloneDraft);
  view = { drafts: snapshot, count: drafts.size };
  for (const listener of listeners) listener();
}

export function unbindCueDraftSession(): void {
  boundStickId = null;
}

export function resetCueDraftsForTests(): void {
  drafts.clear();
  histories.clear();
  snapshot = [];
  view = { drafts: snapshot, count: 0 };
  boundStickId = null;
}
