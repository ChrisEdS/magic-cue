import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { inspectAnlz, hasHotCueTag } from "./anlz-inspect.ts";
import {
  corruptMagicFile,
  corruptTagLengthFile,
  declaredLongerFile,
  foreignVersionFile,
  noHotTagFile,
  truncatedAnalysisFile,
  truncatedHeaderFile,
  validAnalysisFile,
} from "./testing/anlz-fixture.ts";

const fixtureDir = path.join(import.meta.dirname, "testing", "fixtures");

function persist(name: string, data: Uint8Array): Uint8Array {
  mkdirSync(fixtureDir, { recursive: true });
  const file = path.join(fixtureDir, name);
  try {
    return new Uint8Array(readFileSync(file));
  } catch {
    writeFileSync(file, data);
    return data;
  }
}

test("a complete analysis file is writable", () => {
  const data = persist("valid.anlz", validAnalysisFile());
  const inspected = inspectAnlz(data);
  assert.equal(inspected.status, "ok");
  assert.equal(hasHotCueTag(data), true);
});

test("a truncated analysis file is not writable", () => {
  const data = persist("truncated.anlz", truncatedAnalysisFile());
  assert.equal(inspectAnlz(data).status, "truncated");
  assert.equal(inspectAnlz(truncatedHeaderFile()).status, "corrupt");
  assert.equal(inspectAnlz(declaredLongerFile()).status, "truncated");
});

test("a damaged analysis file is corrupt", () => {
  assert.equal(inspectAnlz(persist("corrupt-magic.anlz", corruptMagicFile())).status, "corrupt");
  assert.equal(inspectAnlz(persist("corrupt-tag.anlz", corruptTagLengthFile())).status, "corrupt");
});

test("a foreign PMAI header without tags is unsupported", () => {
  assert.equal(inspectAnlz(persist("foreign.anlz", foreignVersionFile())).status, "unsupported");
});

test("a file without a hot-cue tag is readable but has no pad section", () => {
  const data = persist("no-hot.anlz", noHotTagFile());
  assert.equal(inspectAnlz(data).status, "ok");
  assert.equal(hasHotCueTag(data), false);
});
