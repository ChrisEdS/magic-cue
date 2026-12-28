import type { WaveformBands } from "@/lib/waveform";

/**
 * rekordbox stores the player waveform in ANLZ, not in the audio file.
 * Detail chunks use 150 columns per second. Preview chunks stay fixed-size.
 */
const DETAIL_HZ = 150;

export type AnlzWaveform = {
  bands: WaveformBands;
  durationMs: number;
};

type Tag = {
  kind: string;
  offset: number;
  length: number;
  header: number;
};

function kindAt(data: Uint8Array, offset: number): string {
  return String.fromCharCode(data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0, data[offset + 3] ?? 0);
}

function viewOf(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

function listTags(data: Uint8Array): Tag[] {
  if (data.length < 28 || kindAt(data, 0) !== "PMAI") return [];
  const view = viewOf(data);
  const header = view.getUint32(4, false);
  if (header < 12 || header > data.length) return [];
  const tags: Tag[] = [];
  let offset = header;
  while (offset + 12 <= data.length) {
    const length = view.getUint32(offset + 8, false);
    const tagHeader = view.getUint32(offset + 4, false);
    if (length < 12 || tagHeader < 12) break;
    const available = Math.min(length, data.length - offset);
    tags.push({
      kind: kindAt(data, offset),
      offset,
      length: available,
      header: Math.min(tagHeader, available),
    });
    if (offset + length > data.length) break;
    offset += length;
  }
  return tags;
}

function payloadOf(data: Uint8Array, tag: Tag): Uint8Array {
  const start = tag.offset + tag.header;
  const end = tag.offset + tag.length;
  if (start >= end) return new Uint8Array(0);
  return data.subarray(start, end);
}

function declaredCount(data: Uint8Array, tag: Tag): number {
  if (tag.header < 16) return 0;
  // PWAV and PWV2 store the entry count immediately after the length.
  const at = tag.kind === "PWAV" || tag.kind === "PWV2" ? 12 : 16;
  if (tag.header < at + 4) return 0;
  return viewOf(data).getUint32(tag.offset + at, false);
}

function tagRate(data: Uint8Array, tag: Tag): number {
  if (tag.header < 24) return DETAIL_HZ;
  const packed = viewOf(data).getUint32(tag.offset + 20, false);
  const rate = packed >>> 16;
  return rate > 0 ? rate : DETAIL_HZ;
}

function entryCount(data: Uint8Array, tag: Tag, stride: number): number {
  const available = Math.floor(payloadOf(data, tag).length / stride);
  const declared = declaredCount(data, tag);
  if (declared > 0) return Math.min(declared, available);
  return available;
}

function bandsOf(count: number): WaveformBands {
  return {
    low: new Float32Array(count),
    mid: new Float32Array(count),
    high: new Float32Array(count),
  };
}

function loud(bands: WaveformBands): boolean {
  for (let index = 0; index < bands.low.length; index += 1) {
    if ((bands.low[index] ?? 0) > 0 || (bands.mid[index] ?? 0) > 0 || (bands.high[index] ?? 0) > 0) {
      return true;
    }
  }
  return false;
}

function finish(bands: WaveformBands, durationMs: number): AnlzWaveform | null {
  if (!bands.low.length || !loud(bands)) return null;
  return { bands, durationMs: durationMs > 0 ? durationMs : 0 };
}

function threeBand(data: Uint8Array, tag: Tag): WaveformBands | null {
  const payload = payloadOf(data, tag);
  const count = entryCount(data, tag, 3);
  if (count < 1) return null;
  const bands = bandsOf(count);
  for (let index = 0; index < count; index += 1) {
    const at = index * 3;
    bands.low[index] = Math.min(1, (payload[at] ?? 0) / 127);
    bands.mid[index] = Math.min(1, (payload[at + 1] ?? 0) / 127);
    bands.high[index] = Math.min(1, (payload[at + 2] ?? 0) / 127);
  }
  return bands;
}

/** PWV4 stores height, two shade lanes, then low, mid and high. */
function previewColour(data: Uint8Array, tag: Tag): WaveformBands | null {
  const payload = payloadOf(data, tag);
  const count = entryCount(data, tag, 6);
  if (count < 1) return null;
  const bands = bandsOf(count);
  for (let index = 0; index < count; index += 1) {
    const at = index * 6;
    const height = Math.min(1, (payload[at] ?? 0) / 127);
    const low = Math.min(1, (payload[at + 3] ?? 0) / 127);
    const mid = Math.min(1, (payload[at + 4] ?? 0) / 127);
    const high = Math.min(1, (payload[at + 5] ?? 0) / 127);
    if (low > 0 || mid > 0 || high > 0) {
      bands.low[index] = low;
      bands.mid[index] = mid;
      bands.high[index] = high;
    } else {
      bands.low[index] = height;
      bands.mid[index] = height;
      bands.high[index] = height;
    }
  }
  return bands;
}

/** PWV5 packs RGB and a 5-bit height into one big-endian word. */
function colourDetail(data: Uint8Array, tag: Tag): WaveformBands | null {
  const payload = payloadOf(data, tag);
  const count = entryCount(data, tag, 2);
  if (count < 1) return null;
  const bands = bandsOf(count);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  for (let index = 0; index < count; index += 1) {
    const word = view.getUint16(index * 2, false);
    const height = ((word >> 2) & 31) / 31;
    const red = ((word >> 13) & 7) / 7;
    const green = ((word >> 10) & 7) / 7;
    const blue = ((word >> 7) & 7) / 7;
    if (red > 0 || green > 0 || blue > 0) {
      bands.low[index] = height * red;
      bands.mid[index] = height * green;
      bands.high[index] = height * blue;
    } else {
      bands.low[index] = height;
      bands.mid[index] = height;
      bands.high[index] = height;
    }
  }
  return bands;
}

/** PWAV, PWV2 and PWV3 keep the height in the low 5 bits. */
function monoHeight(data: Uint8Array, tag: Tag): WaveformBands | null {
  const payload = payloadOf(data, tag);
  const count = entryCount(data, tag, 1);
  if (count < 1) return null;
  const bands = bandsOf(count);
  for (let index = 0; index < count; index += 1) {
    const height = ((payload[index] ?? 0) & 0x1f) / 31;
    bands.low[index] = height;
    bands.mid[index] = height;
    bands.high[index] = height;
  }
  return bands;
}

function fromTag(
  data: Uint8Array,
  tag: Tag,
  read: (data: Uint8Array, tag: Tag) => WaveformBands | null,
  timed: boolean,
): AnlzWaveform | null {
  const bands = read(data, tag);
  if (!bands) return null;
  const durationMs = timed ? (bands.low.length / tagRate(data, tag)) * 1000 : 0;
  return finish(bands, durationMs);
}

function firstWave(
  data: Uint8Array | null | undefined,
  order: readonly { kind: string; read: (data: Uint8Array, tag: Tag) => WaveformBands | null; timed: boolean }[],
): AnlzWaveform | null {
  if (!data?.length) return null;
  const tags = listTags(data);
  for (const want of order) {
    const tag = tags.find((item) => item.kind === want.kind);
    if (!tag) continue;
    const wave = fromTag(data, tag, want.read, want.timed);
    if (wave) return wave;
  }
  return null;
}

const DETAIL_ORDER = [
  { kind: "PWV7", read: threeBand, timed: true },
  { kind: "PWV5", read: colourDetail, timed: true },
  { kind: "PWV3", read: monoHeight, timed: true },
] as const;

const PREVIEW_ORDER = [
  { kind: "PWV6", read: threeBand, timed: false },
  { kind: "PWV4", read: previewColour, timed: false },
  { kind: "PWAV", read: monoHeight, timed: false },
  { kind: "PWV2", read: monoHeight, timed: false },
] as const;

/**
 * Prefer the 3-band detail already written for the CDJ.
 * Fall back to colour detail, mono detail, then the preview strips.
 */
export function readAnlzWaveform(files: {
  twoEx?: Uint8Array | null;
  ext?: Uint8Array | null;
  dat?: Uint8Array | null;
}): AnlzWaveform | null {
  return (
    firstWave(files.twoEx, DETAIL_ORDER) ??
    firstWave(files.ext, DETAIL_ORDER) ??
    firstWave(files.twoEx, PREVIEW_ORDER) ??
    firstWave(files.ext, PREVIEW_ORDER) ??
    firstWave(files.dat, PREVIEW_ORDER)
  );
}
