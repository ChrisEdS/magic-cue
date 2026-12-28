/**
 * Strict PMAI inspection for ANLZ files.
 * Reads may still diagnose a truncated grid; writes require a complete file.
 */

export type AnlzInspectOk = {
  status: "ok";
  header: number;
  declaredLength: number;
  tags: readonly { kind: string; offset: number; length: number }[];
};

export type AnlzInspectFail = {
  status: "truncated" | "corrupt" | "unsupported";
  reason: string;
};

export type AnlzInspect = AnlzInspectOk | AnlzInspectFail;

function kindAt(data: Uint8Array, offset: number): string {
  return String.fromCharCode(data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0, data[offset + 3] ?? 0);
}

function viewOf(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

function asciiKind(kind: string): boolean {
  return /^[\x20-\x7e]{4}$/.test(kind);
}

/**
 * Walk a complete PMAI file. A tag that runs past EOF is truncated.
 * A broken chain, bad magic, or impossible header is corrupt.
 * A PMAI whose header is neither the classic 28 nor a later documented size
 * that still walks as tags is unsupported when the first tag cannot be read.
 */
export function inspectAnlz(data: Uint8Array): AnlzInspect {
  if (data.length < 28) {
    return { status: "corrupt", reason: "too-small" };
  }
  if (kindAt(data, 0) !== "PMAI") {
    return { status: "corrupt", reason: "magic" };
  }
  const view = viewOf(data);
  const header = view.getUint32(4, false);
  const declaredLength = view.getUint32(8, false);
  if (header < 12 || header > data.length) {
    return { status: "corrupt", reason: "header" };
  }
  if (declaredLength > data.length) {
    return { status: "truncated", reason: "declared-length" };
  }
  if (declaredLength !== 0 && declaredLength < 28) {
    return { status: "corrupt", reason: "declared-length" };
  }

  const tags: { kind: string; offset: number; length: number }[] = [];
  let offset = header;
  let steps = 0;
  while (offset + 12 <= data.length) {
    steps += 1;
    if (steps > 256) return { status: "corrupt", reason: "tag-loop" };
    const kind = kindAt(data, offset);
    const length = view.getUint32(offset + 8, false);
    if (!asciiKind(kind)) return { status: "corrupt", reason: "tag-kind" };
    if (length < 12) return { status: "corrupt", reason: "tag-length" };
    if (offset + length > data.length) {
      return { status: "truncated", reason: "tag-eof" };
    }
    tags.push({ kind, offset, length });
    offset += length;
  }
  if (offset !== data.length && data.length - offset >= 12) {
    return { status: "corrupt", reason: "trailing" };
  }
  if (header !== 28 && tags.length === 0) {
    return { status: "unsupported", reason: "header-layout" };
  }
  return { status: "ok", header, declaredLength, tags };
}

export function anlzWritable(data: Uint8Array): boolean {
  return inspectAnlz(data).status === "ok";
}

export function hasHotCueTag(data: Uint8Array): boolean {
  const inspected = inspectAnlz(data);
  if (inspected.status !== "ok") return false;
  const view = viewOf(data);
  return inspected.tags.some((tag) => {
    if (tag.kind !== "PCOB" && tag.kind !== "PCO2") return false;
    if (tag.length < 16) return false;
    return view.getUint32(tag.offset + 12, false) === 1;
  });
}
