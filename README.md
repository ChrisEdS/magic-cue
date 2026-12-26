# Magic Cue

Comfortable UI to put cue points on rekordbox playlists from a USB stick.

Magic Cue reads phrases and beat grids that rekordbox already stored in ANLZ files, then writes Mix or Out hot cues (A–H) back onto the stick.

## Run

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:4328](http://127.0.0.1:4328). On this machine the app can list mounted Pioneer volumes. In Chrome or Edge you can also pick the stick folder.

Tracks need a rekordbox analysis with phrases. Without phrases, Magic Cue writes nothing.

## Tests

```bash
npx tsc --noEmit
npm test
```
