import assert from "node:assert/strict";
import test from "node:test";
import {
  WAVE_ZOOM_MAX,
  WAVE_ZOOM_MIN,
  boxInWindow,
  followWindow,
  fractionFromRatio,
  fractionOfTime,
  timeFromFraction,
  trackLead,
  waveformWindow,
  cueFlagShift,
  windowRatio,
  zoomAround,
} from "./waveform.ts";

test("zoom 1 shows the whole track plus the lead before time 0", () => {
  const win = waveformWindow(1, 0, 0.2);
  assert.equal(win.start, -0.2);
  assert.equal(win.span, 1.2);
});

test("a closer zoom keeps the lead reachable and does not run past the end", () => {
  const win = waveformWindow(4, 0.1, 0.2);
  assert.equal(win.span, 0.25);
  assert.ok(win.start >= -0.2);
  assert.ok(win.start + win.span <= 1 + 1e-9);
});

test("zoom around a point in the lead keeps a negative start", () => {
  const next = zoomAround(-0.2, 1, 0.1, 4, 0.2);
  assert.equal(next.zoom, 4);
  assert.ok(next.start < 0);
  assert.ok(next.start >= -0.2);
});

test("zoom around the pointer keeps that time under the same ratio", () => {
  const pad = 0.15;
  const start = 0.2;
  const zoom = 4;
  const anchor = 0.4;
  const current = waveformWindow(zoom, start, pad);
  const time = current.start + anchor * current.span;
  const next = zoomAround(start, zoom, anchor, 8, pad);
  const window = waveformWindow(next.zoom, next.start, pad);
  assert.equal(next.zoom, 8);
  assert.ok(Math.abs(window.start + anchor * window.span - time) < 1e-9);
});

test("zoom out to 1 returns the full lead window", () => {
  const next = zoomAround(0.4, 8, 0.5, 1, 0.2);
  assert.equal(next.zoom, WAVE_ZOOM_MIN);
  assert.equal(next.start, -0.2);
});

test("zoom stays inside the allowed range", () => {
  const high = zoomAround(0, 64, 0.5, 10_000, 0);
  assert.equal(high.zoom, WAVE_ZOOM_MAX);
  const low = zoomAround(0, 2, 0.5, 0.01, 0);
  assert.equal(low.zoom, WAVE_ZOOM_MIN);
});

test("a cue letter stays inside the lane at the start and the end", () => {
  assert.equal(cueFlagShift(0), "0");
  assert.equal(cueFlagShift(0.01), "0");
  assert.equal(cueFlagShift(0.5), "-50%");
  assert.equal(cueFlagShift(0.99), "-100%");
  assert.equal(cueFlagShift(1), "-100%");
});

test("a missing duration does not invent a cue position", () => {
  assert.equal(fractionOfTime(12, 0), 0);
  assert.equal(fractionOfTime(Number.NaN, 120), 0);
});

test("window mapping converts time to a ratio and back", () => {
  const win = { start: 0.25, span: 0.5 };
  assert.equal(fractionOfTime(30, 120), 0.25);
  assert.equal(timeFromFraction(0.5, 120), 60);
  assert.equal(windowRatio(0.5, win), 0.5);
  assert.equal(fractionFromRatio(0.5, win), 0.5);
});

test("a box clipped to the window stays inside 0–100%", () => {
  assert.deepEqual(boxInWindow(0.2, 0.6, { start: 0.3, span: 0.4 }), {
    left: "0%",
    width: "75%",
  });
  assert.equal(boxInWindow(0, 0.1, { start: 0.5, span: 0.2 }), null);
});

test("follow keeps the playhead inside a zoomed window", () => {
  const start = followWindow(0.8, 4, 0);
  const win = waveformWindow(4, start, 0);
  assert.ok(0.8 >= win.start - 1e-9);
  assert.ok(0.8 <= win.start + win.span + 1e-9);
});

test("track lead is three bars before the first downbeat", () => {
  const beats = [
    { timeMs: 2000, beat: 1 },
    { timeMs: 4000, beat: 1 },
  ];
  const lead = trackLead(beats, "120");
  assert.equal(lead.first, 2);
  assert.equal(lead.pad, 4);
});
