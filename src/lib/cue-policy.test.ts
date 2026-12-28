import assert from "node:assert/strict";
import test from "node:test";
import { beatsFromBpm } from "./anlz-cues.ts";
import {
  cueOffsetsPlausible,
  gateHandWrite,
  gateMagicWrite,
  MAGIC_PASS_RULES,
  shouldWriteMagic,
  validateHotCues,
} from "./cue-policy.ts";

const beats = beatsFromBpm(120, 32_000);

test("Mix is early section starts; Out is late section exits; Phase clears E-H", () => {
  assert.equal(MAGIC_PASS_RULES.mix.mixIn, "early");
  assert.equal(MAGIC_PASS_RULES.mix.body, "section-starts");
  assert.equal(MAGIC_PASS_RULES.out.mixIn, "late");
  assert.equal(MAGIC_PASS_RULES.out.body, "section-exits");
  assert.equal(MAGIC_PASS_RULES.phase.clearsEH, true);
});

test("skip leaves any existing A-H; replace always writes", () => {
  assert.equal(shouldWriteMagic([{ slot: 0, timeMs: 0, name: "A" }], "skip"), false);
  assert.equal(shouldWriteMagic([], "skip"), true);
  assert.equal(shouldWriteMagic([{ slot: 0, timeMs: 0, name: "A" }], "replace"), true);
});

test("invalid slots, duplicates, and times are rejected instead of dropped", () => {
  assert.equal(validateHotCues([{ slot: 9, timeMs: 0, name: "X" }]), "slot");
  assert.equal(
    validateHotCues([
      { slot: 0, timeMs: 0, name: "A" },
      { slot: 0, timeMs: 100, name: "B" },
    ]),
    "duplicate",
  );
  assert.equal(validateHotCues([{ slot: 0, timeMs: -1, name: "A" }]), "time");
  assert.equal(validateHotCues([{ slot: 0, timeMs: 10, name: "A", endMs: 5 }]), "end");
  assert.equal(validateHotCues([]), null);
});

test("Magic write needs grid and phrases; hand write may omit the grid", () => {
  const cues = [{ slot: 0, timeMs: 0, name: "A" }];
  assert.equal(gateMagicWrite({ beats: [], phrases: [{ name: "intro" }], cues }).ok, false);
  assert.equal(gateMagicWrite({ beats, phrases: [], cues }).ok, false);
  assert.equal(gateMagicWrite({ beats, phrases: [{ name: "intro" }], cues, durationMs: 32_000 }).ok, true);
  assert.equal(gateHandWrite({ cues, durationMs: 32_000 }).ok, true);
  assert.equal(gateHandWrite({ cues: [{ slot: 1, timeMs: 8000, name: "Mix" }], beats }).ok, true);
});

test("offsets past the track are refused", () => {
  assert.equal(cueOffsetsPlausible([{ slot: 0, timeMs: 90_000, name: "A" }], { durationMs: 32_000, beats }), false);
  assert.equal(cueOffsetsPlausible([{ slot: 0, timeMs: 0, name: "A" }], { durationMs: 32_000, beats }), true);
});
