# Magic Cue

Lokale App für rekordbox-USB-Sticks: sie liest Phrasen und Beatgrids aus den ANLZ-Dateien und schreibt Hot Cues A–H zurück auf den Stick.

[![Version](https://img.shields.io/badge/version-0.2.13-blue)](https://github.com/ChrisEdS/magic-cue)
[![License](https://img.shields.io/badge/license-MIT-green)](https://opensource.org/licenses/MIT)
[![Build](https://img.shields.io/badge/build-TODO-lightgrey)](#)

Aktuelle Version im Repo: `0.2.13`. Das neueste GitHub-Release ist `0.2.13`. Eine `LICENSE`-Datei liegt nicht im Repo; `package.json` nennt MIT. CI-Badges: `[TODO]`.

## Features

- **Stick lesen:** Playlists, History, Waveform, Phrasen und Beatgrid aus `PIONEER/rekordbox/export.pdb` und den ANLZ-Dateien. Die Waveform kommt zuerst aus den PWV-Daten auf dem Stick.
- **Hot Cues setzen:** Hand, Phase (A–D), Mix, Out und eine gelernte Karte; ohne Phrasen in der Analyse schreibt Magic Cue nichts.
- **Beatgrid ändern:** GRID öffnet Schieben, Beat 1, Snap, Tempo halbieren/verdoppeln und Zurücksetzen. Die Änderung bleibt in der Sitzung, bis **Sichern**. Analyse aus der Audiodatei ist nicht enthalten.
- **Sicher schreiben:** **Sichern** bzw. **Sitzung schreiben** legt zuerst `MagicCue-Backup/` an; der CDJ sieht die Cues erst danach.
- **Bibliothek im Batch:** Filter nach Name, Playlist/History und Cue-Stand; Fehlend oder Ersetzen für Phase, Mix, Out und Lern.
- **Desktop auf dem Mac:** gemountete Pioneer-Volumes, Auswerfen und Reparieren ohne Browser-Ordnerdialog.

## Voraussetzungen

**Aus dem Quellcode**

- Node.js `>=20.9.0` (Vorgabe von Next.js `16.4.6`; im Repo ist keine eigene Node-Version festgeschrieben)
- npm (Lockfile-Version 3)
- rekordbox-USB-Stick mit analysierten Titeln (`PIONEER/rekordbox/export.pdb` oder `.PIONEER/rekordbox/export.pdb`)
- Zum Schreiben: rekordbox geschlossen, Schreibrecht auf dem Stick, freier Platz für das Backup

**Browser-Modus**

- Chrome oder Edge mit File System Access (`showDirectoryPicker`)
- Seite nur über `http://127.0.0.1:4328` oder `http://localhost:4328`

**Desktop-Client**

- Fertige Releases: macOS Apple Silicon (`MagicCue-<version>-mac-arm64.zip` bzw. `.dmg`)
- Pakete selbst bauen: macOS, Windows oder Linux auf dem jeweiligen System; `desktop/package.json` zieht Electron `^39.2.7` und electron-builder `^26.0.12`
- Automatische Volume-Liste, Auswerfen und Reparieren: nur macOS (`/Volumes`, `diskutil`)

## Installation

### Desktop (macOS, Apple Silicon)

1. `MagicCue-<version>-mac-arm64.zip` von [Releases](https://github.com/ChrisEdS/magic-cue/releases) laden. Die ZIP ist der einfachere Weg nach einem Browser-Download.
2. Entpacken und `Magic Cue.app` nach `/Applications` kopieren. Die App nicht von der DMG starten.
3. Falls Gatekeeper die unsignierte App blockiert, nachdem sie in Programme liegt:

```bash
xattr -cr "/Applications/Magic Cue.app"
codesign --force --deep --sign - "/Applications/Magic Cue.app"
```

`xattr` auf der nur lesbaren DMG schlägt fehl. Die Builds haben keine Apple Developer ID und sind nicht notarisiert.

### Aus dem Quellcode

1. Repository klonen und Abhängigkeiten installieren:

```bash
git clone https://github.com/ChrisEdS/magic-cue.git
cd magic-cue
npm install
```

2. Entwicklungsserver starten:

```bash
npm run dev
```

3. [http://127.0.0.1:4328](http://127.0.0.1:4328) öffnen.

Produktion lokal, gleicher Host und Port:

```bash
npm run build
npm start
```

### Desktop-Paket selbst bauen

Im Repo-Root (baut zuerst den Next-Standalone-Server):

```bash
npm run desktop:pack
```

Oder im Desktop-Ordner:

```bash
cd desktop
npm install
npm run dist
```

Artefakte landen in `desktop/dist/`. macOS: ZIP und DMG. Windows: NSIS-Installer. Linux: AppImage. Die Pakete bleiben unsigniert, bis electron-builder ein Developer-ID- bzw. Windows-Zertifikat erhält. `[TODO]`: Zertifikate und CI für Releases.

## Konfiguration

Magic Cue braucht keine `.env`-Datei. Der Server bindet fest an `127.0.0.1` und Port `4328` (`package.json`: `next dev -p 4328 -H 127.0.0.1`).

| Variable | Wo | Bedeutung |
| --- | --- | --- |
| `MAGIC_CUE_PORT` | Desktop (`desktop/electron/main.cjs`) | Port des eingebetteten Servers, Standard `4328` |
| `MAGIC_CUE_STANDALONE` | Desktop-Build (`next.config.ts`) | `1` erzeugt den Standalone-Build nach `.next-standalone` |
| `MAGIC_CUE_DESKTOP` | vom Electron-Prozess gesetzt | kennzeichnet den Desktop-Server |
| `MAGIC_CUE_VERSION` | vom Electron-Prozess gesetzt | App-Version für den Server |

Sprache: **DE / EN** oben rechts. Gespeichert in Cookie und `localStorage` unter `magic-cue-lang`.

Weitere Browser-Schlüssel (keine Datei zum Editieren):

- `magic-cue-quantize` — Quantize an/aus
- `magic-cue-learned` — gelernte Cue-Karte
- `magic-cue.stickVolume` — zuletzt gewähltes Pioneer-Volume
- `magic-cue-session-drafts` — ungesicherte Cue-Entwürfe der Sitzung (`sessionStorage`)

Auf dem Stick:

- `MagicCue-Backup/` — Stand vor dem letzten Schreiben (eine Stufe, keine History)
- `.stick-write.lock` — gemeinsame Sperre mit SETBUILDER

## Nutzung

### Minimales Beispiel

1. rekordbox schließen, Stick einstecken.
2. App öffnen: Desktop verbindet gemountete Pioneer-Volumes; im Browser **Stick wählen** bzw. **Ordner wählen** und den ganzen Stick oder `PIONEER` öffnen, keinen Musik-Unterordner.
3. Playlist öffnen, Titel wählen.
4. Modus **Mix**, **Out** oder **Phase** wählen, Pads prüfen.
5. **Sichern** bestätigen. Erst dann liegen die Hot Cues in den ANLZ-Dateien.

Ohne Phrasen oder Beatgrid in der rekordbox-Analyse setzt Magic Cue keine automatischen Cues.

### Deck

- **Hand** (Standard): Pads, die schon auf dem Stick liegen.
- **Phase:** A–D = Start, Mix-in, Drop, Outro. E–H bleiben zu; Sichern leert E–H.
- **Mix:** Mix-in und Abschnitte auf A–H, früher Einstieg.
- **Out:** späterer Mix und Abschnittsenden auf A–H.
- **Lern:** gelernte Karte, nur sichtbar wenn eine Karte existiert. Offset wie Mix.

Phasenleiste: Klick springt, Shift+Klick setzt ein Pad. Waveform: Zoom mit Mausrad oder `+`/`−`, Follow, Quantize mit `Q`. **GRID** öffnet die Beatgrid-Werkzeuge: `«`/`»` 10 ms, `‹`/`›` 1 ms, Beat 1 hier, Schlag auf den Playhead, Tempo halbieren oder verdoppeln, Raster zurück. Bei offenem GRID schiebt Ziehen auf der Waveform das Raster; ein Klick sucht weiter. Leertaste spielt oder pausiert. `←`/`→` springt einen Takt. Klick auf Pad, Taste `1`–`8` oder Flag ohne Ziehen startet die Wiedergabe am Cue. Ziehen verschiebt. Shift oder Rechtsklick löscht. `⌘Z` / `Strg+Z` macht die letzte Pad-Änderung rückgängig, `⌘⇧Z` wiederholt sie. `↑`/`K` und `↓`/`J` wechseln den Titel in der offenen Playlist. `/` fokussiert den Filter.

Änderungen bleiben in der Sitzung, bis du **Sichern** (ein Titel) oder **Sitzung schreiben** (alle ungesicherten Titel) ausführst. **Zurück** holt Hot Cues und Beatgrid dieses Titels aus `MagicCue-Backup/`.

### Bibliothek im Batch

Filter: Name, Playlists/History, Cue-Stand (alle / ohne Cues / fertig).

Im Menü `···`:

- **Vom Stick lesen** — Hot Cues einlesen
- **Fehlende mit Mix / Out / Phase / Lern** — nur Titel ohne Cues
- **Alle auf Mix / Out / Phase / Lern** — vorhandene Pads ersetzen
- **Von Cues lernen** — Karte aus Titeln mit Cues, Phrasen und Grid

Batch geht auf der gefilterten Bibliothek (jeder Titel einmal), in der Playlist-Zeile und in der offenen Playlist inklusive Titelauswahl. Danach stellt **Schreibvorgang rückgängig** genau diese Dateien wieder her.

Desktop auf dem Mac: **Auswerfen** und **Reparieren**. Ungesicherte Cues oder Beatgrids blockieren das Auswerfen.

### Nicht in dieser Version

Memory Cues, Loop Cues, Beatgrid-Analyse aus der Audiodatei, mehrstufige Backup-History, Learn-Regel-Editor Pad für Pad.

## Architektur / Aufbau

```text
src/app/           Next.js App Router, eine Seite, lokale API unter /api/desktop/*
src/components/    UI: Bibliothek, Deck, Dialoge
src/lib/           Stick, PDB, ANLZ, Cue-Regeln, Schreibschutz, i18n
desktop/           Electron-Hülle, Standalone-Build, electron-builder
scripts/           Test-Loader für node:test
```

Der Dev- und Produktions-Server lauscht nur lokal. Die Desktop-API (`/api/desktop/volumes`, `/volume`, `/eject`, `/repair`, `/rekordbox`) antwortet nur für `127.0.0.1` und `localhost`. Volume-Liste, Eject und Repair nutzen macOS-Pfade. Schreiben prüft: rekordbox zu, Player-Library-WAL ruhig, `.stick-write.lock` frei, ANLZ unbeschädigt.

Weitere Einstiege: [docs/QUICKSTART.md](docs/QUICKSTART.md), [CONTRIBUTING.md](CONTRIBUTING.md).

## Troubleshooting

**Kein rekordbox-Stick erkannt**  
Stick einstecken. Im Browser den ganzen Stick oder `PIONEER` wählen, nicht `Contents` oder einen anderen Musikordner. Magic Cue sucht `PIONEER/rekordbox/export.pdb` und `.PIONEER/rekordbox/export.pdb`.

**Ordner-Dialog geht nicht auf**  
Chrome oder Edge verwenden, die Seite über `http://127.0.0.1:4328` öffnen, **Ordner wählen** erneut klicken. Auf dem Mac ist der Desktop-Client der Weg ohne Dialog.

**Schreiben verweigert: rekordbox offen, Stick belegt oder gesperrt**  
rekordbox schließen. Warten, bis SETBUILDER oder ein zweites Magic-Cue-Fenster fertig ist. Stick neu laden, wenn die Cues auf dem Stick sich geändert haben.

**ANLZ abgeschnitten, beschädigt oder ohne Hot-Cue-Feld**  
Nichts wird geschrieben. Stick in rekordbox neu exportieren; fehlt das Hot-Cue-Feld, den Titel in rekordbox einmal mit einem Hot Cue exportieren.

**Port 4328 belegt / macOS blockiert die App**  
Anderen Dev-Server oder die zweite Magic-Cue-Instanz beenden. Nach dem Kopieren nach `/Applications` die Gatekeeper-Befehle oben ausführen.

**Desktop startet nicht (Windows/Linux-Volume-Liste leer)**  
Automatisches Mounten gilt nur für macOS. Im Browser oder in der App den Stick-Ordner wählen. `[TODO]`: Volume-Liste für Windows und Linux.

## Beitragen (Contributing)

Siehe [CONTRIBUTING.md](CONTRIBUTING.md). Vor einem Pull Request:

```bash
npx tsc --noEmit
npm test
npm run lint
```

## Lizenz

MIT laut `package.json` und `desktop/package.json`. Es gibt keine `LICENSE`-Datei im Repository und GitHub erkennt keine Lizenz. `[TODO]`: `LICENSE` mit MIT-Text ergänzen. Siehe [MIT License](https://opensource.org/licenses/MIT).
