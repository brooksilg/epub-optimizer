// EPUB optimization pipeline. No DOM dependencies here: image work is delegated to an
// injected `images` object (see image-canvas.js), zip handling to an injected JSZip.
// Port of the optimize.py script used for the first books-optimized run (2026-11-29).

export const DEFAULTS = {
  images: {
    enabled: true,
    maxWidth: 480,
    maxHeight: 800,
    landscapeRatio: 1.15, // wider than this → fit in maxHeight×maxWidth instead
    grayscale: true,
    jpegQuality: 0.82,
    grayLevels: 16, // PNG/GIF output levels: 2, 4, 16 or 256
    keepIfLarger: true, // keep the original when re-encoding grows it (unless progressive)
  },
  fonts: {
    removeEmbedded: true, // font files, manifest items, @font-face rules
    removeFamily: true, // every font-family declaration
    removeShorthand: true, // `font:` shorthand (always carries a family)
    monospaceTagsToSpan: true, // <tt>/<code>/<kbd>/<samp> → <span> (CrossPoint renders them mono)
  },
};

const FONT_EXT = /\.(ttf|otf|woff2?|eot)$/i;
const IMG_EXT = /\.(jpe?g|png|gif|webp|bmp)$/i;
const HTML_EXT = /\.(x?html?)$/i;

const FONTFACE = /@font-face\s*\{[^}]*\}/gis;
const FONTFAMILY = /(?<![-\w])font-family\s*:\s*[^;}"]*;?/gi;
const FONTSHORT = /(?<![-\w])font\s*:\s*[^;}]*;?/gi;
const STYLE_ATTR = /(style\s*=\s*")([^"]*)(")/gi;
const STYLE_BLOCK = /(<style[^>]*>)([\s\S]*?)(<\/style>)/gi;
const MONO_TAGS = /<(\/?)(?:tt|code|kbd|samp)\b/g;

export function cleanCss(text, f) {
  if (f.removeEmbedded) text = text.replace(FONTFACE, '');
  if (f.removeFamily) text = text.replace(FONTFAMILY, '');
  if (f.removeShorthand) text = text.replace(FONTSHORT, '');
  return text;
}

export function cleanHtml(text, f) {
  const css = (_, a, b, c) => a + cleanCss(b, f) + c;
  text = text.replace(STYLE_BLOCK, css).replace(STYLE_ATTR, css);
  if (f.monospaceTagsToSpan) text = text.replace(MONO_TAGS, '<$1span');
  return text;
}

export function cleanOpf(text, f) {
  if (!f.removeEmbedded) return text;
  return text.replace(/<item\b[^>]*\/>/g, (item) => {
    const href = /href\s*=\s*"([^"]+)"/.exec(item);
    const mt = /media-type\s*=\s*"([^"]+)"/.exec(item);
    const isFont = (href && FONT_EXT.test(href[1])) || (mt && /font/i.test(mt[1]));
    return isFont ? '' : item;
  });
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const utf8Loose = new TextDecoder('utf-8');
const enc = new TextEncoder();

/**
 * @param {ArrayBuffer|Uint8Array|Blob} input  EPUB bytes
 * @param {object} settings  shaped like DEFAULTS
 * @param {{JSZip: any, images: {optimize(bytes:Uint8Array, name:string, s:object):Promise<Uint8Array>}}} deps
 * @param {(msg:string)=>void} [log]
 * @returns {Promise<{bytes: Uint8Array, report: object}>}
 */
export async function optimizeEpub(input, settings, deps, log = () => {}) {
  const { JSZip, images } = deps;
  const s = settings;
  const zin = await JSZip.loadAsync(input);
  const names = Object.keys(zin.files).filter((n) => !zin.files[n].dir);
  const removed = s.fonts.removeEmbedded ? names.filter((n) => FONT_EXT.test(n)) : [];
  const report = { removedFonts: removed, images: [], kept: [], bytesIn: 0, bytesOut: 0 };

  const zout = new JSZip();
  if (zin.files.mimetype) {
    zout.file('mimetype', await zin.files.mimetype.async('uint8array'), { compression: 'STORE', createFolders: false });
  }
  for (const n of names) {
    if (n === 'mimetype' || removed.includes(n)) continue;
    const orig = await zin.files[n].async('uint8array');
    let data = orig;
    try {
      if (IMG_EXT.test(n) && s.images.enabled) {
        data = await images.optimize(orig, n, s.images);
        report.images.push({ name: n, before: orig.length, after: data.length });
      } else if (/\.css$/i.test(n)) {
        data = enc.encode(cleanCss(utf8Loose.decode(orig), s.fonts));
      } else if (HTML_EXT.test(n)) {
        data = enc.encode(cleanHtml(utf8.decode(orig), s.fonts));
      } else if (/\.opf$/i.test(n)) {
        data = enc.encode(cleanOpf(utf8.decode(orig), s.fonts));
      }
    } catch (e) {
      log(`kept original ${n}: ${e.message}`);
      report.kept.push({ name: n, error: e.message });
      data = orig;
    }
    zout.file(n, data, { compression: 'DEFLATE', compressionOptions: { level: 9 }, createFolders: false });
  }
  const bytes = await zout.generateAsync({ type: 'uint8array', mimeType: 'application/epub+zip' });
  report.bytesOut = bytes.length;
  report.bytesIn = input.byteLength ?? input.size ?? input.length;
  return { bytes, report };
}
