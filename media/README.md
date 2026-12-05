# Media

Launch material for QSHIFT. Everything here is built from source in this folder.

## Intro film — `video/`

`film.html` is the whole film as one page: nine scenes of CSS animation, paused and driven frame by frame through `window.seek(t)`, so every render is identical. Open it with `?t=play` to watch it in a browser, or `?t=12.5` to look at one moment.

- Second edition, matching the plain-answer interface: logo animation, the short version, then five steps (paste an address, get a plain answer, check the tokens you hold, see the proof, know when to act), good to know, outro.
- 1920×1080, 30 fps, 59.2 s, on-screen text only (no voice).
- Rendered in the Higgsfield sandbox: each scene is captured with headless Chromium and encoded separately, the scenes are joined without re-encoding, and the soundtrack is added last.
- Soundtrack: an instrumental generated with Higgsfield (ElevenLabs Music v2.5), unchanged from the first edition.
- The interface shown is a redrawn version of the real one, in the dark theme. Step 2 shows the answers the engine gives for a mint with an active mint and freeze authority, which is what the live scan of USDC reports; the slot shown is from the 5 December 2026 live run. Step 3 uses the project's test wallet and is labelled "Example wallet · test data" on screen. Addresses of role holders are never invented.
- `film.src.html` is the editable source; the wordmark outline is substituted in to make `film.html`.

The finished video lives in the owner's Higgsfield media library and is not committed here.

## Thread graphics — `thread/`

`graphics.html` holds eight 1600×900 cards; the PNGs next to it are screenshots of them. `THREAD.md` is the thread text, one post per graphic. The live-test numbers on card 8 are dated; refresh them from the latest CI run before reuse.

## Article graphics — `article/`

`graphics.html` holds the cover banner (2000×800, 5:2) and one in-article graphic (1600×900) for the long-form article "QSHIFT is ready. The moment it becomes necessary is coming."; the PNGs next to it are screenshots of them.
