import assert from "node:assert/strict";
import test from "node:test";
import { LEARNED_MAGIC_STORAGE_KEY } from "./storage-keys.ts";
import {
  getLearnedMagicCount,
  getLearnedMagicRules,
  parseLearnedMagicStored,
  setLearnedMagicRules,
  subscribeLearnedMagic,
} from "./magic-preset-store.ts";

test("learned Magic rules notify subscribers and clear", () => {
  const rules = [{ pad: 0, kind: "section" as const, role: "intro" as const, occurrence: 1, offsetBars: 0 }];
  let ticks = 0;
  const stop = subscribeLearnedMagic(() => {
    ticks += 1;
  });
  setLearnedMagicRules(rules, 3);
  assert.equal(getLearnedMagicCount(), 3);
  assert.equal(getLearnedMagicRules()?.[0]?.pad, 0);
  setLearnedMagicRules(null);
  assert.equal(getLearnedMagicRules(), null);
  assert.equal(getLearnedMagicCount(), 0);
  assert.equal(ticks, 2);
  stop();
});

test("parseLearnedMagicStored round-trips JSON without localStorage", () => {
  const rules = [{ pad: 1, kind: "section" as const, role: "chorus" as const, occurrence: 1, offsetBars: -4 }];
  const stored = parseLearnedMagicStored(JSON.stringify({ rules, tracks: 4 }));
  assert.deepEqual(stored, { rules, tracks: 4 });
  assert.equal(parseLearnedMagicStored(null), null);
  assert.equal(parseLearnedMagicStored("{"), null);
  assert.equal(parseLearnedMagicStored(JSON.stringify({ rules: [], tracks: 2 })), null);
});

test("setLearnedMagicRules persists JSON and clears storage", () => {
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
      removeItem: (key: string) => {
        memory.delete(key);
      },
    },
  });
  const rules = [{ pad: 0, kind: "section" as const, role: "intro" as const, occurrence: 1, offsetBars: 0 }];
  setLearnedMagicRules(rules, 2);
  assert.deepEqual(parseLearnedMagicStored(memory.get(LEARNED_MAGIC_STORAGE_KEY) ?? null), {
    rules,
    tracks: 2,
  });
  setLearnedMagicRules(null);
  assert.equal(memory.has(LEARNED_MAGIC_STORAGE_KEY), false);
});
