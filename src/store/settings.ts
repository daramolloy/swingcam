// User settings, kept in localStorage.
import type { Pt } from '../core/homography.ts';
import type { CustomMat } from '../vision/customMat.ts';
import { DEFAULT_MAT_COLOR, type MatColor } from '../vision/matColor.ts';

export type ClubId = 'PW' | '9i' | '8i' | '7i' | '6i' | '5i' | 'HY' | '3W' | 'DR';

export type Settings = {
  handedness: 'right' | 'left';
  units: 'yards' | 'metres';
  heightCm: number;
  matWidthCm: number;
  matDepthCm: number;
  /** ball position along the mat, cm from the trail-side end for a right-hander (image left) */
  ballLineCm: number;
  club: ClubId;
  chime: boolean;
  /** manual mat corners (image px, TL TR BR BL) for a camera resolution; null = auto fit */
  manualCorners: { w: number; h: number; corners: Pt[] } | null;
  /** per-club carry calibration: multiplier on the clubhead speed estimate */
  calibration: Partial<Record<ClubId, number>>;
  /** front (default) or rear: the rear 'best accuracy' mode, with spoken callouts and big results */
  camera: 'front' | 'rear';
  /** speak the results in the rear camera mode (Web Speech) */
  callouts: boolean;
  /** 'mat': divot, low point, path and the streak speed; 'noMat': tempo, sway, hand and club speed from the wrists, modelled flight */
  matMode: 'mat' | 'noMat';
  /** mat colour learned from a tap (null: the default green-and-white mat) */
  customMat: CustomMat | null;
  /** camera shutter time in seconds if known (null: assume the frame interval) */
  exposureS: number | null;
  /** mat colour thresholds for the auto fit (Settings, or learned from a tap in Mat debug) */
  matColor: MatColor;
  /** how strict the swing detector is (Settings > Swing detection) */
  swingSensitivity: 'strict' | 'normal' | 'relaxed';
};

export const DEFAULTS: Settings = {
  handedness: 'right',
  units: 'yards',
  heightCm: 175,
  matWidthCm: 60,
  matDepthCm: 30,
  ballLineCm: 30,
  club: '7i',
  chime: true,
  manualCorners: null,
  calibration: {},
  camera: 'front',
  callouts: true,
  matMode: 'mat',
  customMat: null,
  exposureS: null,
  matColor: DEFAULT_MAT_COLOR,
  swingSensitivity: 'normal',
};

const KEY = 'swingcam.settings.v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode: settings last for the session */
  }
}
