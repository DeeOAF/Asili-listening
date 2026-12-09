// Photo compression (AC6.5, NFR2). Defaults: 1600 px long edge, JPEG quality 0.7 (TO CONFIRM).
export function fitWithin(w, h, maxEdge) {
  const long = Math.max(w, h);
  if (long <= maxEdge) return { width: w, height: h };
  const s = maxEdge / long;
  return { width: Math.round(w * s), height: Math.round(h * s) };
}

export const dataUrlBytes = (url) => Math.round(((url.split(',')[1] || '').length * 3) / 4);

/** Browser only: File -> compressed JPEG data URL. */
export async function compressImage(file, { maxEdge, quality }) {
  const bmp = await createImageBitmap(file);
  const { width, height } = fitWithin(bmp.width, bmp.height, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
  bmp.close?.();
  return canvas.toDataURL('image/jpeg', quality);
}
