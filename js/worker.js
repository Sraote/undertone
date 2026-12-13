/* Full-resolution export off the main thread, so the page stays responsive. */
importScripts('correct.js', 'zip.js');

self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'ping') {
    let ok = false;
    try { ok = !!new OffscreenCanvas(1, 1).getContext('2d') && typeof createImageBitmap === 'function'; } catch (_) {}
    self.postMessage({ type: 'pong', ok });
    return;
  }
  const { id, file, matrix, maxLong, maxPixels, quality, type } = msg;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { w, h } = Correct.fitSize(bmp.width, bmp.height, maxLong, maxPixels);
    const cv = new OffscreenCanvas(w, h);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const img = ctx.getImageData(0, 0, w, h);
    Correct.apply(img.data, matrix);
    ctx.putImageData(img, 0, 0);
    const blob = await cv.convertToBlob({ type, quality });
    if (blob.type !== type) throw new Error('format');   // browser can't write this format here
    const crc = Zip.crc32(new Uint8Array(await blob.arrayBuffer()));
    cv.width = cv.height = 1;
    self.postMessage({ id, ok: true, blob, crc, w, h });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
