// Browser image backend: decode with createImageBitmap, resize/grayscale on a canvas,
// re-encode. Works in a window or a Worker (OffscreenCanvas).
import { encodeGrayPng } from './png.js';

function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'png';
  if (b[0] === 0x47 && b[1] === 0x49) return 'gif';
  return 'other';
}

/** True if the JPEG uses a progressive frame (SOF2/6/10/14). CrossPoint renders those blurry. */
export function isProgressiveJpeg(b) {
  let i = 2;
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) return false;
    const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if ([0xc2, 0xc6, 0xca, 0xce].includes(m)) return true;
    if ([0xc0, 0xc1, 0xc3, 0xc5, 0xc7, 0xc9, 0xcb, 0xcd, 0xcf].includes(m) || m === 0xda) return false;
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return false;
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

async function toBytes(canvas, type, quality) {
  const blob = canvas.convertToBlob
    ? await canvas.convertToBlob({ type, quality })
    : await new Promise((r) => canvas.toBlob(r, type, quality));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Fit (w,h) into the box, swapping the box for landscape images. */
function fitSize(w, h, s) {
  const [bw, bh] = w > h * s.landscapeRatio ? [s.maxHeight, s.maxWidth] : [s.maxWidth, s.maxHeight];
  const k = Math.min(1, bw / w, bh / h);
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/** Draw with repeated halving for large downscales: single-step canvas scaling aliases badly. */
function drawScaled(bitmap, w, h) {
  let src = bitmap, sw = bitmap.width, sh = bitmap.height;
  while (sw / 2 >= w && sh / 2 >= h) {
    const nw = Math.round(sw / 2), nh = Math.round(sh / 2);
    const c = makeCanvas(nw, nh);
    const cx = c.getContext('2d');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(src, 0, 0, nw, nh);
    src = c; sw = nw; sh = nh;
  }
  const out = makeCanvas(w, h);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; // flatten transparency onto white, like the Python script
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return { canvas: out, ctx };
}

export const canvasImages = {
  async optimize(bytes, name, s) {
    const kind = sniff(bytes);
    // webp/bmp/unknown: leave alone. GIF: canvas can't write GIF and CrossPoint may pick the
    // decoder by extension, so GIFs stay as-is until we add a GIF encoder (TODO).
    if (kind === 'other' || kind === 'gif') return bytes;
    const progressive = kind === 'jpeg' && isProgressiveJpeg(bytes);

    const bitmap = await createImageBitmap(new Blob([bytes]));
    const [w, h] = fitSize(bitmap.width, bitmap.height, s);
    const { canvas, ctx } = drawScaled(bitmap, w, h);
    bitmap.close?.();

    const img = ctx.getImageData(0, 0, w, h);
    const px = img.data;
    const gray = s.grayscale ? new Uint8Array(w * h) : null;
    if (gray) {
      for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
        // ITU-R 601 luma, same as Pillow's convert('L')
        const l = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114 + 500) / 1000 | 0;
        gray[j] = l;
        px[i] = px[i + 1] = px[i + 2] = l;
      }
      ctx.putImageData(img, 0, 0);
    }

    let out;
    if (kind === 'jpeg') {
      out = await toBytes(canvas, 'image/jpeg', s.jpegQuality); // canvas JPEGs are always baseline
    } else if (gray) {
      out = await encodeGrayPng(gray, w, h, s.grayLevels);
    } else {
      out = await toBytes(canvas, 'image/png');
    }
    if (s.keepIfLarger && out.length >= bytes.length && !progressive) return bytes;
    return out;
  },
};
