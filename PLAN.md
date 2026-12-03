# epub-optimizer — plan

A drag-and-drop web app that optimizes EPUBs for small e-ink readers (Xteink X4,
Boox Picco on CrossPoint, Kobo Clara 2E), with every step we did by hand on
2026-11-29 / 2026-12-02 exposed as a toggle or slider.

Name: **epub-optimizer**.

## 1. Can it be pure JS / WASM? — Yes

Everything the Python `optimize.py` did has a browser equivalent, so the app can be a
static site on GitHub Pages with no server. Books never leave the user's machine.

| Step | Python today | Browser |
|---|---|---|
| Read/write EPUB zip | `zipfile` | JSZip (or fflate, faster) |
| Grayscale, resize | Pillow | `<canvas>` / `OffscreenCanvas` + `createImageBitmap` |
| Baseline (non-progressive) JPEG | Pillow `progressive=False` | `canvas.toBlob('image/jpeg')` is always baseline |
| 16-level PNG palette | `quantize(16)` | own quantizer (gray levels are trivial) → UPNG.js to write indexed PNG |
| CSS/HTML font stripping, tag rewrites | regex | same regex, or `DOMParser` for safer XHTML edits |
| OPF manifest edits, cover swap | regex | `DOMParser` + `XMLSerializer` |
| Spellcheck / OCR-typo report (optional) | hunspell | nspell (JS hunspell) + en_US dictionary, ~1 MB lazy-loaded |
| Better JPEG compression (optional) | — | MozJPEG / jSquash (WASM) |
| Better dithering for e-ink (optional) | — | ~40 lines of JS (Floyd–Steinberg / Atkinson) |

**Head start:** `~/Projects/crosspoint-picco/src/network/html/js/epub-optimizer.js` (MIT,
CrossPoint Reader org) already does in-browser EPUB repair, OPF/NCX fixes, font-path
collection, `@font-face` stripping, SVG cover fixes, grayscale, auto-crop, and image
splitting/rotation. We can vendor parts of it (keeping the MIT notice) instead of
starting from zero.

Only thing a server would add: nothing essential. A tiny optional Python launcher
(`python -m epub_optimizer`) can just serve the static files on localhost and open the
browser, for people who want "a program" rather than a URL.

## 2. Getting books in from Calibre

Browsers can only read files that are actually handed to them, so:

1. **Drag & drop files** — from a file manager, or from Calibre's book list.
   *Unverified:* whether Calibre on Linux (KDE/Wayland?) exports a real file when you
   drag a book into a browser window. Must test early (Milestone 0). If it only offers
   a `file://` URL, the browser can't read it.
2. **"Open Calibre library" folder picker** (`showDirectoryPicker`, Chromium-only):
   point at `~/Documents/Calibre/`; the app lists books with title/author/cover from
   each folder's `metadata.opf` + `cover.jpg`, lets you tick books, and uses the cover
   you chose in Calibre (what we did by hand for Hyperion). Firefox fallback:
   `<input webkitdirectory>` (read-only, works).
3. Plain file picker.

## 3. Getting books out

- **Download** single EPUB, or a ZIP of many.
- **Write straight to the SD card / device folder** (`showDirectoryPicker` with write
  access, Chromium-only): pick `/run/media/.../X4/books` once, remembered across visits.
- Naming template like today's: `{author_sort} - {series} - {series_index:02} {title}.epub`.

## 4. Settings (profiles + per-setting override)

Profiles: **X4 / Picco (CrossPoint, 480×800)**, **Kobo Clara 2E (1072×1448)**, **Custom**.
Saved in `localStorage`; exportable as JSON.

