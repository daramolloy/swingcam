// Device and browser detection, the per-device profile and the camera constraint chain.
import { describe, expect, it } from 'vitest';
import { parseUA, profileFor, type DeviceCaps, type Features } from '../../src/device/caps.ts';
import { cameraAttempts, isRetryable } from '../../src/camera/constraints.ts';

const UA = {
  ipadSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidSamsung: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  linuxChrome: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const FEAT: Features = { rvfc: true, webgl2: true, wasmSimd: true, speech: true, wakeLock: true, standalone: false, touch: false, deviceMemoryGb: 8, cores: 8, captureStream: true };
const caps = (ua: string, touch = 0, f: Partial<Features> = {}): DeviceCaps => ({ ...parseUA(ua, touch), features: { ...FEAT, ...f } });

describe('parseUA', () => {
  it('tells an iPad (desktop-class Safari UA with touch) from a Mac', () => {
    expect(parseUA(UA.ipadSafari, 5)).toMatchObject({ os: 'ios', browser: 'safari', engine: 'webkit', mobile: true });
    expect(parseUA(UA.macSafari, 0)).toMatchObject({ os: 'mac', browser: 'safari', engine: 'webkit', mobile: false });
  });

  it('treats every iOS browser as WebKit', () => {
    expect(parseUA(UA.iphoneChrome, 5)).toMatchObject({ os: 'ios', browser: 'chrome', engine: 'webkit', mobile: true });
    expect(parseUA(UA.iphoneSafari, 5)).toMatchObject({ os: 'ios', browser: 'safari', engine: 'webkit' });
  });

  it('knows Android Chrome, Samsung Internet and Firefox', () => {
    expect(parseUA(UA.androidChrome, 5)).toMatchObject({ os: 'android', browser: 'chrome', engine: 'blink', mobile: true });
    expect(parseUA(UA.androidSamsung, 5)).toMatchObject({ os: 'android', browser: 'samsung', engine: 'blink' });
    expect(parseUA(UA.androidFirefox, 5)).toMatchObject({ os: 'android', browser: 'firefox', engine: 'gecko', mobile: true });
  });

  it('knows desktop Chrome, Edge, Firefox and Safari', () => {
    expect(parseUA(UA.winChrome)).toMatchObject({ os: 'windows', browser: 'chrome', engine: 'blink', mobile: false });
    expect(parseUA(UA.winEdge)).toMatchObject({ os: 'windows', browser: 'edge', engine: 'blink' });
    expect(parseUA(UA.winFirefox)).toMatchObject({ os: 'windows', browser: 'firefox', engine: 'gecko' });
    expect(parseUA(UA.linuxChrome)).toMatchObject({ os: 'linux', browser: 'chrome' });
  });
});

describe('profileFor', () => {
  it('starts on the GPU (WebGL) where it is good and on the CPU (WASM) on Firefox or without WebGL2', () => {
    expect(profileFor(caps(UA.winChrome), 'front').delegate).toBe('GPU');
    expect(profileFor(caps(UA.ipadSafari, 5), 'front').delegate).toBe('GPU');
    expect(profileFor(caps(UA.winFirefox), 'front').delegate).toBe('CPU');
    expect(profileFor(caps(UA.androidChrome, 5, { webgl2: false }), 'front').delegate).toBe('CPU');
  });

  it('asks for 60 fps and sizes the replay buffer in seconds, shorter on low-memory devices', () => {
    const p = profileFor(caps(UA.androidChrome, 5), 'front');
    expect(p.requestFps).toBe(60);
    expect(p.replaySeconds).toBe(2);
    expect(profileFor(caps(UA.androidChrome, 5, { deviceMemoryGb: 2 }), 'front').replaySeconds).toBe(1.5);
  });

  it('rear best-accuracy mode asks for a higher resolution and turns on callouts and big results', () => {
    const front = profileFor(caps(UA.ipadSafari, 5), 'front');
    const rear = profileFor(caps(UA.ipadSafari, 5), 'rear');
    expect(front.width).toBe(1280);
    expect(rear.width).toBe(1920);
    expect(rear.height).toBe(1080);
    expect(rear.mirror).toBe(false);
    expect(front.mirror).toBe(true);
    expect(rear.callouts && rear.bigResults).toBe(true);
    expect(front.callouts).toBe(false);
  });

  it('starts low-core or low-memory phones one quality level down', () => {
    expect(profileFor(caps(UA.androidChrome, 5, { cores: 4, deviceMemoryGb: 3 }), 'front').startLevel).toBe(1);
    expect(profileFor(caps(UA.winChrome), 'front').startLevel).toBe(0);
  });
});

describe('cameraAttempts', () => {
  it('front: ideal facing user, resolution and frame rate first, then progressively looser', () => {
    const a = cameraAttempts('front', { width: 1280, height: 720, fps: 60 });
    expect(a[0]).toEqual({ facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } });
    expect(a[a.length - 1]).toBe(true);
    // never an exact frame rate or resolution (iOS and Firefox reject or pick odd modes)
    for (const c of a) if (c !== true) expect(JSON.stringify(c)).not.toMatch(/exact.*(frameRate|width|height)|"(min|max)"/);
  });

  it('rear: exact environment first (so a laptop does not silently give the webcam), then ideal', () => {
    const a = cameraAttempts('rear', { width: 1920, height: 1080, fps: 60 });
    expect(a[0]).toMatchObject({ facingMode: { exact: 'environment' }, width: { ideal: 1920 } });
    expect(a[1]).toMatchObject({ facingMode: { ideal: 'environment' } });
    expect(a[a.length - 1]).toBe(true);
  });

  it('a chosen device id wins over the facing mode', () => {
    const a = cameraAttempts('rear', { width: 1920, height: 1080, fps: 60, deviceId: 'abc' });
    expect(a[0]).toMatchObject({ deviceId: { exact: 'abc' } });
    expect((a[0] as MediaTrackConstraints).facingMode).toBeUndefined();
  });

  it('retries only on constraint errors, never on a denied permission', () => {
    const err = (name: string) => Object.assign(new Error(name), { name });
    expect(isRetryable(err('OverconstrainedError'))).toBe(true);
    expect(isRetryable(err('NotFoundError'))).toBe(true);
    expect(isRetryable(err('NotReadableError'))).toBe(true);
    expect(isRetryable(err('NotAllowedError'))).toBe(false);
    expect(isRetryable(err('SecurityError'))).toBe(false);
  });
});
