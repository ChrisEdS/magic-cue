# Quickstart

Schnellster Weg zu Hot Cues auf einem rekordbox-USB-Stick.

## Desktop (macOS Apple Silicon)

1. ZIP von [Releases](https://github.com/ChrisEdS/magic-cue/releases) laden, entpacken, `Magic Cue.app` nach `/Applications` kopieren.
2. Falls macOS die App blockiert:

```bash
xattr -cr "/Applications/Magic Cue.app"
codesign --force --deep --sign - "/Applications/Magic Cue.app"
```

3. rekordbox schließen, Stick einstecken, Magic Cue starten.
4. Stick verbinden, Playlist und Titel öffnen, **Mix** oder **Phase** wählen, **Sichern**. Beatgrid bei Bedarf über **GRID** schieben oder die 1 setzen; geschrieben wird ebenfalls erst mit **Sichern**.

## Aus dem Quellcode

Voraussetzung: Node.js `>=20.9.0`.

```bash
git clone https://github.com/ChrisEdS/magic-cue.git
cd magic-cue
npm install
npm run dev
```

[http://127.0.0.1:4328](http://127.0.0.1:4328) öffnen. Im Browser (Chrome oder Edge) den ganzen Stick oder den Ordner `PIONEER` wählen.

## Danach

- Ohne **Sichern** bzw. **Sitzung schreiben** sieht der CDJ die neuen Cues und das geänderte Beatgrid nicht.
- Backup liegt unter `MagicCue-Backup/` auf dem Stick.
- Details: [README.md](../README.md).