**Images**
- Max size (portrait W×H, auto-swap for landscape images; threshold 1.15 aspect)
- Grayscale on/off
- JPEG quality (default 82); force baseline JPEG (CrossPoint renders progressive blurry)
- PNG/GIF palette: 2 / 4 / 16 / 256 gray levels; dithering none / Floyd–Steinberg / Atkinson
- Keep original if the result is bigger (unless the original was progressive)
- Skip animated GIFs; leave WebP/BMP alone (or convert to JPEG — toggle)
- Optional: auto-crop white borders, split very tall images (from CrossPoint's code)

**Cover**
- Use Calibre's `cover.jpg` (when the library folder is opened) / keep EPUB's / upload one
- Same grayscale + resize pipeline; replaces the image the OPF `cover-image` points at

**Fonts**
- Remove embedded font files + manifest entries + `@font-face` (default on)
- Remove all `font-family` declarations (default on for CrossPoint)
- Remove `font:` shorthand
- Replace instead of remove: map families → one chosen family / generic `serif`
- Monospace handling: rewrite `<tt> <code> <kbd> <samp>` → `<span>` (CrossPoint always
  renders these monospace) — on/off
- Optional: embed one chosen font (for Kobo, which honors embedded fonts)

**Styling simplification** (new, opt-in each)
- Strip publisher margins/padding on `body`, fixed `line-height`, absolute font sizes
  (`px`/`pt` → `em` or remove)
- Drop `text-align: justify` overrides, `text-indent` overrides
- Remove unused CSS rules / unused stylesheets
- Inject CrossPoint's "defensive" CSS (`img{max-width:100%}`, `pre-wrap`, …)

**Content cleanup**
- Remove publisher back matter by file (e.g. "next reads", previews) — shown as a
  checklist of spine items with word counts so the user decides
- Remove sidecar junk (`iTunesMetadata.plist`, `calibre_bookmarks.txt`, `.DS_Store`)
- Optional typo report: spellcheck pass that lists suspicious words with context
  (what we did for Hyperion); report only, no auto-fix in v1

**Structure / validity**
- `mimetype` first & stored, deflate level 9 for the rest
- Re-parse every XHTML/OPF/NCX after writing; flag anything that no longer parses

## 5. UI

Single page:
- Left: drop zone + book list (cover thumb, title, size before → after, status)
- Right: profile picker and collapsible settings groups above
- Per-book "inspect" panel: images before/after (side-by-side preview at device size),
  fonts removed, spine items with word counts, warnings
- "Optimize all" → progress per book; work runs in a Web Worker so the UI stays responsive
  (image work via `OffscreenCanvas` in the worker)

## 6. Tech choices

- Vanilla JS + ES modules, no build step at first (simplest GitHub Pages deploy). Move to
  Vite only if it grows.
- JSZip (already used by CrossPoint) or fflate.
- Core pipeline as a pure module `core/optimize.js` with no DOM dependencies, so it can
  also run under Node for a CLI and for tests against the 58 books in `~/Desktop/books/`.
- Tests: Node script that runs the pipeline on sample EPUBs and checks: mimetype first,
  all XML parses, no fonts left when removal is on, image dims within limits, no
  progressive JPEGs, file count unchanged except removed fonts.
- Compare output against the Python `optimize.py` results in `~/Desktop/books-optimized/`.

## 7. Milestones

0. **Spike (½ day):** test Calibre → browser drag on this machine; test JSZip + canvas on
   one book; confirm output opens on the X4.
1. Core pipeline in JS = parity with `optimize.py` (images, fonts, monospace tags) + Node
   test harness.
2. Web UI: drop zone, profiles, settings, download.
3. Calibre-library folder mode with covers; write-to-SD folder.
4. Styling simplification + back-matter removal + previews.
5. Typo report, dithering, MozJPEG (WASM), optional Python launcher.
6. GitHub Pages deploy (Actions workflow publishing `/web`).

## 8. Decisions (2026-12-02)

- **Hosting:** GitHub Pages only, pure JS. No Python launcher (drop it from milestone 5).
- **Browsers:** Chromium and Firefox both supported. Baseline features work in both
  (drag/drop, file picker, `<input webkitdirectory>` for the Calibre library, download/ZIP).
  Chromium-only extras (`showDirectoryPicker`: remembered library folder, write to SD)
  are feature-detected and hidden in Firefox.
- **v1 scope** = parity with `optimize.py` plus:
  - Calibre library mode (with Calibre's chosen cover)
  - Write to SD/device folder (Chromium) / ZIP download (Firefox)
  - Styling cleanup
- **Later:** typo report, back-matter removal checklist, dithering, MozJPEG.
- **Name / repo:** epub-optimizer, public GitHub repo (needed for free GitHub Pages).

## 10. Spike results (2026-12-02)

Code: `web/` (spike page, `core/optimize.js`, `core/image-canvas.js`, `core/png.js`, `worker.js`),
`test/run-spike.mjs` (drives the page in headless Firefox + Chromium via Playwright),
`test/validate.py` (structure checks + comparison with optimize.py output).

- **JS port works in both browsers.** Six varied books (Hyperion 2011, both Antimemetics
  editions, The Terror, Crawdads, Dune): every XHTML/CSS/OPF file is byte-identical to the
  optimize.py output; image dimensions identical; mean pixel difference ≤ 6/255. All
  outputs pass validation (mimetype first/stored, CRCs, XML parses, no fonts, no
  progressive JPEGs, grayscale, within 480×800). 0.1–1 s per book.
- **Run it in a Web Worker.** On the main thread, Chromium's canvas encoder sometimes waits
  for an idle period and stalls exactly 1 s per image (62 s for one book). In the worker:
  no stalls in 8/8 runs.
- **JPEGs ~10–25% larger than Pillow's** (bigger for tiny images): canvas always writes 3-channel
  YCbCr; Pillow writes true 1-channel grayscale. Book totals within ~5%. Fix later with a
  WASM grayscale JPEG encoder (MozJPEG/jSquash) — optional.
- **PNGs are smaller than Pillow's:** own encoder writes 4-bit grayscale PNGs. CrossPoint
  (upstream and picco fork) decodes 1/2/4-bit grayscale (`isSupportedBitDepth`, #2503).
- **GIFs left untouched** for now (canvas can't write GIF; CrossPoint may pick decoders by
  extension). Need a GIF encoder or rename+manifest rewrite.
- **Repair idea:** "There Is No Antimemetics Division" (qntm, original file) uses HTML named
  entities (`&mdash;`) in XHTML, which strict XML parsers reject. Add an optional
  "convert named entities to characters" repair step.
- **Pending (needs a person):** Calibre → browser drag on KDE/Wayland; reading JS output on
  the X4.
