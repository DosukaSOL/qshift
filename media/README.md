# Media

Launch material for QSHIFT. Everything here is built from source in this folder.

## Intro film — `video/`

`film.html` is the whole film as one page: nine scenes of CSS animation, paused and driven frame by frame through `window.seek(t)`, so every render is identical. Open it with `?t=play` to watch it in a browser, or `?t=12.5` to look at one moment.

- 1920×1080, 30 fps, 59.2 s, on-screen text only (no voice).
- Rendered in the Higgsfield sandbox: each scene is captured with headless Chromium and encoded separately, the scenes are joined without re-encoding, and the soundtrack is added last.
- Soundtrack: an instrumental generated with Higgsfield (ElevenLabs Music v2.5).
- The interface shown is a redrawn version of the real one. The account, labels and findings are from a real scan of the USDC mint on 5 December 2026; addresses of role holders are drawn as placeholder bars rather than invented.
- `film.src.html` is the editable source; the wordmark outline is substituted in to make `film.html`.

The finished video lives in the owner's Higgsfield media library and is not committed here.

## Thread graphics — `thread/`

`graphics.html` holds eight 1600×900 cards; the PNGs next to it are screenshots of them. `THREAD.md` is the thread text, one post per graphic.
