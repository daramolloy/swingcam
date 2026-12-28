// Standard drills: each run is a fixed number of shots judged one by one; score = hits (rungs
// climbed for the carry ladder), best streak = longest run of consecutive hits.
import type { Shape } from "./launch.ts";
import { YD } from "./rk4.ts";

export type DrillId = "lowpoint" | "tempo" | "shape" | "sway" | "ladder";
export type DrillShot = { lowPointCm: number | null; tempo: number; shape: Shape | null; swayHeadCm: number | null; carryM: number };
export type DrillRun = { id: DrillId; at: number; results: boolean[]; score: number; bestStreak: number; streak: number; rung: number; done: boolean };
export type Judgement = { ok: boolean; target: string; detail: string; targetM?: number };

export const LADDER_YD = [50, 75, 100, 125, 150];
const LADDER_TOL_YD = 7;

export const DRILLS: { id: DrillId; name: string; blurb: string; shots: number }[] = [
  { id: "lowpoint", name: "Low-point zone", blurb: "Bottom out 0 to 8 cm ahead of the ball line.", shots: 10 },
  { id: "tempo", name: "Tempo 3:1", blurb: "Backswing three times the downswing, within 0.3.", shots: 10 },
  { id: "shape", name: "Shape the shot", blurb: "Five draws, then five fades.", shots: 10 },
  { id: "sway", name: "Sway limit", blurb: "Keep the head within 5 cm of address.", shots: 10 },
  { id: "ladder", name: "Carry ladder", blurb: `Climb ${LADDER_YD.join(", ")} yd, within ${LADDER_TOL_YD} yd each.`, shots: 10 },
];

export const drillById = (id: DrillId) => DRILLS.find((d) => d.id === id)!;

export function newRun(id: DrillId, at: number): DrillRun {
  return { id, at, results: [], score: 0, bestStreak: 0, streak: 0, rung: 0, done: false };
}

const f1 = (v: number) => (v >= 0 ? "+" : "") + v.toFixed(1);

export function judge(run: DrillRun, s: DrillShot): Judgement {
  switch (run.id) {
    case "lowpoint": {
      const lp = s.lowPointCm;
      return { ok: lp !== null && lp >= 0 && lp <= 8, target: "0 to +8 cm", detail: lp === null ? "no mark" : `${f1(lp)} cm` };
    }
    case "tempo":
      return { ok: Math.abs(s.tempo - 3) <= 0.3, target: "3.0:1 ± 0.3", detail: `${s.tempo.toFixed(1)}:1` };
    case "shape": {
      const want: Shape = run.results.length < 5 ? "draw" : "fade";
      return { ok: s.shape === want, target: want === "draw" ? "Draw" : "Fade", detail: s.shape ?? "—" };
    }
    case "sway": {
      const v = s.swayHeadCm;
      return { ok: v !== null && Math.abs(v) <= 5, target: "≤ 5 cm", detail: v === null ? "—" : `${Math.abs(v).toFixed(1)} cm` };
    }
    case "ladder": {
      const yd = LADDER_YD[Math.min(run.rung, LADDER_YD.length - 1)];
      return { ok: Math.abs(s.carryM / YD - yd) <= LADDER_TOL_YD, target: `${yd} yd`, detail: `${(s.carryM / YD).toFixed(0)} yd`, targetM: yd * YD };
    }
  }
}

export function step(run: DrillRun, s: DrillShot): DrillRun {
  if (run.done) return run;
  const { ok } = judge(run, s);
  const results = [...run.results, ok];
  const streak = ok ? run.streak + 1 : 0;
  const rung = run.id === "ladder" && ok ? run.rung + 1 : run.rung;
  const score = run.id === "ladder" ? rung : results.filter(Boolean).length;
  const done = results.length >= drillById(run.id).shots || (run.id === "ladder" && rung >= LADDER_YD.length);
  return { ...run, results, streak, bestStreak: Math.max(run.bestStreak, streak), rung, score, done };
}

/** Maximum score of a drill (for "7 / 10"). */
export const maxScore = (id: DrillId) => (id === "ladder" ? LADDER_YD.length : drillById(id).shots);
