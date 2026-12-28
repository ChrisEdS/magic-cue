"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  barJump,
  cuesMatch,
  phrasesOnGrid,
  snapCueTime,
  type AnlzBeat,
  type AnlzCue,
  type AnlzPhrase,
} from "@/lib/anlz-cues";
import {
  GRID_HOLD_DELAY_MS,
  GRID_HOLD_FIRST_MS,
  GRID_SLIDE_COARSE_MS,
  GRID_SLIDE_FINE_MS,
  cloneGrid,
  flagGrid,
  gridBpm,
  gridDragDeltaMs,
  gridsEqual,
  nextGridHoldDelay,
  reindexPhrases,
  scaleGridTempo,
  slideGrid,
  snapGrid,
} from "@/lib/beatgrid-edit";
import { CUE_COLORS } from "@/lib/cue-types";
import { AppDialog } from "@/components/AppDialog";
import { CueTip } from "@/components/CueTip";
import { formatClock } from "@/lib/format";
import { useI18n } from "@/lib/i18n/react";
import {
  MAGIC_PRESETS,
  learnedPreset,
  magicCues,
  magicCueMessageKey,
  magicToTrackCues,
  type MagicPreset,
} from "@/lib/magic-cue";
import {
  getLearnedMagicRules,
  subscribeLearnedMagic,
} from "@/lib/magic-preset-store";
import {
  ROLE_COLOR,
  ROLE_KEY,
  collapsePhraseBands,
  phraseBoxStyle,
  type PhraseBand,
  type PhraseRole,
} from "@/lib/phrase-map";
import type { StickTrack } from "@/lib/rekordbox-stick";
import type { DirLike } from "@/lib/rekordbox-stick-write";
import { ensureStickWriteAccess } from "@/lib/stick-access";
import {
  addRememberedStickFiles,
  isPlayableStickAudio,
  stickAudioUrl,
} from "@/lib/stick-audio";
import {
  readStickBeatGrid,
  readStickHotCues,
  readStickPhrases,
  readStickWaveform,
  restoreStickHotCues,
} from "@/lib/stick-cues";
import { cueRestoreMessageKey, cueWriteMessageKey } from "@/lib/cue-write-status";
import {
  clearCueDraft,
  clearCuePadHistory,
  cloneCueList,
  getCueDraft,
  getCuePadHistory,
  saveCuePadHistory,
  upsertCueDraft,
} from "@/lib/cue-draft-store";
import { saveCueDraft, subscribeCueSaves } from "@/lib/cue-save-queue";
import { resolveStickFile } from "@/lib/stick-session";
import { QUANTIZE_STORAGE_KEY, readLocal, writeLocal } from "@/lib/storage-keys";
import { desktopVolumeName, volumeFileUrl } from "@/lib/stick-volume-client";
import { isSafeVolumeName } from "@/lib/stick-volumes";
import { forgetWaveform, loadWaveformBands, readAudioSource, type LoadedWaveform } from "@/lib/waveform-load";
import {
  WAVE_ZOOM_MIN,
  boxInWindow,
  followWindow,
  fractionFromRatio,
  fractionOfTime,
  timeFromFraction,
  trackLead,
  cueFlagShift,
  waveformLoudest,
  waveformWindow,
  windowRatio,
  zoomAround,
  type WaveWindow,
  type WaveformBands,
} from "@/lib/waveform";

const OVERVIEW_WIN: WaveWindow = { start: 0, span: 1 };

const PADS = "ABCDEFGH";
const ZOOM_STEP = 1.25;
const FLAG_DRAG_PX = 4;
const HISTORY_MAX = 40;

type DeckMode = "hand" | "phase" | "mix" | "out" | "learn";
type MagicPass = Exclude<DeckMode, "hand">;
type GridKind = "off" | "wave" | "overview";

type DeckLive = {
  current: number;
  span: number;
  zoom: number;
  beats: AnlzBeat[] | null;
  hasGrid: boolean;
  deckMode: DeckMode;
  shownCues: AnlzCue[];
  onPad: (slot: number, event: { shiftKey: boolean }) => void;
  seekTo: (timeSec: number, snapped?: boolean) => void;
  playFrom: (timeSec: number, snapped?: boolean) => void;
  applyZoom: (nextZoom: number, anchor: number) => void;
  undo: () => void;
  redo: () => void;
};

function readQuantize(): boolean {
  return readLocal(QUANTIZE_STORAGE_KEY, QUANTIZE_STORAGE_KEY) !== "0";
}

function subscribeQuantize(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(QUANTIZE_STORAGE_KEY, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(QUANTIZE_STORAGE_KEY, onStoreChange);
  };
}

function writeQuantize(next: boolean) {
  writeLocal(QUANTIZE_STORAGE_KEY, next ? "1" : "0");
  window.dispatchEvent(new Event(QUANTIZE_STORAGE_KEY));
}

function cloneCues(cues: readonly AnlzCue[]): AnlzCue[] {
  return cues.map((cue) => ({ ...cue }));
}

function presetOf(pass: MagicPass): MagicPreset {
  if (pass === "learn") return learnedPreset(getLearnedMagicRules() ?? []);
  return MAGIC_PRESETS.find((item) => item.id === pass) ?? (pass === "phase" ? { id: "phase" } : { id: pass, pass: pass === "out" ? "skip" : "play" });
}

