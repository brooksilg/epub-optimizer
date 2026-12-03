// Runs the pipeline off the main thread. Also avoids Chromium's main-thread canvas encoder,
// which can stall ~1 s per image waiting for an idle period.
import './vendor/jszip.min.js'; // UMD: sets self.JSZip
import { optimizeEpub } from './core/optimize.js';
import { canvasImages } from './core/image-canvas.js';

self.onmessage = async ({ data: { id, input, settings } }) => {
  try {
    const log = (msg) => self.postMessage({ id, log: msg });
    const { bytes, report } = await optimizeEpub(input, settings, { JSZip: self.JSZip, images: canvasImages }, log);
    self.postMessage({ id, bytes, report }, [bytes.buffer]);
  } catch (e) {
    self.postMessage({ id, error: e.message });
  }
};
