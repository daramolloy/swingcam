// Body-based scale. Segment ratios from anthropometric tables (Drillis & Contini):
// shoulder height 0.818 H, hip (greater trochanter) 0.530 H, so shoulder-to-hip is 0.288 H.
export const TORSO_PER_HEIGHT = 0.288;
/** Shoulder to wrist (arm hanging) is about 0.335 H (shoulder 0.818 H, wrist 0.485 H). */
export const ARM_PER_HEIGHT = 0.335;

/** Centimetres per torso unit for a golfer of `heightCm`. */
export const cmPerTorso = (heightCm: number) => TORSO_PER_HEIGHT * heightCm;
