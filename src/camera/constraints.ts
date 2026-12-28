// getUserMedia constraint chain: the best request first, then looser ones, so every browser
// gets a camera. Only `ideal` for resolution and frame rate: iOS WebKit and Firefox reject or
// pick odd modes for exact/min/max. The rear camera is asked for with `exact` first so a laptop
// with only a webcam falls through to it visibly (the app reports the facing it got).
import type { CameraChoice } from '../device/caps.ts';

/** portrait: ask for an upright stream (height > width, aspect 9:16): we film a standing person,
 *  and pose anchors on the head, so the whole body fits with more pixels on it */
export type CameraRequest = { width: number; height: number; fps: number; deviceId?: string; portrait?: boolean };

export function cameraAttempts(camera: CameraChoice, r: CameraRequest): (MediaTrackConstraints | true)[] {
  const facing = camera === 'rear' ? 'environment' : 'user';
  const long = Math.max(r.width, r.height), short = Math.min(r.width, r.height);
  const size = r.portrait
    ? { width: { ideal: short }, height: { ideal: long }, aspectRatio: { ideal: 9 / 16 } }
    : { width: { ideal: r.width }, height: { ideal: r.height } };
  const rate = { frameRate: { ideal: r.fps } };
  const out: (MediaTrackConstraints | true)[] = [];
  if (r.deviceId) out.push({ deviceId: { exact: r.deviceId }, ...size, ...rate });
  if (camera === 'rear') out.push({ facingMode: { exact: facing }, ...size, ...rate });
  out.push({ facingMode: { ideal: facing }, ...size, ...rate });
  out.push({ facingMode: { ideal: facing }, ...size });
  out.push({ facingMode: { ideal: facing } });
  out.push(true);
  return out;
}

/** A failed attempt worth retrying with looser constraints (not a denied permission). */
export function isRetryable(e: unknown): boolean {
  const name = (e as { name?: string })?.name ?? '';
  return name === 'OverconstrainedError' || name === 'NotFoundError' || name === 'NotReadableError' || name === 'AbortError' || name === 'TypeError';
}

/** A message the user can act on, per browser. */
export function cameraErrorText(e: unknown, os: string): string {
  const name = (e as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return os === 'ios'
      ? 'Camera access was denied. Allow it in Settings > Safari > Camera (or the browser you use), then reload.'
      : 'Camera access was denied. Allow the camera for this site (the icon in the address bar), then reload.';
  if (name === 'NotReadableError') return 'The camera is in use by another app or tab. Close it and try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera found.';
  return e instanceof Error ? e.message : String(e);
}
