import assert from "node:assert/strict";
import test from "node:test";
import { readAnlzHotCues, writeAnlzHotCues } from "./anlz-cues.ts";
import { BACKUP_DIR } from "./brand.ts";
import type { DirLike, FileLike } from "./rekordbox-stick-write.ts";
import { readStickHotCues, restoreStickHotCues, saveStickHotCues } from "./stick-cues.ts";
import { validAnalysisFile } from "./testing/anlz-fixture.ts";

class MemoryFile implements FileLike {
  name: string;
  data: Uint8Array;
  constructor(name: string, data: Uint8Array) {
    this.name = name;
    this.data = data;
  }
  async getFile() {
    const copy = this.data.slice();
    return {
      size: copy.length,
      arrayBuffer: async () => copy.buffer as ArrayBuffer,
      slice(start: number, end?: number) {
        const part = copy.slice(start, end ?? copy.length);
        return { arrayBuffer: async () => part.buffer as ArrayBuffer };
      },
    };
  }
  async createWritable() {
    let pending: Uint8Array | null = null;
    return {
      write: async (data: ArrayBuffer | Uint8Array) => {
        pending = new Uint8Array(data).slice();
      },
      close: async () => {
        if (pending) this.data = pending;
      },
      abort: async () => undefined,
    };
  }
}

class MemoryDir implements DirLike {
  dirs = new Map<string, MemoryDir>();
  files = new Map<string, MemoryFile>();
  name: string;
  constructor(name: string) {
    this.name = name;
  }
  async *keys(): AsyncIterable<string> {
    for (const name of [...this.dirs.keys(), ...this.files.keys()]) yield name;
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    let dir = this.dirs.get(name);
    if (!dir && options?.create) {
      dir = new MemoryDir(name);
      this.dirs.set(name, dir);
    }
    if (!dir) throw new Error(`missing ${name}`);
    return dir;
  }
  async getFileHandle(name: string, options?: { create?: boolean }) {
    let file = this.files.get(name);
    if (!file && options?.create) {
      file = new MemoryFile(name, new Uint8Array());
      this.files.set(name, file);
    }
    if (!file) throw new Error(`missing ${name}`);
    return file;
  }
}

function stickWith(dat: MemoryFile): MemoryDir {
  const root = new MemoryDir("STICK");
  const pioneer = new MemoryDir("PIONEER");
  const library = new MemoryDir("USBANLZ");
  const group = new MemoryDir("P045");
  const track = new MemoryDir("0001506B");
  track.files.set(dat.name, dat);
  group.dirs.set(track.name, track);
  library.dirs.set(group.name, group);
  pioneer.dirs.set(library.name, library);
  root.dirs.set(pioneer.name, pioneer);
  return root;
}

test("scan to cue to backup to write to verify to restore keeps the stick consistent", async () => {
  const original = validAnalysisFile();
  const dat = new MemoryFile("ANLZ0000.DAT", original.slice());
  const root = stickWith(dat);
  const before = await readStickHotCues(root, 0x1506b);
  assert.deepEqual(before, []);

  const cues = [
    { slot: 0, timeMs: 0, name: "Start" },
    { slot: 1, timeMs: 500, name: "Mix" },
  ];
  assert.equal(await saveStickHotCues(root, 0x1506b, cues), "written");
  const backup = root.dirs.get(BACKUP_DIR)?.files.get("ANLZ-0001506B.DAT");
  assert.ok(backup);
  assert.deepEqual([...backup.data], [...original]);

  const written = await readStickHotCues(root, 0x1506b);
  assert.equal(written?.[0]?.timeMs, 0);
  assert.equal(written?.[1]?.name, "Mix");
  const roundTrip = writeAnlzHotCues(dat.data, cues);
  assert.equal(roundTrip.wrote, true);
  assert.deepEqual(readAnlzHotCues(dat.data), readAnlzHotCues(roundTrip.bytes));

  assert.equal(await restoreStickHotCues(root, 0x1506b), "restored");
  assert.deepEqual([...dat.data], [...original]);
  assert.deepEqual(await readStickHotCues(root, 0x1506b), before);
});
