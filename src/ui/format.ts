import { MPH, YD } from '../core/rk4.ts';

export const dist = (m: number, units: 'yards' | 'metres') => (units === 'yards' ? `${(m / YD).toFixed(0)} yd` : `${m.toFixed(0)} m`);
export const distNum = (m: number, units: 'yards' | 'metres') => (units === 'yards' ? m / YD : m);
export const offline = (m: number, units: 'yards' | 'metres') => {
  const v = units === 'yards' ? m / YD : m;
  if (Math.abs(v) < 0.5) return 'on line';
  return `${Math.abs(v).toFixed(0)} ${units === 'yards' ? 'yd' : 'm'} ${v > 0 ? 'R' : 'L'}`;
};
export const mph = (mps: number) => `${(mps / MPH).toFixed(0)} mph`;
export const signed = (v: number, d = 1) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;
