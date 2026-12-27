// Honest numbers: each metric is badged measured / estimated / modelled, and each shot gets a
// confidence score from what the pipeline actually saw. Pure functions over existing shot fields.

export type Badge = "measured" | "estimated" | "modelled";
export type MetricKey =
  | "tempo" | "backswing" | "downswing" | "sway"
  | "lowPoint" | "path" | "face" | "strike"
  | "clubSpeed" | "ballSpeed" | "launch" | "spin" | "carry" | "offline" | "apex" | "shape";

export type BadgeContext = { divotFound: boolean; speedSource: string };

/** measured: read directly from the camera (pose timing, the brush mark); estimated: inferred from
 * what was seen with a model in between; modelled: the result of the launch and flight model. */
export function badgeFor(key: MetricKey, ctx: BadgeContext): Badge {
  switch (key) {
    case "tempo": case "backswing": case "downswing": case "sway":
      return "measured";
    case "lowPoint": case "path":
      return ctx.divotFound ? "measured" : "modelled";
    case "face": case "strike":
      return "estimated";
    case "clubSpeed":
      return ctx.speedSource === "default" ? "modelled" : "estimated";
    default:
      return "modelled";
  }
}

export type ConfidenceInput = {
  divotFound: boolean;
  speedSource: string;
  speedSightings: number;
  matSource: "auto" | "manual" | null;
  fps: number;
  tempo: number;
};
export type Confidence = { score: number; level: "low" | "medium" | "high"; reasons: string[] };

export function shotConfidence(c: ConfidenceInput): Confidence {
  let s = 1;
  const reasons: string[] = [];
  const cut = (k: number, why: string) => { s *= k; reasons.push(why); };
  if (!c.divotFound) cut(0.6, "no brush mark found");
  if (c.speedSource === "wrist") cut(0.75, "speed from the wrist, not the clubhead");
  else if (c.speedSource === "default") cut(0.4, "no club speed seen");
  else if (c.speedSightings < 3) cut(0.85, "few clubhead sightings");
  if (!c.matSource) cut(0.7, "mat not locked");
  if (c.fps > 0 && c.fps < 45) cut(0.85, `${Math.round(c.fps)} fps camera`);
  if (!(c.tempo >= 1.5 && c.tempo <= 5)) cut(0.8, "unusual tempo");
  const score = Math.max(0, Math.min(1, s));
  return { score, level: score >= 0.75 ? "high" : score >= 0.45 ? "medium" : "low", reasons };
}