function pdbIdOf(track: StickTrack): number {
  const parsed = Number(track.id);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function volumeOf(root: DirLike): string | null {
  const named = desktopVolumeName(root);
  if (named) return named;
  const fallback = root.name?.trim() ?? "";
  return isSafeVolumeName(fallback) ? fallback : null;
}

async function audioUrlFor(root: DirLike, track: StickTrack): Promise<string | null> {
  const path = track.filePath.trim();
  if (!path) return null;
  const volume = volumeOf(root);
  if (volume) return volumeFileUrl(volume, path);
  const remembered = stickAudioUrl(path);
  if (remembered) return remembered;
  const file = await resolveStickFile(root, path);
  if (!file) return null;
  addRememberedStickFiles([file]);
  return stickAudioUrl(path);
}

function ratioFromClientX(clientX: number, box: HTMLElement): number {
  const rect = box.getBoundingClientRect();
  if (!(rect.width > 0)) return 0;
  return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
}

function nextFreePad(cues: readonly AnlzCue[], from: number, to: number): number | null {
  const used = new Set(cues.map((cue) => cue.slot));
  for (let slot = from; slot <= to; slot += 1) {
    if (!used.has(slot)) return slot;
  }
  return null;
}

function padForPhase(
  role: PhraseRole,
  mode: DeckMode,
  cues: readonly AnlzCue[],
  cardCues: readonly AnlzCue[],
  bandTimeMs: number,
): number | null {
  if (mode === "phase") {
    if (role === "intro") return 0;
    if (role === "verse") return 1;
    if (role === "chorus" || role === "up") return 2;
    if (role === "outro") return 3;
    return nextFreePad(cues, 0, 3);
  }
  if (mode === "mix" || mode === "out" || mode === "learn") {
    const hit =
      cardCues.find((cue) => Math.abs(cue.timeMs - bandTimeMs) < 80) ??
      cues.find((cue) => Math.abs(cue.timeMs - bandTimeMs) < 80);
    if (hit) return hit.slot;
    return nextFreePad(cues, 0, 7);
  }
  return nextFreePad(cues, 0, 3);
}

function phaseGridTicks(
  beats: readonly AnlzBeat[] | null,
  span: number,
  win: WaveWindow,
  zoom: number,
): { key: string; left: number; bar: boolean }[] {
  if (!beats?.length || !(span > 0) || !(win.span > 0)) return [];
  const showSubs = zoom >= 8;
  const items: { key: string; left: number; bar: boolean }[] = [];
  for (const beat of beats) {
    if (beat.beat !== 1 && !showSubs) continue;
    const left = windowRatio(beat.timeMs / 1000 / span, win);
    if (left < 0 || left > 1) continue;
    items.push({ key: `${beat.timeMs}-${beat.beat}`, left, bar: beat.beat === 1 });
  }
  if (items.length <= 180) return items;
  const bars = items.filter((item) => item.bar);
  if (bars.length <= 180) return bars;
  const stride = Math.ceil(bars.length / 180);
  return bars.filter((_, index) => index % stride === 0);
}

function drawGridTicks(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  beats: readonly AnlzBeat[],
  durationSec: number,
  win: WaveWindow,
  kind: Exclude<GridKind, "off">,
) {
  if (!beats.length || !(durationSec > 0) || !(win.span > 0)) return;
  const firstBar = beats.find((beat) => beat.beat === 1);
  const secondBar = beats.find((beat) => beat.beat === 1 && beat.timeMs > (firstBar?.timeMs ?? 0));
  const barPx =
    firstBar && secondBar
      ? ((secondBar.timeMs - firstBar.timeMs) / 1000 / durationSec / win.span) * width
      : 0;
  const showSubs = kind === "wave" && barPx >= 48;
  for (const beat of beats) {
    if (beat.beat !== 1 && !showSubs) continue;
    const frac = beat.timeMs / 1000 / durationSec;
    const x = Math.round(windowRatio(frac, win) * width);
    if (x < -1 || x > width + 1) continue;
    if (kind === "overview") {
      ctx.fillStyle = "rgba(236,232,223,0.22)";
      ctx.fillRect(x, height - 5, 1, 5);
      continue;
    }
    const isBar = beat.beat === 1;
    const tick = Math.max(isBar ? 10 : 6, Math.round(height * (isBar ? 0.22 : 0.1)));
    ctx.fillStyle = isBar ? "rgba(236,232,223,0.32)" : "rgba(236,232,223,0.12)";
    ctx.fillRect(x, 0, 1, tick);
    ctx.fillRect(x, height - tick, 1, tick);
  }
}

function drawBands(
  canvas: HTMLCanvasElement,
  bands: WaveformBands | null,
  win: WaveWindow,
  beats: readonly AnlzBeat[] | null,
  durationSec: number,
  grid: GridKind,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#141414";
  ctx.fillRect(0, 0, width, height);
  if (bands && bands.low.length > 0 && win.span > 0) {
    const count = bands.low.length;
    const gain = Math.min(3, 0.92 / waveformLoudest(bands));
    const mid = height / 2;
    const room = (height / 2) * 0.82;
    for (let x = 0; x < width; x += 1) {
      const frac = win.start + (x / width) * win.span;
      if (frac < 0 || frac > 1) continue;
      const nextFrac = win.start + ((x + 1) / width) * win.span;
      const start = Math.floor(Math.min(1, Math.max(0, frac)) * count);
      const end = Math.max(start + 1, Math.ceil(Math.min(1, Math.max(0, nextFrac)) * count));
      let low = 0;
      let body = 0;
      let high = 0;
      for (let index = Math.max(0, start); index < end && index < count; index += 1) {
        low = Math.max(low, bands.low[index] ?? 0);
        body = Math.max(body, bands.mid[index] ?? 0);
        high = Math.max(high, bands.high[index] ?? 0);
      }
      ctx.fillStyle = "#f97316";
      ctx.fillRect(x, mid - Math.min(room, low * gain * room), 1, Math.min(room, low * gain * room) * 2);
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(x, mid - Math.min(room, body * gain * room), 1, Math.min(room, body * gain * room) * 2);
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.fillRect(x, mid - Math.min(room, high * gain * room), 1, Math.min(room, high * gain * room) * 2);
    }
  }
  if (grid === "off" || !beats?.length) return;
  drawGridTicks(ctx, width, height, beats, durationSec, win, grid);
}

export function CueDeck({
  track,
  root,
  onSaved,
  onPrev,
  onNext,
  canPrev = true,
  canNext = true,
}: {
  track: StickTrack;
  root: DirLike;
  onSaved: (filePath: string, hasCues?: boolean) => void;
  onPrev?: () => void;
  onNext?: () => void;
  canPrev?: boolean;
  canNext?: boolean;
}) {
  const { t } = useI18n();
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overviewRef = useRef<HTMLCanvasElement>(null);
  const waveBoxRef = useRef<HTMLDivElement>(null);
  const overviewBoxRef = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [audioError, setAudioError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [wave, setWave] = useState<LoadedWaveform | null>(null);
  const [waveState, setWaveState] = useState<"idle" | "loading" | "ready" | "error">("loading");
  const [cuesMissing, setCuesMissing] = useState(false);
  const [loadTick, setLoadTick] = useState(0);
  const [waveTick, setWaveTick] = useState(0);
  const [beats, setBeats] = useState<AnlzBeat[] | null>(null);
  const [liveBeats, setLiveBeats] = useState<AnlzBeat[] | null>(null);
  const [phrases, setPhrases] = useState<AnlzPhrase[] | null>(null);
  const [gridOpen, setGridOpen] = useState(false);
  const [canResetGrid, setCanResetGrid] = useState(false);
  const [hotCues, setHotCues] = useState<AnlzCue[]>([]);
  const [manual, setManual] = useState<AnlzCue[] | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [deckMode, setDeckMode] = useState<DeckMode>("hand");
  const learnedRules = useSyncExternalStore(subscribeLearnedMagic, getLearnedMagicRules, () => null);
  const learnedReady = Boolean(learnedRules?.length);
  const uiMode: DeckMode = deckMode === "learn" && !learnedReady ? "hand" : deckMode;
  const [offset, setOffset] = useState(0);
  const [zoom, setZoom] = useState(WAVE_ZOOM_MIN);
  const [viewStart, setViewStart] = useState(0);
  const [follow, setFollow] = useState(true);
  const quantizeOn = useSyncExternalStore(subscribeQuantize, readQuantize, () => true);
  const [saving, setSaving] = useState(false);
  const [confirmWrite, setConfirmWrite] = useState<"save" | "restore" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [canRestore, setCanRestore] = useState(false);
  const restoredHistory = getCuePadHistory(track.filePath);
  const historyRef = useRef<AnlzCue[][]>(restoredHistory?.past ?? []);
  const futureRef = useRef<AnlzCue[][]>(restoredHistory?.future ?? []);
  const [historyLen, setHistoryLen] = useState(() => restoredHistory?.past.length ?? 0);
  const [futureLen, setFutureLen] = useState(() => restoredHistory?.future.length ?? 0);
  const [dragSlot, setDragSlot] = useState<number | null>(null);
  const pendingFlagRef = useRef<{ slot: number; x: number; y: number; moved: boolean } | null>(null);
  const beatsRef = useRef<AnlzBeat[] | null>(null);
  const phrasesRef = useRef<AnlzPhrase[] | null>(null);
  const gridAnchorRef = useRef<AnlzBeat[] | null>(null);
  const phraseAnchorRef = useRef<AnlzPhrase[] | null>(null);
  const livePhrasesRef = useRef<AnlzPhrase[] | null>(null);
  const holdStart = useRef<number | null>(null);
  const holdTick = useRef<number | null>(null);
  const gridGrabRef = useRef<{ x: number; moved: boolean; applied: number } | null>(null);
  const dragOriginRef = useRef<AnlzCue[] | null>(null);
  const dragRecordedRef = useRef(false);
  const playRef = useRef<() => void>(() => undefined);
  const liveRef = useRef<DeckLive>({
    current: 0,
    span: 0,
    zoom: WAVE_ZOOM_MIN,
    beats: null,
    hasGrid: false,
    deckMode: "hand",
    shownCues: [],
    onPad: () => undefined,
    seekTo: () => undefined,
    playFrom: () => undefined,
    applyZoom: () => undefined,
    undo: () => undefined,
    redo: () => undefined,
  });
  const shownCuesRef = useRef<AnlzCue[]>([]);

  const retryDeckLoad = () => {
    if (src) forgetWaveform(src);
    setLoading(true);
    setAudioError(false);
    setCuesMissing(false);
    setNote(null);
    setSrc(null);
    setWave(null);
    setWaveState("loading");
    setLoadTick((tick) => tick + 1);
  };

  useEffect(() => {
    return () => {
      saveCuePadHistory(track.filePath, {
        past: historyRef.current,
        future: futureRef.current,
      });
    };
  }, [track.filePath]);

  useEffect(() => {
    let cancelled = false;
    const pdbId = pdbIdOf(track);
    const path = track.filePath;
    const urlPromise = audioUrlFor(root, track);
    const gridPromise = pdbId ? readStickBeatGrid(root, pdbId, path) : Promise.resolve(null);
    const cuesPromise = pdbId ? readStickHotCues(root, pdbId, path) : Promise.resolve(null);
    void (async () => {
      try {
        const url = await urlPromise;
        if (cancelled) return;
        const playable = Boolean(url) && (Boolean(volumeOf(root)) || isPlayableStickAudio(path));
        if (!playable) setAudioError(true);
        else setSrc(url);
        const [grid, cues] = await Promise.all([gridPromise, cuesPromise]);
        if (cancelled) return;
        const cached = getCueDraft(path);
        setLiveBeats(grid);
        const sessionGrid = cached?.beats?.length ? cached.beats : grid;
        if (sessionGrid?.length) setBeats(sessionGrid);
        else setBeats((current) => current ?? sessionGrid);
        if (cues) {
          setHotCues(cues);
          setCuesMissing(false);
          if (cached) setManual(cloneCueList(cached.cues));
        } else if (pdbId) {
          setHotCues([]);
          setCuesMissing(true);
          if (cached) setManual(cloneCueList(cached.cues));
        } else {
          setHotCues([]);
          setCuesMissing(false);
          if (cached) setManual(cloneCueList(cached.cues));
        }
        const phraseGrid = sessionGrid?.length ? sessionGrid : grid;
        const phraseList =
          pdbId && phraseGrid?.length
            ? await readStickPhrases(root, pdbId, grid?.length ? grid : phraseGrid, path)
            : null;
        if (cancelled) return;
        const sessionPhrases = cached?.phrases?.length
          ? cached.phrases
          : phraseList && sessionGrid?.length && !gridsEqual(sessionGrid, grid)
            ? phrasesOnGrid(phraseList, sessionGrid) ?? phraseList
            : phraseList;
        livePhrasesRef.current = phraseList;
        if (sessionGrid?.length && grid?.length && !gridsEqual(sessionGrid, grid)) {
          gridAnchorRef.current = cloneGrid(grid);
          phraseAnchorRef.current = phraseList ? phraseList.map((phrase) => ({ ...phrase })) : null;
          setCanResetGrid(true);
        } else {
          gridAnchorRef.current = null;
          phraseAnchorRef.current = null;
          setCanResetGrid(false);
        }
        if (sessionPhrases?.length) setPhrases(sessionPhrases);
        else setPhrases((current) => current ?? sessionPhrases);
      } catch {
        if (!cancelled) setNote(t("deck.loadFailed"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Cue-scan updates replace the track object; reload only when the file changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, track.id, track.filePath, loadTick]);

  useEffect(() => {
    let cancelled = false;
    const pdbId = pdbIdOf(track);
    void (async () => {
      if (pdbId) {
        try {
          const fromStick = await readStickWaveform(root, pdbId, track.filePath);
          if (cancelled) return;
          if (fromStick) {
            setWave(fromStick);
            setWaveState("ready");
            return;
          }
        } catch {
          /* audio decode stays the fallback */
        }
      }
      if (!src) {
        if (!cancelled && audioError) setWaveState("error");
        return;
      }
      const loaded = await loadWaveformBands(src, () => readAudioSource(src));
      if (cancelled) return;
      setWave(loaded);
      setWaveState(loaded ? "ready" : "error");
    })();
    return () => {
      cancelled = true;
    };
    // Cue-scan updates replace the track object; reload only when the file changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, track.id, track.filePath, src, waveTick, audioError]);

  useEffect(() => {
    const onEject = () => {
      audioRef.current?.pause();
      setPlaying(false);
      setSrc(null);
    };
    window.addEventListener("setbuilder-stick-will-eject", onEject);
    return () => window.removeEventListener("setbuilder-stick-will-eject", onEject);
  }, []);

  useEffect(() => {
    return () => {
      if (holdStart.current != null) window.clearTimeout(holdStart.current);
      if (holdTick.current != null) window.clearTimeout(holdTick.current);
    };
  }, []);

  const span = duration > 0 ? duration : (wave?.durationMs ?? track.durationMs) / 1000;
  const hasGrid = Boolean(beats && beats.length);
  const gridDirty = Boolean(beats?.length && liveBeats?.length && !gridsEqual(beats, liveBeats));
  const quantize = quantizeOn && hasGrid;
  const gridBpmLabel = beats?.length ? gridBpm(beats) : null;
  const magicPass: MagicPass | null = uiMode === "hand" ? null : uiMode;
  const padFrac = useMemo(() => {
    if (!(span > 0)) return 0;
    return trackLead(beats ?? [], track.bpm).pad / span;
  }, [beats, span, track.bpm]);
  const playFrac = span > 0 ? fractionOfTime(current, span) : 0;
  const windowStart =
    follow && zoom > WAVE_ZOOM_MIN ? followWindow(playFrac, zoom, padFrac) : viewStart;
  const win = waveformWindow(zoom, windowStart, padFrac);

  const bands = useMemo(() => collapsePhraseBands(phrases, beats), [phrases, beats]);
  const overlay = useMemo(
    () => (magicPass ? magicCues(phrases, beats, quantize, presetOf(magicPass), offset) : []),
    [magicPass, phrases, beats, quantize, offset],
  );
  const overlayCues = useMemo(() => magicToTrackCues(overlay, (key) => t(key)), [overlay, t]);
  const baseCues = magicPass ? overlayCues : hotCues;
  const shownCues = manual ?? baseCues;
  const cueDirty =
    !cuesMatch(shownCues, hotCues) && (manual != null || !magicPass || overlayCues.length > 0);
  const dirty = cueDirty || gridDirty;
  const shownCueKey = shownCues
    .map((cue) => `${cue.slot}:${cue.timeMs}:${cue.endMs ?? ""}:${cue.name}`)
    .join("|");
  const liveCueKey = hotCues
    .map((cue) => `${cue.slot}:${cue.timeMs}:${cue.endMs ?? ""}:${cue.name}`)
    .join("|");
  const noGrid = !loading && !hasGrid;
  const noPhrases = !loading && hasGrid && !(phrases && phrases.length) && Boolean(magicPass);
  const gridTicks = useMemo(() => phaseGridTicks(beats, span, win, zoom), [beats, span, win, zoom]);

  const snapTime = useCallback(
    (timeSec: number) => snapCueTime(Math.round(timeSec * 1000), beats ?? [], quantize) / 1000,
    [beats, quantize],
  );

  const seekTo = useCallback(
    (timeSec: number, snapped = true) => {
      const audio = audioRef.current;
      const next = Math.min(span, Math.max(0, snapped ? snapTime(timeSec) : timeSec));
      if (audio && src) audio.currentTime = next;
      setCurrent(next);
    },
    [snapTime, span, src],
  );

  const playFrom = useCallback(
    (timeSec: number, snapped = false) => {
      const audio = audioRef.current;
      const next = Math.min(span, Math.max(0, snapped ? snapTime(timeSec) : timeSec));
      if (audio && src) {
        audio.currentTime = next;
        void audio.play();
      }
      setCurrent(next);
    },
    [snapTime, span, src],
  );

  function applyZoom(nextZoom: number, anchor: number) {
    const next = zoomAround(windowStart, zoom, anchor, nextZoom, padFrac);
    setZoom(next.zoom);
    setViewStart(next.start);
    setFollow(false);
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (audio.paused) void audio.play();
    else audio.pause();
  }

  const persistHistory = useCallback(() => {
    saveCuePadHistory(track.filePath, {
      past: historyRef.current,
      future: futureRef.current,
    });
  }, [track.filePath]);

  const syncHistory = useCallback(() => {
    setHistoryLen(historyRef.current.length);
    setFutureLen(futureRef.current.length);
    persistHistory();
  }, [persistHistory]);

  const clearHistory = useCallback(() => {
    historyRef.current = [];
    futureRef.current = [];
    clearCuePadHistory(track.filePath);
    setHistoryLen(0);
    setFutureLen(0);
  }, [track.filePath]);

  const pushHistory = useCallback(
    (cues: readonly AnlzCue[]) => {
      historyRef.current.push(cloneCues(cues));
      if (historyRef.current.length > HISTORY_MAX) historyRef.current.shift();
      futureRef.current = [];
      syncHistory();
    },
    [syncHistory],
  );

  function chooseMode(next: DeckMode) {
    setManual(null);
    clearHistory();
    setDeckMode(next);
  }

  useEffect(() => {
    playRef.current = togglePlay;
  });

  const editCues = useCallback(
    (next: AnlzCue[], record = true) => {
      if (record) pushHistory(shownCuesRef.current);
      shownCuesRef.current = next;
      setManual(next);
      setNote(null);
    },
    [pushHistory],
  );

  const undo = useCallback(() => {
    const prev = historyRef.current.pop();
    if (!prev) return;
    futureRef.current.push(cloneCues(shownCuesRef.current));
    shownCuesRef.current = prev;
    setManual(prev);
    setNote(null);
    setHistoryLen(historyRef.current.length);
    setFutureLen(futureRef.current.length);
    persistHistory();
  }, [persistHistory]);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    historyRef.current.push(cloneCues(shownCuesRef.current));
    shownCuesRef.current = next;
    setManual(next);
    setNote(null);
    setHistoryLen(historyRef.current.length);
    setFutureLen(futureRef.current.length);
    persistHistory();
  }, [persistHistory]);

  const setPadAt = useCallback(
    (slot: number, timeSec: number, name?: string) => {
      const timeMs = Math.round(snapTime(timeSec) * 1000);
      const letter = PADS[slot] ?? String(slot);
      const existing = shownCues.find((cue) => cue.slot === slot);
      editCues([
        ...shownCues.filter((cue) => cue.slot !== slot),
        { slot, timeMs, name: name?.trim() || existing?.name?.trim() || letter },
      ]);
    },
    [editCues, shownCues, snapTime],
  );

  const clearPad = useCallback(
    (slot: number) => {
      editCues(shownCues.filter((cue) => cue.slot !== slot));
    },
    [editCues, shownCues],
  );

  const onPad = useCallback(
    (slot: number, event: { shiftKey: boolean }) => {
      if (uiMode === "phase" && slot >= 4) return;
      if (event.shiftKey) {
        if (shownCues.some((cue) => cue.slot === slot)) clearPad(slot);
        return;
      }
      const cue = shownCues.find((item) => item.slot === slot);
      if (cue) {
        playFrom(cue.timeMs / 1000, false);
        return;
      }
      setPadAt(slot, current);
    },
    [clearPad, current, playFrom, setPadAt, shownCues, uiMode],
  );

  useEffect(() => {
    liveRef.current = {
      current,
      span,
      zoom,
      beats,
      hasGrid,
      deckMode: uiMode,
      shownCues,
      onPad,
      seekTo,
      playFrom,
      applyZoom,
      undo,
      redo,
    };
    shownCuesRef.current = shownCues;
    beatsRef.current = beats;
    phrasesRef.current = phrases;
  });

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const box = waveBoxRef.current;
    if (canvas && box) {
      const ratio = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.floor(box.clientWidth * ratio));
      const height = Math.max(1, Math.floor(box.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      drawBands(canvas, wave?.bands ?? null, win, beats, span, "wave");
    }
    const overview = overviewRef.current;
    const overviewBox = overviewBoxRef.current;
    if (overview && overviewBox) {
      const ratio = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.floor(overviewBox.clientWidth * ratio));
      const height = Math.max(1, Math.floor(overviewBox.clientHeight * ratio));
      if (overview.width !== width || overview.height !== height) {
        overview.width = width;
        overview.height = height;
      }
      drawBands(overview, wave?.bands ?? null, OVERVIEW_WIN, beats, span, "overview");
    }
  }, [wave, win, beats, span]);

  useEffect(() => {
    paint();
    const nodes = [waveBoxRef.current, overviewBoxRef.current].filter(Boolean) as HTMLElement[];
    if (!nodes.length || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => paint());
    for (const node of nodes) observer.observe(node);
    return () => observer.disconnect();
  }, [paint]);

  useEffect(() => {
    const box = waveBoxRef.current;
    if (!box) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const anchor = ratioFromClientX(event.clientX, box);
      const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
      const next = zoomAround(windowStart, zoom, anchor, zoom * factor, padFrac);
      setZoom(next.zoom);
      setViewStart(next.start);
      setFollow(false);
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [padFrac, windowStart, zoom]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if ((event.metaKey || event.ctrlKey) && event.code === "KeyZ") {
        if (target?.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
        event.preventDefault();
        if (event.shiftKey) liveRef.current.redo();
        else liveRef.current.undo();
        return;
      }
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const live = liveRef.current;
      if (event.code === "Space") {
        event.preventDefault();
        playRef.current();
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        live.seekTo(barJump(live.current * 1000, live.span * 1000, live.beats ?? [], -1) / 1000, false);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        live.seekTo(barJump(live.current * 1000, live.span * 1000, live.beats ?? [], 1) / 1000, false);
        return;
      }
      if ((event.key === "+" || event.key === "=") && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        live.applyZoom(live.zoom * ZOOM_STEP, 0.5);
        return;
      }
      if ((event.key === "-" || event.key === "_") && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        live.applyZoom(live.zoom / ZOOM_STEP, 0.5);
        return;
      }
      if (event.key === "q" || event.key === "Q") {
        if (!live.hasGrid) return;
        event.preventDefault();
        writeQuantize(!readQuantize());
        return;
      }
      const digit = event.code.startsWith("Digit")
        ? Number(event.code.slice(5))
        : event.code.startsWith("Numpad")
          ? Number(event.code.slice(6))
          : 0;
      if (digit >= 1 && digit <= 8) {
        event.preventDefault();
        live.onPad(digit - 1, event);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function seekFromBox(clientX: number, box: HTMLElement, window: WaveWindow, snap: boolean) {
    if (!(span > 0)) return;
    const frac = fractionFromRatio(ratioFromClientX(clientX, box), window);
    seekTo(timeFromFraction(frac, span), snap);
  }

  function rememberGrid() {
    const marks = beatsRef.current;
    if (gridAnchorRef.current || !marks?.length) return;
    gridAnchorRef.current = cloneGrid(marks);
    phraseAnchorRef.current = phrasesRef.current ? phrasesRef.current.map((phrase) => ({ ...phrase })) : null;
    setCanResetGrid(true);
  }

  function applyShownGrid(next: AnlzBeat[], phrasesNext: AnlzPhrase[] | null) {
    beatsRef.current = next;
    phrasesRef.current = phrasesNext;
    setBeats(next);
    setPhrases(phrasesNext);
  }

  function shiftShownGrid(deltaMs: number): boolean {
    const current = beatsRef.current;
    if (!current?.length || !deltaMs) return false;
    const next = slideGrid(current, deltaMs);
    if (!next) return false;
    rememberGrid();
    const previousPhrases = phrasesRef.current;
    const moved = previousPhrases ? phrasesOnGrid(previousPhrases, next) : null;
    applyShownGrid(next, moved ?? previousPhrases);
    return true;
  }

  function replaceShownGrid(next: AnlzBeat[] | null) {
    const current = beatsRef.current;
    if (!next?.length || !current?.length || gridsEqual(next, current)) return;
    rememberGrid();
    const previousPhrases = phrasesRef.current;
    const moved = previousPhrases ? reindexPhrases(previousPhrases, next) : null;
    applyShownGrid(next, moved ?? previousPhrases);
  }

  function stopHold() {
    if (holdStart.current != null) window.clearTimeout(holdStart.current);
    if (holdTick.current != null) window.clearTimeout(holdTick.current);
    holdStart.current = null;
    holdTick.current = null;
  }

  function beginHold(deltaMs: number, event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || event.currentTarget.disabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    stopHold();
    shiftShownGrid(deltaMs);
    holdStart.current = window.setTimeout(() => {
      let holdDelay = GRID_HOLD_FIRST_MS;
      const fire = () => {
        shiftShownGrid(deltaMs);
        holdTick.current = window.setTimeout(fire, holdDelay);
        holdDelay = nextGridHoldDelay(holdDelay);
      };
      fire();
    }, GRID_HOLD_DELAY_MS);
  }

  function applyFlag() {
    const marks = beatsRef.current;
    if (!marks?.length) return;
    replaceShownGrid(flagGrid(marks, current * 1000));
  }

  function applySnap() {
    const marks = beatsRef.current;
    if (!marks?.length || !marks[0]) return;
    const next = snapGrid(marks, current * 1000);
    if (!next?.[0] || gridsEqual(next, marks)) return;
    shiftShownGrid(next[0].timeMs - marks[0].timeMs);
  }

  function applyTempo(factor: 0.5 | 2) {
    const marks = beatsRef.current;
    if (!marks?.length) return;
    replaceShownGrid(scaleGridTempo(marks, factor, current * 1000));
  }

  function resetGrid() {
    const anchor = gridAnchorRef.current ?? (liveBeats?.length ? liveBeats : null);
    if (!anchor) return;
    applyShownGrid(cloneGrid(anchor), phraseAnchorRef.current ?? livePhrasesRef.current);
    gridAnchorRef.current = null;
    phraseAnchorRef.current = null;
    setCanResetGrid(false);
  }

  function onWavePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const flag = (event.target as HTMLElement).closest("[data-cue-slot]");
    if (flag) {
      const slot = Number(flag.getAttribute("data-cue-slot"));
      if (!Number.isFinite(slot)) return;
      event.preventDefault();
      shownCuesRef.current = shownCues;
      dragOriginRef.current = cloneCues(shownCues);
      dragRecordedRef.current = false;
      setFollow(false);
      pendingFlagRef.current = { slot, x: event.clientX, y: event.clientY, moved: false };
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      return;
    }
    if (gridOpen && beatsRef.current?.length) {
      gridGrabRef.current = { x: event.clientX, moved: false, applied: 0 };
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      return;
    }
    seekFromBox(event.clientX, event.currentTarget, win, true);
  }

  function onWavePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const grab = gridGrabRef.current;
    if (grab && span > 0) {
      const dx = event.clientX - grab.x;
      if (!grab.moved && Math.abs(dx) < FLAG_DRAG_PX) return;
      grab.moved = true;
      const rect = event.currentTarget.getBoundingClientRect();
      const visibleMs = win.span * span * 1000;
      const total = Math.round(gridDragDeltaMs(dx, rect.width, visibleMs));
      const step = total - grab.applied;
      if (step !== 0 && shiftShownGrid(step)) grab.applied = total;
      return;
    }
    const pending = pendingFlagRef.current;
    if (!pending || !(span > 0)) return;
    if (!pending.moved) {
      if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < FLAG_DRAG_PX) return;
      pending.moved = true;
      setDragSlot(pending.slot);
      if (!dragRecordedRef.current) {
        pushHistory(dragOriginRef.current ?? shownCuesRef.current);
        dragRecordedRef.current = true;
      }
    }
    const frac = fractionFromRatio(ratioFromClientX(event.clientX, event.currentTarget), win);
    const timeMs = Math.round(Math.min(span, Math.max(0, timeFromFraction(frac, span))) * 1000);
    const currentCues = shownCuesRef.current;
    const next = currentCues.some((item) => item.slot === pending.slot)
      ? currentCues.map((item) => (item.slot === pending.slot ? { ...item, timeMs } : item))
      : [...currentCues, { slot: pending.slot, timeMs, name: PADS[pending.slot] ?? String(pending.slot) }];
    shownCuesRef.current = next;
    editCues(next, false);
  }

  function onWavePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const grab = gridGrabRef.current;
    if (grab) {
      gridGrabRef.current = null;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
      if (!grab.moved) seekFromBox(event.clientX, event.currentTarget, win, true);
      return;
    }
    const pending = pendingFlagRef.current;
    pendingFlagRef.current = null;
    if (!pending) return;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    if (!pending.moved) {
      setDragSlot(null);
      const cue = shownCuesRef.current.find((item) => item.slot === pending.slot);
      if (cue) playFrom(cue.timeMs / 1000, false);
      return;
    }
    setDragSlot(null);
    const currentCues = shownCuesRef.current;
    const cue = currentCues.find((item) => item.slot === pending.slot);
    if (!cue) return;
    const timeMs = Math.round(snapTime(cue.timeMs / 1000) * 1000);
    const next = currentCues.map((item) => (item.slot === pending.slot ? { ...item, timeMs } : item));
    shownCuesRef.current = next;
    editCues(next, false);
  }

  function onOverviewPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.detail === 2) {
      setZoom(WAVE_ZOOM_MIN);
      setViewStart(waveformWindow(WAVE_ZOOM_MIN, 0, padFrac).start);
      setFollow(true);
      return;
    }
    const box = event.currentTarget;
    const startX = event.clientX;
    const origin = windowStart;
    const startZoom = zoom;
    let dragged = false;
    const onMove = (move: PointerEvent) => {
      const dx = move.clientX - startX;
      if (!dragged && Math.abs(dx) < 4) return;
      dragged = true;
      if (startZoom <= WAVE_ZOOM_MIN) return;
      setFollow(false);
      setViewStart(waveformWindow(startZoom, origin + dx / box.clientWidth, padFrac).start);
    };
    const onUp = (up: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (dragged) return;
      seekFromBox(up.clientX, box, OVERVIEW_WIN, true);
      if (startZoom <= WAVE_ZOOM_MIN) return;
      const ratio = ratioFromClientX(up.clientX, box);
      const currentWin = waveformWindow(startZoom, origin, padFrac);
      const left = Math.max(0, currentWin.start);
      const right = Math.min(1, currentWin.start + currentWin.span);
      if (ratio < left || ratio > right) {
        setViewStart(followWindow(ratio, startZoom, padFrac));
        setFollow(false);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function onPhaseClick(band: PhraseBand, event: { shiftKey: boolean }) {
    const timeSec = band.timeMs / 1000;
    const pad = padForPhase(band.role, uiMode, shownCues, overlayCues, band.timeMs);
    const empty = pad != null && !shownCues.some((cue) => cue.slot === pad);
    if (event.shiftKey || empty) {
      if (pad != null) {
        setPadAt(pad, timeSec, t(ROLE_KEY[band.role]));
        return;
      }
    }
    seekTo(timeSec);
  }

  function toggleQuantize() {
    if (!hasGrid) return;
    writeQuantize(!quantizeOn);
  }

  useEffect(() => {
    if (loading || !track.filePath.trim()) return;
    if (!dirty) {
      clearCueDraft(track.filePath);
      return;
    }
    upsertCueDraft({
      filePath: track.filePath,
      pdbId: pdbIdOf(track),
      trackId: track.id,
      title: track.title || track.filePath,
      cues: shownCues,
      expectedLiveCues: hotCues,
      durationMs: track.durationMs,
      requireGrid: Boolean(magicPass),
      beats: beats ?? undefined,
      expectedLiveBeats: liveBeats ?? undefined,
      phrases: phrases ?? undefined,
    });
  }, [
    beats,
    dirty,
    hotCues,
    liveBeats,
    liveCueKey,
    loading,
    magicPass,
    phrases,
    shownCueKey,
    shownCues,
    track,
  ]);

  useEffect(() => {
    return subscribeCueSaves((result) => {
      if (result.filePath !== track.filePath) return;
      if (result.status !== "written") {
        setNote(t(cueWriteMessageKey(result.status)));
        return;
      }
      void (async () => {
        const cues = (await readStickHotCues(root, pdbIdOf(track), track.filePath)) ?? [];
        const grid = await readStickBeatGrid(root, pdbIdOf(track), track.filePath);
        setHotCues(cues);
        if (grid?.length) {
          setLiveBeats(grid);
          setBeats((current) => (current && !gridsEqual(current, grid) && getCueDraft(track.filePath) ? current : grid));
        }
        setManual((current) => (current && !cuesMatch(current, cues) ? current : null));
        if (!getCueDraft(track.filePath)) {
          clearHistory();
          gridAnchorRef.current = null;
          phraseAnchorRef.current = null;
          setCanResetGrid(false);
        }
        setCanRestore(true);
        setNote(t("deck.saved"));
        onSaved(track.filePath, cues.length > 0);
      })();
    });
  }, [clearHistory, onSaved, root, t, track]);

  async function save() {
    setSaving(true);
    setNote(null);
    try {
      const writable = await ensureStickWriteAccess(root);
      if (!writable) {
        setNote(t("deck.saveFailed"));
        return;
      }
      upsertCueDraft({
        filePath: track.filePath,
        pdbId: pdbIdOf(track),
        trackId: track.id,
        title: track.title || track.filePath,
        cues: shownCues,
        expectedLiveCues: hotCues,
        durationMs: track.durationMs,
        requireGrid: Boolean(magicPass),
        beats: beats ?? undefined,
        expectedLiveBeats: liveBeats ?? undefined,
        phrases: phrases ?? undefined,
      });
      const result = await saveCueDraft(writable, track.filePath);
      if (result?.status === "written") {
        const cues = (await readStickHotCues(writable, pdbIdOf(track), track.filePath)) ?? [];
        const grid = await readStickBeatGrid(writable, pdbIdOf(track), track.filePath);
        setHotCues(cues);
        if (grid?.length) {
          setLiveBeats(grid);
          setBeats(grid);
        }
        setManual(null);
        clearHistory();
        gridAnchorRef.current = null;
        phraseAnchorRef.current = null;
        setCanResetGrid(false);
        setCanRestore(true);
        setNote(t("deck.saved"));
        onSaved(track.filePath, cues.length > 0);
      } else {
        setNote(t(cueWriteMessageKey(result?.status ?? "rejected")));
      }
    } catch {
      setNote(t("deck.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function restore() {
    setSaving(true);
    setNote(null);
    try {
      const writable = await ensureStickWriteAccess(root);
      if (!writable) {
        setNote(t("deck.restoreFailed"));
        return;
      }
      const pdbId = pdbIdOf(track);
      const status = await restoreStickHotCues(writable, pdbId, track.filePath);
      if (status === "restored") {
        const cues = (await readStickHotCues(writable, pdbId, track.filePath)) ?? [];
        const grid = await readStickBeatGrid(writable, pdbId, track.filePath);
        const phraseList = grid?.length ? await readStickPhrases(writable, pdbId, grid, track.filePath) : null;
        setHotCues(cues);
        setLiveBeats(grid);
        setBeats(grid);
        setPhrases(phraseList);
        setManual(null);
        clearHistory();
        clearCueDraft(track.filePath);
        clearCuePadHistory(track.filePath);
        gridAnchorRef.current = null;
        phraseAnchorRef.current = null;
        setCanResetGrid(false);
        setCanRestore(false);
        setNote(t("deck.restored"));
        onSaved(track.filePath, cues.length > 0);
      } else if (status === "missing") {
        setNote(t("deck.restoreMissing"));
        setCanRestore(false);
      } else {
        setNote(t(cueRestoreMessageKey(status)));
      }
    } catch {
      setNote(t("deck.restoreFailed"));
    } finally {
      setSaving(false);
    }
  }

  const overviewLeft = `${Math.max(0, win.start) * 100}%`;
  const overviewWidth = `${Math.max(2, (Math.min(1, win.start + win.span) - Math.max(0, win.start)) * 100)}%`;
  const playInZoom = windowRatio(playFrac, win);
  const zoomLabel = zoom <= WAVE_ZOOM_MIN ? "1×" : `${zoom >= 10 ? Math.round(zoom) : Math.round(zoom * 10) / 10}×`;
  const nowMs = current * 1000;
  const canUndo = historyLen > 0;
  const canRedo = futureLen > 0;
  const modes: {
    id: DeckMode;
    label: "deck.modePhase" | "deck.modeMix" | "deck.modeOut" | "deck.modeHand" | "deck.modeLearn";
    aria: "deck.modePhaseAria" | "deck.modeMixAria" | "deck.modeOutAria" | "deck.modeHandAria" | "deck.modeLearnAria";
    tip: "deck.tip.phase" | "deck.tip.mix" | "deck.tip.out" | "deck.tip.hand" | "deck.tip.learn";
  }[] = [
    { id: "phase", label: "deck.modePhase", aria: "deck.modePhaseAria", tip: "deck.tip.phase" },
    { id: "mix", label: "deck.modeMix", aria: "deck.modeMixAria", tip: "deck.tip.mix" },
    { id: "out", label: "deck.modeOut", aria: "deck.modeOutAria", tip: "deck.tip.out" },
    ...(learnedReady
      ? ([{ id: "learn", label: "deck.modeLearn", aria: "deck.modeLearnAria", tip: "deck.tip.learn" }] as const)
      : []),
    { id: "hand", label: "deck.modeHand", aria: "deck.modeHandAria", tip: "deck.tip.hand" },
  ];

  function renderPad(letter: string, slot: number, size: "ad" | "eh") {
    const cue = shownCues.find((item) => item.slot === slot);
    const locked = uiMode === "phase" && slot >= 4;
    const label = cue?.name?.trim() || (cue ? formatClock(cue.timeMs / 1000) : t("deck.emptyPad"));
    const tip = locked
      ? t("deck.tip.padLocked")
      : cue
        ? t("deck.tip.padLive", { letter })
        : t("deck.tip.padEmpty", { letter });
    const aria = locked
      ? t("deck.ehLocked")
      : cue
        ? t("deck.playPad", { letter })
        : t("deck.setPad", { letter });
    return (
      <CueTip key={letter} text={tip}>
        <button
          type="button"
          className={["pad", size === "ad" ? "is-ad" : "is-eh", cue ? "is-on" : "", locked ? "is-locked" : ""]
            .filter(Boolean)
            .join(" ")}
          style={cue && !locked ? { background: CUE_COLORS[slot] ?? CUE_COLORS[0] } : undefined}
          disabled={locked}
          aria-label={aria}
          onClick={(event) => onPad(slot, event)}
          onContextMenu={(event) => {
            event.preventDefault();
            if (locked || !cue) return;
            clearPad(slot);
          }}
        >
          <strong>{letter}</strong>
          <span>{locked ? "—" : label}</span>
        </button>
      </CueTip>
    );
  }

  return (
    <section className="cue-deck">
      <header className="cue-deck-head">
        <div>
          <strong>{track.title || track.filePath}</strong>
          <p>
            {[track.artist, track.bpm ? t("library.stick.bpm", { bpm: track.bpm }) : ""].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="cue-deck-clock">
          {dirty ? <span className="cue-unsaved">{t("deck.unsaved")}</span> : null}
          <span>{formatClock(current)}</span>
          <span>{formatClock(span)}</span>
        </div>
      </header>

      {src ? (
        <audio
          ref={audioRef}
          src={src}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
          onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
          onError={() => setAudioError(true)}
        />
      ) : null}

      <div
        className="cue-overview"
        ref={overviewBoxRef}
        onPointerDown={onOverviewPointerDown}
        role="slider"
        aria-label={t("deck.overviewAria")}
        aria-valuemin={0}
        aria-valuemax={Math.round(span)}
        aria-valuenow={Math.round(current)}
        tabIndex={0}
      >
        <canvas ref={overviewRef} />
        {bands.map((band) => {
          const box = phraseBoxStyle(band.timeMs, band.endMs, span * 1000);
          if (!box) return null;
          return (
            <span
              key={`ov-ph-${band.role}-${band.timeMs}`}
              className="overview-phrase"
              style={{ ...box, background: ROLE_COLOR[band.role] }}
            />
          );
        })}
        <span className="cue-overview-view" style={{ left: overviewLeft, width: overviewWidth }} />
        {span > 0 ? (
          <span className="cue-playhead" style={{ left: `${Math.min(100, Math.max(0, playFrac * 100))}%` }} />
        ) : null}
        {span > 0
          ? shownCues.map((cue) => {
              const left = fractionOfTime(cue.timeMs / 1000, span) * 100;
              if (left < 0 || left > 100) return null;
              return (
                <span
                  key={`ov-${cue.slot}`}
                  className="cue-overview-mark"
                  style={{ left: `${left}%` }}
                >
                  <span
                    className="cue-overview-tick"
                    style={{ background: CUE_COLORS[cue.slot] ?? CUE_COLORS[0] }}
                  />
                  <span
                    className="cue-overview-flag"
                    style={{
                      background: CUE_COLORS[cue.slot] ?? CUE_COLORS[0],
                      transform: `translateX(${cueFlagShift(left / 100)})`,
                    }}
                  >
                    {PADS[cue.slot] ?? String(cue.slot)}
                  </span>
                </span>
              );
            })
          : null}
      </div>

      <div
        className={["cue-wave", gridOpen && hasGrid ? "is-grid" : ""].filter(Boolean).join(" ")}
        ref={waveBoxRef}
        onPointerDown={onWavePointerDown}
        onPointerMove={onWavePointerMove}
        onPointerUp={onWavePointerUp}
        onPointerCancel={onWavePointerUp}
        role="slider"
        aria-label={t("deck.seekAria")}
        aria-valuemin={0}
        aria-valuemax={Math.round(span)}
        aria-valuenow={Math.round(current)}
        tabIndex={0}
      >
        <canvas ref={canvasRef} />
        {span > 0 && playInZoom >= 0 && playInZoom <= 1 ? (
          <span className="cue-playhead" style={{ left: `${playInZoom * 100}%` }} />
        ) : null}
        {waveState === "loading" ? <p className="cue-wave-status">{t("deck.waveLoading")}</p> : null}
        {waveState === "error" ? (
          <p className="cue-wave-status is-error">
            {t("deck.waveFailed")}
            <button
              type="button"
              className="btn"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                if (src) forgetWaveform(src);
                setWave(null);
                setWaveState("loading");
                setWaveTick((tick) => tick + 1);
              }}
            >
              {t("library.stick.retry")}
            </button>
          </p>
        ) : null}
        {span > 0
          ? shownCues.map((cue) => {
              const left = windowRatio(fractionOfTime(cue.timeMs / 1000, span), win);
              if (left < 0 || left > 1) return null;
              return (
                <span
                  key={`wave-${cue.slot}`}
                  className="cue-mark"
                  style={{ left: `${left * 100}%` }}
                >
                  <span
                    className="cue-flag-stem"
                    style={{ background: CUE_COLORS[cue.slot] ?? CUE_COLORS[0] }}
                  />
                  <span
                    data-cue-slot={cue.slot}
                    className={["cue-flag", dragSlot === cue.slot ? "is-drag" : ""].filter(Boolean).join(" ")}
                    style={{
                      background: CUE_COLORS[cue.slot] ?? CUE_COLORS[0],
                      transform: `translateX(${cueFlagShift(left)})`,
                    }}
                    data-tooltip={t("deck.tip.flag", { letter: PADS[cue.slot] ?? String(cue.slot) })}
                  >
                    {PADS[cue.slot] ?? String(cue.slot)}
                  </span>
                </span>
              );
            })
          : null}
      </div>

      <div className="phrase-band" aria-label={t("deck.phaseAria")}>
        {bands.map((band) => {
          const box = boxInWindow(band.timeMs / 1000 / span, band.endMs / 1000 / span, win);
          if (!box || !(span > 0)) return null;
          const active = nowMs >= band.timeMs && nowMs < band.endMs;
          return (
            <button
              key={`${band.role}-${band.timeMs}`}
              type="button"
              className={["phrase-slice", active ? "is-now" : ""].filter(Boolean).join(" ")}
              style={{ ...box, background: ROLE_COLOR[band.role] }}
              data-tooltip={t("deck.tip.phrase")}
              aria-label={`${t(ROLE_KEY[band.role])} ${band.bars}`}
              onClick={(event) => onPhaseClick(band, event)}
            >
              <span>{t(ROLE_KEY[band.role])}</span>
              <em>{band.bars}</em>
            </button>
          );
        })}
        {gridTicks.map((tick) => (
          <span
            key={tick.key}
            className={["phrase-grid-tick", tick.bar ? "is-bar" : ""].filter(Boolean).join(" ")}
            style={{ left: `${tick.left * 100}%` }}
          />
        ))}
        {span > 0 && playInZoom >= 0 && playInZoom <= 1 ? (
          <span className="cue-playhead" style={{ left: `${playInZoom * 100}%` }} />
        ) : null}
      </div>

      <div className="cue-tools">
        {onPrev ? (
          <CueTip text={t("deck.tip.prev")}>
            <button
              type="button"
              className="btn"
              onClick={onPrev}
              disabled={!canPrev}
              aria-label={t("deck.prev")}
            >
              ← {t("deck.prevLabel")}
            </button>
          </CueTip>
        ) : null}
        <CueTip text={t("deck.tip.play")}>
          <button type="button" className="btn primary" disabled={!src || audioError} onClick={togglePlay}>
            {playing ? t("deck.pause") : t("deck.play")}
          </button>
        </CueTip>
        {onNext ? (
          <CueTip text={t("deck.tip.next")}>
            <button
              type="button"
              className="btn"
              onClick={onNext}
              disabled={!canNext}
              aria-label={t("deck.next")}
            >
              {t("deck.nextLabel")} →
            </button>
          </CueTip>
        ) : null}
        <div className="mode-bar" role="group" aria-label={t("deck.magic")}>
          {modes.map((mode) => (
            <button
              key={mode.id}
              type="button"
              className={["btn", uiMode === mode.id ? "is-signal" : ""].filter(Boolean).join(" ")}
              aria-pressed={uiMode === mode.id}
              aria-label={t(mode.aria)}
              data-tooltip={t(mode.tip)}
              onClick={() => chooseMode(mode.id)}
            >
              {t(mode.label)}
            </button>
          ))}
        </div>
        {magicPass ? (
          <>
            <button
              type="button"
              className="btn"
              aria-label={t("deck.offsetMinus1")}
              data-tooltip={t("deck.tip.offsetMinus1")}
              onClick={() => {
                setManual(null);
                setOffset((value) => value - 1);
              }}
            >
              −1
            </button>
            <button
              type="button"
              className="btn"
              aria-label={t("crates.player.magicOffsetEarlier")}
              data-tooltip={t("deck.tip.offsetMinus4")}
              onClick={() => {
                setManual(null);
                setOffset((value) => value - 4);
              }}
            >
              −4
            </button>
            <span className="cue-offset" data-tooltip={t("deck.tip.offset")}>
              {t("deck.offset", { bars: offset > 0 ? `+${offset}` : String(offset) })}
            </span>
            <button
              type="button"
              className="btn"
              aria-label={t("crates.player.magicOffsetLater")}
              data-tooltip={t("deck.tip.offsetPlus4")}
              onClick={() => {
                setManual(null);
                setOffset((value) => value + 4);
              }}
            >
              +4
            </button>
            <button
              type="button"
              className="btn"
              aria-label={t("deck.offsetPlus1")}
              data-tooltip={t("deck.tip.offsetPlus1")}
              onClick={() => {
                setManual(null);
                setOffset((value) => value + 1);
              }}
            >
              +1
            </button>
          </>
        ) : (
          <span className="cue-offset">{t("deck.pads")}</span>
        )}
        <div className="cue-history">
          <CueTip text={t("deck.tip.undo")}>
            <button
              type="button"
              className="btn"
              disabled={!canUndo}
              aria-label={t("deck.undoAria")}
              onClick={undo}
            >
              {t("deck.undo")}
            </button>
          </CueTip>
          <CueTip text={t("deck.tip.redo")}>
            <button
              type="button"
              className="btn"
              disabled={!canRedo}
              aria-label={t("deck.redoAria")}
              onClick={redo}
            >
              {t("deck.redo")}
            </button>
          </CueTip>
        </div>
      </div>

      <div className="cue-tools cue-zoom-tools">
        <button
          type="button"
          className="btn"
          aria-label={t("deck.zoomOut")}
          data-tooltip={t("deck.tip.zoomOut")}
          onClick={() => applyZoom(zoom / ZOOM_STEP, 0.5)}
        >
          −
        </button>
        <span className="cue-offset" data-tooltip={t("deck.tip.zoom")}>
          {zoomLabel}
        </span>
        <button
          type="button"
          className="btn"
          aria-label={t("deck.zoomIn")}
          data-tooltip={t("deck.tip.zoomIn")}
          onClick={() => applyZoom(zoom * ZOOM_STEP, 0.5)}
        >
          +
        </button>
        <button
          type="button"
          className="btn"
          aria-label={t("deck.zoomReset")}
          data-tooltip={t("deck.tip.zoomReset")}
          onClick={() => {
            setZoom(WAVE_ZOOM_MIN);
            setViewStart(waveformWindow(WAVE_ZOOM_MIN, 0, padFrac).start);
            setFollow(true);
          }}
        >
          {t("deck.zoomReset")}
        </button>
        <button
          type="button"
          className={["btn", follow ? "is-signal" : ""].filter(Boolean).join(" ")}
          aria-pressed={follow}
          aria-label={t("deck.followAria")}
          data-tooltip={t("deck.tip.follow")}
          onClick={() => setFollow((value) => !value)}
        >
          {t("deck.follow")}
        </button>
        <CueTip text={hasGrid ? t("deck.tip.quantize") : t("deck.tip.quantizeOff")}>
          <button
            type="button"
            className={["btn", quantize ? "is-signal" : ""].filter(Boolean).join(" ")}
            aria-pressed={quantize}
            aria-label={t("deck.quantizeAria")}
            disabled={!hasGrid}
            onClick={toggleQuantize}
          >
            {t("deck.quantize")}
          </button>
        </CueTip>
        <CueTip text={t("deck.gridPanelTip")}>
          <button
            type="button"
            className={["btn", gridOpen || gridDirty ? "is-signal" : ""].filter(Boolean).join(" ")}
            aria-pressed={gridOpen}
            aria-label={t("deck.gridPanel")}
            disabled={!hasGrid}
            onClick={() => setGridOpen((open) => !open)}
          >
            {t("deck.gridPanel")}
          </button>
        </CueTip>
      </div>

      {gridOpen ? (
        <div className="cue-tools cue-grid-tools" role="group" aria-label={t("deck.gridPanel")}>
          {(
            [
              ["«", -GRID_SLIDE_COARSE_MS, "deck.gridSlideCoarseEarlier"],
              ["‹", -GRID_SLIDE_FINE_MS, "deck.gridSlideFineEarlier"],
              ["›", GRID_SLIDE_FINE_MS, "deck.gridSlideFineLater"],
              ["»", GRID_SLIDE_COARSE_MS, "deck.gridSlideCoarseLater"],
            ] as const
          ).map(([glyph, delta, key]) => (
            <CueTip key={key} text={t(key)}>
              <button
                type="button"
                className="btn"
                aria-label={t(key)}
                disabled={!hasGrid}
                onPointerDown={(event) => beginHold(delta, event)}
                onPointerUp={stopHold}
                onPointerCancel={stopHold}
              >
                {glyph}
              </button>
            </CueTip>
          ))}
          {gridBpmLabel != null ? <span className="cue-offset">{t("deck.gridBpm", { bpm: gridBpmLabel })}</span> : null}
          <CueTip text={t("deck.gridFlagTip")}>
            <button type="button" className="btn" aria-label={t("deck.gridFlag")} disabled={!hasGrid} onClick={applyFlag}>
              ⚑
            </button>
          </CueTip>
          <CueTip text={t("deck.gridSnapTip")}>
            <button type="button" className="btn" aria-label={t("deck.gridSnap")} disabled={!hasGrid} onClick={applySnap}>
              ↦
            </button>
          </CueTip>
          <CueTip text={t("deck.gridHalfTip")}>
            <button
              type="button"
              className="btn"
              aria-label={t("deck.gridHalf")}
              disabled={!hasGrid}
              onClick={() => applyTempo(0.5)}
            >
              ½
            </button>
          </CueTip>
          <CueTip text={t("deck.gridDoubleTip")}>
            <button
              type="button"
              className="btn"
              aria-label={t("deck.gridDouble")}
              disabled={!hasGrid}
              onClick={() => applyTempo(2)}
            >
              2×
            </button>
          </CueTip>
          <CueTip text={t("deck.gridResetTip")}>
            <button
              type="button"
              className="btn"
              aria-label={t("deck.gridReset")}
              disabled={!canResetGrid && !gridDirty}
              onClick={resetGrid}
            >
              ↺
            </button>
          </CueTip>
        </div>
      ) : null}

      <div className="cue-write">
        <p className="deck-backup">{t("deck.backupHint")}</p>
        <CueTip text={t("deck.saveTip")}>
          <button
            type="button"
            className="btn primary"
            disabled={saving || !dirty}
            onClick={() => setConfirmWrite("save")}
          >
            {saving && confirmWrite === "save" ? t("deck.saving") : t("deck.save")}
          </button>
        </CueTip>
        <CueTip text={t("deck.tip.restore")}>
          <button
            type="button"
            className="btn"
            disabled={saving || !canRestore}
            aria-label={t("deck.restoreAria")}
            onClick={() => setConfirmWrite("restore")}
          >
            {saving && confirmWrite === "restore" ? t("deck.restoring") : t("deck.restore")}
          </button>
        </CueTip>
      </div>

      <div className="deck-status" aria-live="polite">
        {loading && !src && !audioError ? <p className="deck-note">{t("deck.loading")}</p> : null}
        {audioError ? (
          <p className="deck-note">
            {t("deck.noAudio")}{" "}
            <button
              type="button"
              className="btn"
              onClick={retryDeckLoad}
            >
              {t("library.stick.retry")}
            </button>
          </p>
        ) : null}
        {cuesMissing && !loading ? (
          <p className="deck-note">
            {t("deck.cuesMissing")}{" "}
            <button type="button" className="btn" onClick={retryDeckLoad}>
              {t("library.stick.retry")}
            </button>
          </p>
        ) : null}
        {noGrid ? <p className="deck-note">{t("deck.noGrid")}</p> : null}
        {gridDirty ? <p className="deck-note">{t("deck.gridSetOnly")}</p> : null}
        {noPhrases ? <p className="deck-note">{t("deck.noPhrases")}</p> : null}
        {uiMode === "phase" ? <p className="deck-note">{t("deck.phaseHint")}</p> : null}
        {uiMode === "phase" && dirty ? <p className="deck-note">{t("deck.phaseClearsEH")}</p> : null}
        {uiMode === "learn" && !overlay.length ? <p className="deck-note">{t("deck.learnEmpty")}</p> : null}
        {note ? (
          <p className="deck-note">
            {note}
            {note === t("deck.loadFailed") ? (
              <>
                {" "}
                <button type="button" className="btn" onClick={retryDeckLoad}>
                  {t("library.stick.retry")}
                </button>
              </>
            ) : null}
          </p>
        ) : null}
      </div>

      <div className="pad-bank" aria-label={t("deck.pads")}>
        <div className="pad-row pad-row-ad">{PADS.slice(0, 4).split("").map((letter, slot) => renderPad(letter, slot, "ad"))}</div>
        <div className="pad-row pad-row-eh">{PADS.slice(4).split("").map((letter, index) => renderPad(letter, index + 4, "eh"))}</div>
      </div>

      {magicPass && overlay.length && !manual ? (
        <ol className="cue-legend">
          {overlay.map((cue) => (
            <li key={cue.slot}>
              <span style={{ background: CUE_COLORS[cue.slot] ?? CUE_COLORS[0] }}>{PADS[cue.slot]}</span>
              {uiMode === "learn"
                ? t("deck.learnLegend", {
                    pad: PADS[cue.slot] ?? String(cue.slot),
                    role: t(magicCueMessageKey(cue.label)),
                    bars: cue.offsetBars > 0 ? `+${cue.offsetBars}` : String(cue.offsetBars),
                  })
                : t(magicCueMessageKey(cue.label))}
            </li>
          ))}
        </ol>
      ) : null}

      {confirmWrite ? (
        <AppDialog
          title={confirmWrite === "save" ? t("deck.saveConfirmTitle") : t("deck.restoreConfirmTitle")}
          onClose={() => {
            if (!saving) setConfirmWrite(null);
          }}
          actions={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setConfirmWrite(null)}>
                {t("library.stick.cancel")}
              </button>
              <button
                type="button"
                className={confirmWrite === "save" ? "btn danger" : "btn primary"}
                disabled={saving}
                onClick={() => {
                  const next = confirmWrite;
                  void (next === "save" ? save() : restore()).finally(() => setConfirmWrite(null));
                }}
              >
                {saving
                  ? confirmWrite === "save"
                    ? t("deck.saving")
                    : t("deck.restoring")
                  : confirmWrite === "save"
                    ? t("deck.saveConfirm")
                    : t("deck.restoreConfirm")}
              </button>
            </>
          }
        >
          <p>{confirmWrite === "save" ? t("deck.saveConfirmBody") : t("deck.restoreConfirmBody")}</p>
        </AppDialog>
      ) : null}
    </section>
  );
}
