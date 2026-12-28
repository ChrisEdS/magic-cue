import assert from "node:assert/strict";
import test from "node:test";
import { readAnlzWaveform } from "./anlz-wave.ts";
import { beatTag, pmai } from "./testing/anlz-fixture.ts";

function ascii(value: string): Uint8Array {
  return Uint8Array.from(value, (char) => char.charCodeAt(0));
}

function tag(kind: string, header: number, fields: number[], payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(header + payload.length);
  const view = new DataView(out.buffer);
  out.set(ascii(kind), 0);
  view.setUint32(4, header, false);
  view.setUint32(8, out.length, false);
  fields.forEach((value, index) => {
    view.setUint32(12 + index * 4, value, false);
  });
  out.set(payload, header);
  return out;
}

function pwv4(entries: ReadonlyArray<readonly [number, number, number, number, number, number]>): Uint8Array {
  const payload = new Uint8Array(entries.length * 6);
  entries.forEach((entry, index) => {
    payload.set(entry, index * 6);
  });
  return tag("PWV4", 24, [6, entries.length, 0], payload);
}

function pwv6(entries: ReadonlyArray<readonly [number, number, number]>): Uint8Array {
  const payload = new Uint8Array(entries.length * 3);
  entries.forEach((entry, index) => {
    payload.set(entry, index * 3);
  });
  return tag("PWV6", 20, [3, entries.length], payload);
}

function pwv7(entries: ReadonlyArray<readonly [number, number, number]>, rate = 150): Uint8Array {
  const payload = new Uint8Array(entries.length * 3);
  entries.forEach((entry, index) => {
    payload.set(entry, index * 3);
  });
  return tag("PWV7", 24, [3, entries.length, rate << 16], payload);
}

function pwav(heights: readonly number[]): Uint8Array {
  return tag("PWAV", 20, [heights.length, 0x00010000], Uint8Array.from(heights));
}

function pwv3(heights: readonly number[], rate = 150): Uint8Array {
  return tag("PWV3", 24, [1, heights.length, rate << 16], Uint8Array.from(heights));
}

test("PWV4 preview maps low, mid and high onto the deck bands", () => {
  const wave = readAnlzWaveform({
    ext: pmai([
      pwv4([
        [10, 0, 0, 127, 0, 0],
        [20, 0, 0, 0, 64, 32],
      ]),
    ]),
  });
  assert.ok(wave);
  assert.equal(wave.bands.low.length, 2);
  assert.equal(wave.durationMs, 0);
  assert.equal(wave.bands.low[0], 1);
  assert.equal(wave.bands.mid[0], 0);
  assert.equal(wave.bands.high[0], 0);
  assert.equal(wave.bands.low[1], 0);
  assert.equal(wave.bands.mid[1], Math.fround(64 / 127));
  assert.equal(wave.bands.high[1], Math.fround(32 / 127));
});

test("PWV7 detail is preferred and keeps the 150 Hz duration", () => {
  const wave = readAnlzWaveform({
    twoEx: pmai([
      pwv7([
        [127, 0, 0],
        [0, 127, 0],
        [0, 0, 64],
      ]),
      pwv6([
        [10, 10, 10],
        [10, 10, 10],
      ]),
    ]),
    ext: pmai([
      pwv4([
        [10, 0, 0, 10, 10, 10],
        [10, 0, 0, 10, 10, 10],
      ]),
    ]),
  });
  assert.ok(wave);
  assert.equal(wave.bands.low.length, 3);
  assert.equal(wave.durationMs, 20);
  assert.equal(wave.bands.low[0], 1);
  assert.equal(wave.bands.mid[1], 1);
  assert.equal(wave.bands.high[2], Math.fround(64 / 127));
});

test("PWAV and PWV3 fill the bands when colour chunks are missing", () => {
  const preview = readAnlzWaveform({
    dat: pmai([pwav([0x1f, 0x10])]),
  });
  assert.ok(preview);
  assert.equal(preview.bands.low[0], 1);
  assert.equal(preview.bands.mid[1], Math.fround(16 / 31));
  assert.equal(preview.durationMs, 0);

  const detail = readAnlzWaveform({
    ext: pmai([pwv3([0xe0 | 31, 0xa0 | 8])]),
  });
  assert.ok(detail);
  assert.equal(detail.bands.high[0], 1);
  assert.equal(detail.bands.low[1], Math.fround(8 / 31));
  assert.equal(detail.durationMs, (2 / 150) * 1000);
});

test("missing waveform chunks return null", () => {
  assert.equal(readAnlzWaveform({ dat: pmai([beatTag()]) }), null);
  assert.equal(readAnlzWaveform({}), null);
  assert.equal(readAnlzWaveform({ dat: new Uint8Array(0) }), null);
});

test("a truncated PWV tag still yields the complete entries", () => {
  const file = pmai([
    pwv7([
      [127, 0, 0],
      [0, 127, 0],
      [0, 0, 127],
    ]),
  ]);
  const truncated = file.slice(0, file.length - 2);
  const wave = readAnlzWaveform({ twoEx: truncated });
  assert.ok(wave);
  assert.equal(wave.bands.low.length, 2);
  assert.equal(wave.bands.low[0], 1);
  assert.equal(wave.bands.mid[1], 1);
});

test("a silent PWV payload is treated as missing", () => {
  assert.equal(
    readAnlzWaveform({
      twoEx: pmai([
        pwv7([
          [0, 0, 0],
          [0, 0, 0],
        ]),
      ]),
    }),
    null,
  );
  assert.equal(
    readAnlzWaveform({
      ext: pmai([
        pwv4([
          [0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0],
        ]),
      ]),
    }),
    null,
  );
});
