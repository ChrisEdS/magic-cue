/** Synthetic PMAI fixtures that match the on-stick ANLZ layout. */

function ascii(value: string): Uint8Array {
  return Uint8Array.from(value, (char) => char.charCodeAt(0));
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function emptyTag(kind: string, header: number, type: number): Uint8Array {
  const tag = new Uint8Array(header);
  const view = new DataView(tag.buffer);
  tag.set(ascii(kind), 0);
  view.setUint32(4, header, false);
  view.setUint32(8, header, false);
  view.setUint32(12, type, false);
  view.setUint32(16, 0, false);
  if (header >= 24) view.setUint32(20, 0xffffffff, false);
  return tag;
}

export function pmai(tags: Uint8Array[], header = 28): Uint8Array {
  const body = concat(tags);
  const out = new Uint8Array(header + body.length);
  const view = new DataView(out.buffer);
  out.set(ascii("PMAI"), 0);
  view.setUint32(4, header, false);
  view.setUint32(8, out.length, false);
  out.set(body, header);
  return out;
}

export function beatTag(times: readonly number[] = [0, 500, 1000, 1500]): Uint8Array {
  const beats = new Uint8Array(24 + times.length * 8);
  const view = new DataView(beats.buffer);
  beats.set(ascii("PQTZ"), 0);
  view.setUint32(4, 0x18, false);
  view.setUint32(8, beats.length, false);
  view.setUint32(20, times.length, false);
  times.forEach((timeMs, index) => {
    const offset = 24 + index * 8;
    view.setUint16(offset, (index % 4) + 1, false);
    view.setUint32(offset + 4, timeMs, false);
  });
  return beats;
}

export function validAnalysisFile(): Uint8Array {
  return pmai([beatTag(), emptyTag("PCOB", 24, 1), emptyTag("PCO2", 20, 1)]);
}

export function truncatedAnalysisFile(): Uint8Array {
  const file = validAnalysisFile();
  return file.slice(0, file.length - 10);
}

export function truncatedHeaderFile(): Uint8Array {
  return validAnalysisFile().slice(0, 16);
}

export function corruptMagicFile(): Uint8Array {
  const file = validAnalysisFile();
  file[0] = 0x00;
  return file;
}

export function corruptTagLengthFile(): Uint8Array {
  const file = validAnalysisFile();
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  view.setUint32(28 + 8, 4, false);
  return file;
}

export function foreignVersionFile(): Uint8Array {
  return pmai([], 40);
}

export function declaredLongerFile(): Uint8Array {
  const file = validAnalysisFile();
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  view.setUint32(8, file.length + 64, false);
  return file;
}

export function noHotTagFile(): Uint8Array {
  return pmai([beatTag(), emptyTag("PWAV", 20, 0)]);
}
