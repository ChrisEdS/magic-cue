"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnlzBeat, AnlzCue, AnlzPhrase } from "@/lib/anlz-cues";
import { CUE_COLORS } from "@/lib/cue-types";
import { formatClock } from "@/lib/format";
import { useI18n } from "@/lib/i18n/react";
import {
  MAGIC_PRESETS,
  magicCues,
  magicCueMessageKey,
  magicToTrackCues,
  type MagicPreset,
} from "@/lib/magic-cue";
import {
  ROLE_COLOR,
  ROLE_KEY,
  collapsePhraseBands,
  phraseBoxStyle,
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
  saveStickHotCues,
} from "@/lib/stick-cues";
import { resolveStickFile } from "@/lib/stick-session";
import { desktopVolumeName, volumeFileUrl } from "@/lib/stick-volume-client";
import { isSafeVolumeName } from "@/lib/stick-volumes";
import { loadWaveformBands, readAudioSource, type LoadedWaveform } from "@/lib/waveform-load";
import { waveformLoudest, type WaveformBands } from "@/lib/waveform";

const PADS = "ABCDEFGH";

function drawBands(canvas: HTMLCanvasElement, bands: WaveformBands | null) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#101010";
  ctx.fillRect(0, 0, width, height);
  if (!bands || bands.low.length === 0) return;
  const count = bands.low.length;
  const gain = Math.min(3, 0.92 / waveformLoudest(bands));
  const mid = height / 2;
  const room = (height / 2) * 0.82;
  for (let x = 0; x < width; x += 1) {
    const start = Math.floor((x / width) * count);
    const end = Math.max(start + 1, Math.ceil(((x + 1) / width) * count));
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

function pdbIdOf(track: StickTrack): number {
  const parsed = Number(track.id);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function presetOf(pass: "mix" | "out"): MagicPreset {
  return MAGIC_PRESETS.find((item) => item.id === pass) ?? { id: pass, pass: pass === "out" ? "skip" : "play" };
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

export function CueDeck({
  track,
  root,
  onSaved,
  onPrev,
  onNext,
}: {
  track: StickTrack;
  root: DirLike;
  onSaved: (filePath: string) => void;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const { t } = useI18n();
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const waveBoxRef = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [audioError, setAudioError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [wave, setWave] = useState<LoadedWaveform | null>(null);
  const [beats, setBeats] = useState<AnlzBeat[] | null>(null);
  const [phrases, setPhrases] = useState<AnlzPhrase[] | null>(null);
  const [hotCues, setHotCues] = useState<AnlzCue[]>([]);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [magicPass, setMagicPass] = useState<"mix" | "out" | null>("mix");
  const [offset, setOffset] = useState(0);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const playRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let cancelled = false;
    const pdbId = pdbIdOf(track);
    const path = track.filePath;
    const urlPromise = audioUrlFor(root, track);
    const gridPromise = pdbId ? readStickBeatGrid(root, pdbId, path) : Promise.resolve(null);
    const cuesPromise = pdbId ? readStickHotCues(root, pdbId, path) : Promise.resolve(null);
    void (async () => {
      const url = await urlPromise;
      if (cancelled) return;
      const playable = Boolean(url) && (Boolean(volumeOf(root)) || isPlayableStickAudio(path));
      if (!playable) setAudioError(true);
      else setSrc(url);
      const [grid, cues] = await Promise.all([gridPromise, cuesPromise]);
      if (cancelled) return;
      setBeats(grid);
      setHotCues(cues ?? []);
      const phraseList =
        pdbId && grid?.length ? await readStickPhrases(root, pdbId, grid, path) : null;
      if (cancelled) return;
      setPhrases(phraseList);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [root, track]);

  useEffect(() => {
    if (!src) return;
    let cancelled = false;
    void loadWaveformBands(src, () => readAudioSource(src)).then((loaded) => {
      if (!cancelled) setWave(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [src]);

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
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        playRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const box = waveBoxRef.current;
    if (!canvas || !box) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.floor(box.clientWidth * ratio));
    const height = Math.max(1, Math.floor(box.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    drawBands(canvas, wave?.bands ?? null);
  }, [wave]);

  useEffect(() => {
    paint();
    const box = waveBoxRef.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => paint());
    observer.observe(box);
    return () => observer.disconnect();
  }, [paint]);

  const bands = useMemo(() => collapsePhraseBands(phrases, beats), [phrases, beats]);
  const overlay = useMemo(
    () => (magicPass ? magicCues(phrases, beats, true, presetOf(magicPass), offset) : []),
    [magicPass, phrases, beats, offset],
  );
  const overlayCues = useMemo(() => magicToTrackCues(overlay, (key) => t(key)), [overlay, t]);
  const shownCues = magicPass ? overlayCues : hotCues;
  const span = duration > 0 ? duration : (wave?.durationMs ?? track.durationMs) / 1000;
  const noGrid = !loading && !(beats && beats.length);
  const noPhrases = !loading && !noGrid && !(phrases && phrases.length);

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (audio.paused) void audio.play();
    else audio.pause();
  }

  useEffect(() => {
    playRef.current = togglePlay;
  });

  function seek(event: React.PointerEvent<HTMLDivElement>) {
    const audio = audioRef.current;
    const box = waveBoxRef.current;
    if (!audio || !box || !(span > 0)) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.getBoundingClientRect().left) / box.clientWidth));
    audio.currentTime = ratio * span;
    setCurrent(audio.currentTime);
  }

  async function save() {
    if (!overlayCues.length) return;
    setSaving(true);
    setNote(null);
    try {
      const writable = await ensureStickWriteAccess(root);
      if (!writable) {
        setNote(t("deck.saveFailed"));
        return;
      }
      const pdbId = pdbIdOf(track);
      const status = await saveStickHotCues(writable, pdbId, overlayCues, track.filePath);
      if (status === "written") {
        setHotCues(overlayCues);
        setNote(t("deck.saved"));
        onSaved(track.filePath);
      } else {
        setNote(t("deck.saveFailed"));
      }
    } catch {
      setNote(t("deck.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="cue-deck">
      <header className="cue-deck-head">
        <div>
          <strong>{track.title || track.filePath}</strong>
          <p>
            {[track.artist, track.bpm ? `${track.bpm} BPM` : ""].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="cue-deck-clock">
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
        className="cue-wave"
        ref={waveBoxRef}
        onPointerDown={seek}
        role="slider"
        aria-label={t("deck.seekAria")}
        aria-valuemin={0}
        aria-valuemax={Math.round(span)}
        aria-valuenow={Math.round(current)}
        tabIndex={0}
      >
        <canvas ref={canvasRef} />
        {span > 0 ? (
          <span className="cue-playhead" style={{ left: `${Math.min(100, (current / span) * 100)}%` }} />
        ) : null}
        {shownCues.map((cue) =>
          span > 0 ? (
            <span
              key={`${magicPass ?? "hot"}-${cue.slot}`}
              className="cue-flag"
              style={{
                left: `${Math.min(100, (cue.timeMs / 1000 / span) * 100)}%`,
                background: CUE_COLORS[cue.slot] ?? CUE_COLORS[0],
              }}
              title={`${PADS[cue.slot] ?? cue.slot} ${cue.name}`}
            >
              {PADS[cue.slot] ?? String(cue.slot)}
            </span>
          ) : null,
        )}
      </div>

      <div className="phrase-band" aria-label={t("crates.player.structureMap")}>
        {bands.map((band) => {
          const box = phraseBoxStyle(band.timeMs, band.endMs, span * 1000);
          if (!box) return null;
          return (
            <span
              key={`${band.role}-${band.timeMs}`}
              className="phrase-slice"
              style={{ ...box, background: ROLE_COLOR[band.role] }}
              title={t(ROLE_KEY[band.role])}
            >
              {t(ROLE_KEY[band.role])}
            </span>
          );
        })}
      </div>

      <div className="cue-tools">
        {onPrev ? (
          <button type="button" className="btn" onClick={onPrev} aria-label={t("deck.prev")}>
            ←
          </button>
        ) : null}
        <button type="button" className="btn primary" disabled={!src || audioError} onClick={togglePlay}>
          {playing ? t("deck.pause") : t("deck.play")}
        </button>
        {onNext ? (
          <button type="button" className="btn" onClick={onNext} aria-label={t("deck.next")}>
            →
          </button>
        ) : null}
        <button
          type="button"
          className="btn"
          aria-pressed={magicPass === "mix"}
          aria-label={t("crates.player.magic.mixAria")}
          title={t("crates.player.magicTip")}
          onClick={() => setMagicPass((value) => (value === "mix" ? null : "mix"))}
        >
          {t("library.stick.magicMix")}
        </button>
        <button
          type="button"
          className="btn"
          aria-pressed={magicPass === "out"}
          aria-label={t("crates.player.magic.outAria")}
          title={t("crates.player.magicTip")}
          onClick={() => setMagicPass((value) => (value === "out" ? null : "out"))}
        >
          {t("library.stick.magicOut")}
        </button>
        {magicPass ? (
          <>
            <button
              type="button"
              className="btn"
              aria-label={t("crates.player.magicOffsetEarlier")}
              title={t("crates.player.magicOffsetTip")}
              onClick={() => setOffset((value) => value - 4)}
            >
              −4
            </button>
            <span className="cue-offset" title={t("crates.player.magicOffsetTip")}>
              {t("deck.offset", { bars: offset > 0 ? `+${offset}` : String(offset) })}
            </span>
            <button
              type="button"
              className="btn"
              aria-label={t("crates.player.magicOffsetLater")}
              title={t("crates.player.magicOffsetTip")}
              onClick={() => setOffset((value) => value + 4)}
            >
              +4
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={saving || overlayCues.length === 0}
              title={t("deck.saveTip")}
              onClick={() => void save()}
            >
              {t("deck.save")}
            </button>
          </>
        ) : (
          <span className="cue-offset">{t("deck.pads")}</span>
        )}
      </div>

      {loading && !src && !audioError ? <p className="deck-note">{t("deck.loading")}</p> : null}
      {audioError ? <p className="deck-note">{t("deck.noAudio")}</p> : null}
      {noGrid ? <p className="deck-note">{t("deck.noGrid")}</p> : null}
      {noPhrases ? <p className="deck-note">{t("deck.noPhrases")}</p> : null}
      {note ? <p className="deck-note">{note}</p> : null}

      <div className="pad-row" aria-label={t("deck.pads")}>
        {PADS.split("").map((letter, slot) => {
          const cue = shownCues.find((item) => item.slot === slot);
          return (
            <button
              key={letter}
              type="button"
              className={["pad", cue ? "is-on" : ""].filter(Boolean).join(" ")}
              style={cue ? { background: CUE_COLORS[slot] ?? CUE_COLORS[0] } : undefined}
              disabled={!cue || !(span > 0)}
              onClick={() => {
                const audio = audioRef.current;
                if (!audio || !cue) return;
                audio.currentTime = cue.timeMs / 1000;
                setCurrent(audio.currentTime);
              }}
            >
              <strong>{letter}</strong>
              <span>{cue ? cue.name || formatClock(cue.timeMs / 1000) : t("deck.emptyPad")}</span>
            </button>
          );
        })}
      </div>

      {magicPass && overlay.length ? (
        <ol className="cue-legend">
          {overlay.map((cue) => (
            <li key={cue.slot}>
              <span style={{ background: CUE_COLORS[cue.slot] ?? CUE_COLORS[0] }}>{PADS[cue.slot]}</span>
              {t(magicCueMessageKey(cue.label))}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
