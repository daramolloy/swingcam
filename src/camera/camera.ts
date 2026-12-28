// Camera: front (face-on, default) or rear (best accuracy). Ask for 60 fps; everything downstream
// is sized in seconds, so a 30 fps stream (Safari's auto exposure in dim light) still works.
// The constraint chain (constraints.ts) goes from the best request to `video: true`, so every
// browser ends up with a camera; the facing actually delivered decides the mirroring.
import { cameraAttempts, cameraErrorText, isRetryable } from './constraints.ts';
import type { CameraChoice } from '../device/caps.ts';

export type Facing = 'user' | 'environment' | 'unknown';

export type CameraInfo = {
  width: number;
  height: number;
  requestedFps: number;
  settingsFps: number;
  label: string;
  deviceId?: string;
  /** facing the browser reports (desktop webcams often report none: 'unknown') */
  facing: Facing;
  /** getUserMedia calls it took (1 = the first request worked) */
  attempts: number;
  /** set when the camera delivered is not the one asked for */
  note: string;
};

export type CameraRequest = { camera: CameraChoice; width: number; height: number; fps: number; deviceId?: string; os?: string; portrait?: boolean };

export async function openCamera(video: HTMLVideoElement, req: CameraRequest): Promise<{ stream: MediaStream; info: CameraInfo }> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no camera API (open the page over HTTPS).');
  let stream: MediaStream | null = null;
  let attempts = 0;
  let last: unknown = null;
  for (const c of cameraAttempts(req.camera, req)) {
    attempts++;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: c });
      break;
    } catch (e) {
      last = e;
      if (!isRetryable(e)) break;
    }
  }
  if (!stream) throw new Error(cameraErrorText(last, req.os ?? ''));
  // iOS WebKit: muted + playsinline (attribute too) + autoplay, then an explicit play() inside the
  // tap that started the camera, or the element shows nothing and delivers no frames
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  video.srcObject = stream;
  const playing = video.play();
  if (!video.videoWidth) await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
  await playing;
  if (video.paused) throw new Error('The camera video did not start playing (tap Start camera again).');
  const track = stream.getVideoTracks()[0];
  const s = track.getSettings();
  const facing: Facing = s.facingMode === 'environment' ? 'environment' : s.facingMode === 'user' ? 'user' : 'unknown';
  let note = '';
  if (req.camera === 'rear' && facing !== 'environment') note = 'No rear camera found: using the front camera.';
  return {
    stream,
    info: { width: video.videoWidth, height: video.videoHeight, requestedFps: req.fps, settingsFps: s.frameRate ?? 0, label: track.label, deviceId: s.deviceId, facing, attempts, note },
  };
}

export function stopCamera(stream: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop());
}
