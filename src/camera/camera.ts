// Front camera (face-on). Ask for 60 fps; everything downstream is sized in seconds,
// so a 30 fps stream (Safari's auto exposure in dim light) still works.

export type CameraInfo = { width: number; height: number; requestedFps: number; settingsFps: number; label: string; deviceId?: string };

export async function openCamera(video: HTMLVideoElement, fps = 60): Promise<{ stream: MediaStream; info: CameraInfo }> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no camera API (open the page over HTTPS).');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: fps } },
  });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  if (!video.videoWidth) await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
  const track = stream.getVideoTracks()[0];
  const s = track.getSettings();
  return {
    stream,
    info: { width: video.videoWidth, height: video.videoHeight, requestedFps: fps, settingsFps: s.frameRate ?? 0, label: track.label, deviceId: s.deviceId },
  };
}

export function stopCamera(stream: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop());
}
