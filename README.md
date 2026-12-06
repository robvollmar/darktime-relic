# INQUILINE — DARKTIME (Interactive Relic)

Zero-dependency, vanilla HTML/CSS/JS audio-visual artifact for **Inquiline ("Darktime")**.

## Structure

- `index.html` — Native 3-zone mobile-first layout (Target Frame, Shard Tray / Post-Puzzle Control Tier, Live Waveform Bar).
- `style.css` — `#090909` black / `#e6e2d3` bone-white palette, `1px` sharp borders, zero rounded corners, zero drop-shadows, native monospace typography.
- `audio.js` — Synchronized 6-stem Web Audio engine (`drums.m4a` + `stem1.m4a`–`stem5.m4a`), procedural fallback synth loop generator when `.m4a` stems are absent, global `playbackRate` speed control (`0.70x`–`1.15x`), and 4 format profiles (`DIGITAL`, `CASSETTE`, `8-TRACK`, `VINYL`).
- `app.js` — Programmatic `<canvas>` polygon shard slicing, touch-to-wake, 4.5s bar-by-bar shard unlock pacing, magnetic drag-snap & tap-to-place, 1-bit live waveform renderer, and post-puzzle tap-to-mute cover regions.

## Assets

Place your production files inside `darktime-relic/assets/`:

- `cover_clean.png` — Square album art prior to final text/overlay.
- `cover_final.png` — Square final album art revealed on 5th shard completion.
- `drums.m4a` — Master drum loop stem.
- `stem1.m4a` through `stem5.m4a` — Synchronized musical stems (all 6 files should share identical loop length).

Also update:
- `GETMUSIC_URL_PLACEHOLDER` in `index.html` with your GetMusic redemption URL.
- `data-src` on `#bandcamp-iframe` in `index.html` with your Bandcamp EmbeddedPlayer URL.

## Local Testing

Run any local static server from `darktime-relic/`:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`. If `assets/` files are not yet present, the artifact automatically uses a procedural geometric test pattern and a 6-stem Web Audio synth fallback loop.
