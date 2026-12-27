// Mat profiles. Only the user's green-and-white brushed-fibre mat ships; the structure lets
// more mats be added later. Colour rules work on chromaticity (illumination invariant):
// excess green = G / (R + G + B) - 1/3. Green fibres sit near 0.2, the white side near 0.

export type MatProfile = {
  id: string;
  name: string;
  /** along the target line */
  widthCm: number;
  /** across the target line (towards the camera) */
  depthCm: number;
  /** minimum excess green for a mat pixel */
  minExcessGreen: number;
  /** minimum brightness (0-255 sum / 3) for a mat pixel, so deep shadow is not mat */
  minBrightness: number;
  /** drop in excess green (before - after) that counts as brushed (green -> white) */
  divotDrop: number;
};

export const DEFAULT_MAT: MatProfile = {
  id: 'green-white-brush',
  name: 'Green-and-white brush mat',
  widthCm: 60,
  depthCm: 30,
  minExcessGreen: 0.08,
  minBrightness: 25,
  divotDrop: 0.07,
};

export const MAT_PROFILES: MatProfile[] = [DEFAULT_MAT];

export function withSize(p: MatProfile, widthCm: number, depthCm: number): MatProfile {
  return { ...p, widthCm, depthCm };
}
