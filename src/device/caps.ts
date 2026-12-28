// Which device and browser this is, what it can do, and the starting profile for it (camera
// resolution and rate, pose delegate, quality level, replay buffer). Parsing and the profile are
// pure (unit tested); readFeatures() touches the DOM once at start.
//
// Notes behind the rules (see the README compatibility table):
//  - iPadOS Safari sends a Mac UA; maxTouchPoints > 1 tells it apart. Every iOS browser is WebKit.
//  - Firefox: MediaPipe's WebGL delegate is slow or fails there, so it starts on the CPU (WASM).
//  - No WebGL2: the GPU delegate cannot run, so CPU.
//  - Low core count or memory (navigator.deviceMemory: Chrome/Android only): start one quality
//    level down and keep a shorter replay buffer.

export type OS = 'ios' | 'android' | 'mac' | 'windows' | 'linux' | 'other';
export type BrowserName = 'safari' | 'chrome' | 'edge' | 'firefox' | 'samsung' | 'other';
export type EngineName = 'webkit' | 'blink' | 'gecko' | 'other';

export type Features = {
  rvfc: boolean;
  webgl2: boolean;
  wasmSimd: boolean;
  speech: boolean;
  wakeLock: boolean;
  /** running as an installed PWA */
  standalone: boolean;
  touch: boolean;
  deviceMemoryGb: number | null;
  cores: number | null;
  captureStream: boolean;
};

export type UAInfo = { os: OS; browser: BrowserName; engine: EngineName; mobile: boolean };
export type DeviceCaps = UAInfo & { features: Features };
export type CameraChoice = 'front' | 'rear';

export function parseUA(ua: string, maxTouchPoints = 0): UAInfo {
  const iosUA = /iPhone|iPad|iPod/.test(ua);
  const iPadDesktop = /Macintosh/.test(ua) && maxTouchPoints > 1;
  let os: OS = 'other';
  if (iosUA || iPadDesktop) os = 'ios';
  else if (/Android/.test(ua)) os = 'android';
  else if (/Windows/.test(ua)) os = 'windows';
  else if (/Macintosh|Mac OS X/.test(ua)) os = 'mac';
  else if (/Linux|X11|CrOS/.test(ua)) os = 'linux';

  let browser: BrowserName = 'other';
  if (/Edg(e|A|iOS)?\//.test(ua)) browser = 'edge';
  else if (/SamsungBrowser\//.test(ua)) browser = 'samsung';
  else if (/Firefox\/|FxiOS\//.test(ua)) browser = 'firefox';
  else if (/Chrome\/|CriOS\//.test(ua)) browser = 'chrome';
  else if (/Safari\//.test(ua) && /Version\//.test(ua)) browser = 'safari';

  let engine: EngineName = 'other';
  if (os === 'ios') engine = 'webkit';
  else if (/Gecko\/\d/.test(ua) && /Firefox\//.test(ua)) engine = 'gecko';
  else if (/Chrome\//.test(ua)) engine = 'blink';
  else if (/AppleWebKit\//.test(ua)) engine = 'webkit';

  const mobile = os === 'ios' || os === 'android' || /Mobile/.test(ua);
  return { os, browser, engine, mobile };
}

/** WebAssembly SIMD (MediaPipe's fast WASM path): validate a tiny module that uses v128. */
function wasmSimd(): boolean {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  } catch {
    return false;
  }
}

export function readFeatures(): Features {
  const nav = navigator as Navigator & { deviceMemory?: number; standalone?: boolean };
  let webgl2 = false;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    webgl2 = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    /* no WebGL */
  }
  return {
    rvfc: 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
    webgl2,
    wasmSimd: typeof WebAssembly === 'object' && wasmSimd(),
    speech: 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window,
    wakeLock: 'wakeLock' in navigator,
    standalone: nav.standalone === true || matchMedia?.('(display-mode: standalone), (display-mode: fullscreen)').matches === true,
    touch: (navigator.maxTouchPoints ?? 0) > 0,
    deviceMemoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    cores: navigator.hardwareConcurrency || null,
    captureStream: 'captureStream' in HTMLCanvasElement.prototype,
  };
}

export function detectDevice(): DeviceCaps {
  return { ...parseUA(navigator.userAgent, navigator.maxTouchPoints ?? 0), features: readFeatures() };
}

export type Profile = {
  camera: CameraChoice;
  width: number;
  height: number;
  requestFps: number;
  /** mirror the preview (front camera only; processing always uses the unmirrored frame) */
  mirror: boolean;
  delegate: 'GPU' | 'CPU';
  /** AdaptiveQuality start level (0 = full) */
  startLevel: number;
  replaySeconds: number;
  /** spoken callouts and big post-swing results: the golfer cannot read the screen of a rear camera */
  callouts: boolean;
  bigResults: boolean;
  notes: string[];
};

export function profileFor(c: DeviceCaps, camera: CameraChoice): Profile {
  const f = c.features;
  const notes: string[] = [];
  let delegate: 'GPU' | 'CPU' = 'GPU';
  if (c.engine === 'gecko') {
    delegate = 'CPU';
    notes.push('Firefox: pose on the CPU (WASM); the WebGL delegate is slow there');
  } else if (!f.webgl2) {
    delegate = 'CPU';
    notes.push('no WebGL2: pose on the CPU (WASM)');
  }
  if (!f.wasmSimd) notes.push('no WASM SIMD: CPU pose will be slow');
  const lowMem = f.deviceMemoryGb !== null && f.deviceMemoryGb <= 2;
  const weak = (f.cores !== null && f.cores <= 4) || (f.deviceMemoryGb !== null && f.deviceMemoryGb <= 3);
  if (!f.rvfc) notes.push('no requestVideoFrameCallback (Firefox before 132, Safari before 15.4): frames are polled');
  if (c.os === 'ios') notes.push('iOS: tap Start (camera, audio and speech need a tap); turn off Center Stage');
  const rear = camera === 'rear';
  return {
    camera,
    width: rear ? 1920 : 1280,
    height: rear ? 1080 : 720,
    requestFps: 60,
    mirror: !rear,
    delegate,
    startLevel: c.mobile && weak ? 1 : 0,
    replaySeconds: lowMem ? 1.5 : 2,
    callouts: rear && f.speech !== false,
    bigResults: rear,
    notes,
  };
}
