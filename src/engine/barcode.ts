// Test clips only: the synthetic fake camera stamps a 16-bit frame index in the top-left
// corner (16 blocks of 8 px, white = 1, at 640 px width). Used with ?trace=1 to line up
// what the app saw with the clip ground truth.
let c: HTMLCanvasElement | null = null;

export function readBarcode(video: HTMLVideoElement): number {
  const s = video.videoWidth / 640;
  if (!c) {
    c = document.createElement("canvas");
    c.width = 128;
    c.height = 8;
  }
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(video, 0, 0, 128 * s, 8 * s, 0, 0, 128, 8);
  const d = ctx.getImageData(0, 0, 128, 8).data;
  let v = 0;
  for (let bit = 0; bit < 16; bit++) {
    const p = (4 * 128 + bit * 8 + 4) * 4;
    if (d[p] + d[p + 1] + d[p + 2] > 3 * 128) v |= 1 << bit;
  }
  return v;
}
