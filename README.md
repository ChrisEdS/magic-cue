# Magic Cue

Lokale Next.js-App für **rekordbox-USB-Sticks**. Sie liest Phrasen und Beatgrids, die rekordbox schon in den ANLZ-Dateien abgelegt hat, und schreibt Hot Cues zurück auf den Stick.

Local Next.js app for **rekordbox USB sticks**. It reads phrases and beat grids already stored in ANLZ files, then writes hot cues back onto the stick.

Kein generisches DJ-Programm. Die CDJ sieht die Cues erst nach **Sichern**.

Not a generic DJ app. The CDJ sees the cues only after **Save**.

## Deck

- **Hand** (Standard): die Pads, die schon auf dem Stick liegen.
- **Phase**: A–D = Start, Mix-in, Drop, Outro. E–H bleiben zu.
- **Mix**: Mix-in und Abschnitte auf A–H. Früher Einstieg.
- **Out**: späterer Mix und Abschnittsenden auf A–H.

Die Phasenleiste zeigt Rolle und Takte. Klick springt dorthin, Shift+Klick setzt ein Pad. Leichte Beatgrid-Striche liegen über der Leiste. Waveform: Zoom (Mausrad oder +/−), Follow, Quantize (Taste Q).

Klick auf ein Pad, Taste **1–8** oder ein Flag ohne Ziehen startet die Wiedergabe an diesem Cue. Ziehen verschiebt den Cue. Shift oder Rechtsklick löscht.

CUEPRINT-Tooltips an Pads, Modi und Aktionen. Sprache **DE / EN** oben rechts.

## Bibliothek

Stick über die gemounteten Pioneer-Volumes (Mac, lokaler Server) oder über den Ordner-Dialog (Chrome/Edge: ganzer Stick oder `PIONEER`, nicht einen Musik-Unterordner).

Filter: Name, Playlists/History, Cue-Stand (alle / ohne Cues / fertig).

Batch **Fehlend** oder **Ersetzen**, jeweils Phase / Mix / Out:

- gefilterte Bibliotheksansicht (jeder Titel nur einmal)
- Playlist-Zeile
- offene Playlist, inklusive Titelauswahl

Ohne Phrasen in der rekordbox-Analyse schreibt Magic Cue nichts.

## Start

```bash
npm install
npm run dev
```

Dann [http://127.0.0.1:4328](http://127.0.0.1:4328). Produktion lokal: `npm run build` und `npm start` (gleicher Host und Port).

## Desktop

Die Release-Assets sind der Desktop-Client: Electron-Hülle um denselben lokalen Server (Port 4328), damit Pioneer-Volumes, Auswerfen und Reparieren ohne Browser-Ordnerdialog gehen.

macOS (Apple Silicon): am einfachsten `MagicCue-<version>-mac-arm64.zip` von [Releases](https://github.com/ChrisEdS/magic-cue/releases) — entpacken und `Magic Cue.app` nach `/Applications` kopieren. Prefer the ZIP: unzip, then copy the app to Applications. Die `.dmg` ist dasselbe: **zuerst nach Programme kopieren**, nicht von der Disk-Image starten.

Ohne Developer ID und ohne Notarisierung. Nach einem Chrome-/GitHub-Download kann Gatekeeper die App als beschädigt blockieren (vor allem direkt von der DMG). Dann, nachdem die App in Programme liegt:

```bash
xattr -cr "/Applications/Magic Cue.app"
codesign --force --deep --sign - "/Applications/Magic Cue.app"
```

`xattr` auf der nur-lesbaren DMG schlägt fehl. Do not run those commands on the app while it is still on the disk image.

Windows-Installer und Linux-AppImage entstehen auf dem jeweiligen System:

```bash
cd desktop
npm install
npm run dist
```

`npm run desktop:pack` im Repo-Root macht dasselbe. Die Pakete sind unsigniert, bis ein Developer-ID- bzw. Windows-Zertifikat an electron-builder übergeben wird.

## Schreiben

**Sichern** schreibt Hot Cues A–H in die ANLZ-Dateien. Vorher kopiert Magic Cue das Original nach `MagicCue-Backup/` auf dem Stick.

## Nicht in dieser Version

Memory Cues, Loop Cues, Beatgrid-Reparatur, Undo, Playlist-Learn-UI.

## Tests

```bash
npx tsc --noEmit
npm test
```
