import assert from "node:assert/strict";
import test from "node:test";
import { clearWaveformCache, forgetWaveform, loadWaveformBands } from "./waveform-load.ts";

class FakeAudioContext {
  state = "running";
  async resume() {
    this.state = "running";
  }
  async close() {
    this.state = "closed";
  }
  async decodeAudioData(bytes: ArrayBuffer) {
    if (bytes.byteLength < 4) throw new Error("decode");
    return {
      duration: 1,
      length: 4,
      sampleRate: 4,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array([0.1, 0.4, 0.2, 0.3]),
    };
  }
}

test("an empty audio file does not become a waveform", async () => {
  clearWaveformCache();
  const previous = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  try {
    const loaded = await loadWaveformBands("empty", async () => new ArrayBuffer(0));
    assert.equal(loaded, null);
  } finally {
    globalThis.AudioContext = previous;
    clearWaveformCache();
  }
});

test("a failed waveform read can be retried after the cache entry is dropped", async () => {
  clearWaveformCache();
  const previous = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  let reads = 0;
  try {
    const first = await loadWaveformBands("retry", async () => {
      reads += 1;
      throw new Error("offline");
    });
    assert.equal(first, null);
    forgetWaveform("retry");
    const second = await loadWaveformBands("retry", async () => {
      reads += 1;
      return new Uint8Array([1, 2, 3, 4]).buffer;
    });
    assert.ok(second);
    assert.equal(reads, 2);
    assert.ok((second?.bands.low.length ?? 0) > 0);
  } finally {
    globalThis.AudioContext = previous;
    clearWaveformCache();
  }
});

test("a damaged file stays empty instead of throwing into the player", async () => {
  clearWaveformCache();
  const previous = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  try {
    const loaded = await loadWaveformBands("bad", async () => new Uint8Array([1]).buffer);
    assert.equal(loaded, null);
  } finally {
    globalThis.AudioContext = previous;
    clearWaveformCache();
  }
});
