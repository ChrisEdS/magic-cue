import { LocalizedError } from "@/lib/i18n/error";
import { parseRekordboxPdbAsync } from "@/lib/rekordbox-pdb-parse";
import type { PdbLibrary, PdbTrack } from "@/lib/rekordbox-pdb";
import { readBlobBuffer } from "@/lib/stick-busy";

export type StickTrack = {
  id: string;
  title: string;
  artist: string;
  album: string;
  bpm: string;
  keyRaw: string;
  keyCamelot: string;
  durationMs: number;
  comment: string;
  filePath: string;
  /** True after ANLZ was read and A–H exist. False after a read found none. */
  hasCues?: boolean;
  artworkPath?: string;
  rating?: number;
  color?: number;
  genre?: string;
};

export type RekordboxStickSet = {
  id: string;
  name: string;
  path: string;
  kind: "playlist" | "history";
  missing: number;
  tracks: StickTrack[];
};

export type RekordboxStickRead = {
  label: string;
  sets: RekordboxStickSet[];
  library: StickTrack[];
};

function toStickTrack(track: PdbTrack): StickTrack {
  return {
    id: String(track.id),
    title: track.title,
    artist: track.artist,
    album: track.album,
    bpm: track.bpm,
    keyRaw: track.key,
    keyCamelot: "",
    durationMs: track.durationMs,
    comment: track.comment,
    filePath: track.filePath,
    artworkPath: track.artworkPath,
    rating: track.rating,
    color: track.color,
    genre: track.genre,
  };
}

function setsFromPdb(library: PdbLibrary): RekordboxStickSet[] {
  const byId = new Map(library.tracks.map((track) => [track.id, track]));
  return library.playlists.map((playlist) => {
    let missing = 0;
    const tracks: StickTrack[] = [];
    for (const id of playlist.trackIds) {
      const track = byId.get(id);
      if (!track) {
        missing += 1;
        continue;
      }
      tracks.push(toStickTrack(track));
    }
    return {
      id: `${playlist.kind}:${playlist.id}`,
      name: playlist.name,
      path: playlist.path,
      kind: playlist.kind,
      missing,
      tracks,
    };
  });
}

/** Playlists and the track index from an already-parsed export.pdb. */
export function stickReadFromPdb(library: PdbLibrary, label: string): RekordboxStickRead {
  return {
    label,
    sets: setsFromPdb(library),
    library: library.tracks.map(toStickTrack),
  };
}

function findFile(files: File[], match: (path: string) => boolean): File | null {
  for (const file of files) {
    const path = (file.webkitRelativePath || file.name).replaceAll("\\", "/").toLowerCase();
    if (match(path)) return file;
  }
  return null;
}

function displayPath(file: File): string {
  return (file.webkitRelativePath || file.name).replaceAll("\\", "/");
}

export async function readRekordboxStick(files: File[]): Promise<RekordboxStickRead> {
  const pdb =
    findFile(files, (path) => path.endsWith("pioneer/rekordbox/export.pdb")) ??
    findFile(files, (path) => path.endsWith("/export.pdb") || path === "export.pdb") ??
    findFile(files, (path) => path.endsWith(".pdb"));
  if (pdb) {
    const buffer = await readBlobBuffer(pdb);
    return stickReadFromPdb(await parseRekordboxPdbAsync(buffer), displayPath(pdb));
  }

  throw new LocalizedError(
    "exports.stick.notFound",
    undefined,
    "Kein Rekordbox-Stick erkannt. Den Stick-Ordner wählen oder PIONEER/rekordbox/export.pdb.",
  );
}
