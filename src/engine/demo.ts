// Demo mode: visitors without a camera (or who just want to look) watch the full pipeline run on a
// bundled clip, stepped frame by frame at real speed and looped. For now the clip is the rendered
// synthetic golfer and mat (scripts/make-demo-clip.mjs); a real clip of the user replaces it only
// after he approves it. The pipeline sees the clip's own setup, not the visitor's settings.
import { DEFAULTS, type Settings } from '../store/settings.ts';

export const DEMO_SETTINGS: Partial<Settings> = {
  handedness: DEFAULTS.handedness,
  heightCm: DEFAULTS.heightCm,
  matWidthCm: DEFAULTS.matWidthCm,
  matDepthCm: DEFAULTS.matDepthCm,
  ballLineCm: DEFAULTS.ballLineCm,
  manualCorners: null,
  matColor: DEFAULTS.matColor,
  calibration: {},
};

type CanPlay = { canPlayType(t: string): string };

/** VP9 WebM where it plays (Chromium, Firefox), else H.264 MP4 (Safari). */
export function demoClipUrl(v: CanPlay): string {
  return v.canPlayType('video/webm; codecs="vp9"') ? './demo/swing.webm' : './demo/swing.mp4';
}

export function demoSupported(v: CanPlay = typeof document !== 'undefined' ? document.createElement('video') : { canPlayType: () => '' }): boolean {
  return !!(v.canPlayType('video/webm; codecs="vp9"') || v.canPlayType('video/mp4; codecs="avc1.42E01E"'));
}
