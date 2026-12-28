# Beitragen

Danke für Interesse an Magic Cue. Diese Skizze beschreibt den erwarteten Ablauf. Verbindliche Maintainer-Regeln: `[TODO]`.

## Voraussetzungen

- Node.js `>=20.9.0`
- npm
- Git

```bash
git clone https://github.com/ChrisEdS/magic-cue.git
cd magic-cue
npm install
```

Desktop-Abhängigkeiten nur bei Arbeit am Client:

```bash
npm install --prefix desktop
```

## Branches

- `main` ist der Default-Branch und soll startfähig bleiben.
- Feature- und Fix-Branches vom aktuellen `main` abzweigen.
- Namensschema: `[TODO]`. Vorschlag, bis festgelegt: `feat/kurze-beschreibung`, `fix/kurze-beschreibung`, `docs/kurze-beschreibung`.

```bash
git checkout main
git pull
git checkout -b fix/stick-write-guard
```

## Lokal prüfen

```bash
npx tsc --noEmit
npm test
npm run lint
npm run dev
```

UI-Änderungen gegen einen echten rekordbox-Stick prüfen: lesen, Pads setzen, **Sichern**, Backup unter `MagicCue-Backup/`. rekordbox während des Schreibens geschlossen halten.

Desktop-Paket nur bei Bedarf:

```bash
npm run desktop:pack
```

## Commits

Die Historie auf `main` nutzt ganze Sätze, die den Zweck nennen, zum Beispiel warum ein Schreibvorgang verweigert wird. Gleicher Stil: eine Änderung, ein nachvollziehbarer Grund.

## Pull Requests

1. Branch pushen und einen PR gegen `main` öffnen.
2. Im PR beschreiben: Problem, Lösung, Test (Befehle und Stick-Schritte).
3. Keine Secrets, keine Stick-Dumps, keine `.env`-Dateien committen.
4. Review- und Merge-Regeln: `[TODO]` (Squash vs. Merge, erforderliche Checks). Im Repo liegt derzeit keine CI-Konfiguration.

## Was nicht in diesen Scope gehört

Memory Cues, Loop Cues, Beatgrid-Analyse aus der Audiodatei, mehrstufige Backup-History und ein Learn-Regel-Editor sind in der aktuellen Version nicht enthalten. Größere Produktänderungen vorher als Issue klären: `[TODO]` Issue-Vorlage.
