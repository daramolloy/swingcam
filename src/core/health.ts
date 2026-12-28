// One place for health: camera, placement, pose, mat, lighting, swing detector, version. Each row has a
// status, a value, a short reason and at most one action that helps. The top bar shows only the
// worst of them as one chip: Ready (green), Check (amber) or Problem (red). Pure (no DOM).
import { PLACEMENT_SENTENCE } from './placement.ts';

export type HealthStatus = 'ok' | 'warn' | 'bad' | 'idle';
export type HealthAction = 'resume' | 'refit' | 'pipeline';
export type HealthRowId = 'camera' | 'placement' | 'pose' | 'mat' | 'light' | 'swing' | 'version';
export type HealthRow = {
  id: HealthRowId;
  label: string;
  status: HealthStatus;
  value: string;
  reason: string;
  /** one action, only where it helps */
  action?: { kind: HealthAction; label: string };
  /** the Pipeline stage that explains this row */
  stage?: 'camera' | 'pose' | 'swing' | 'mat';
};

export type HealthInput = {
  live: boolean;
  camera: { fps: number; frames: number; width: number; height: number; lastFrameAgeMs: number | null; videoState: string; paused: boolean };
  pose: { delegate: string; ms: number; frames: number; detected: number; error: string };
  mat: { mode: 'mat' | 'noMat'; cvReady: boolean; fit: boolean; source: 'auto' | 'manual' | 'none'; warning: string; notice: string; reason: string; pxPerCm: number | null };
  /** mean luma 0-255 of the picture, null when unknown */
  luma: number | null;
  flow: { phase: string; waiting: string } | null;
  /** face-on or down the target line (core/placement.ts) */
  placement?: { verdict: 'face-on' | 'down-the-line' | 'unknown'; reason: string };
  version: string;
};

export const CHIP: Record<'ok' | 'warn' | 'bad', { word: string; color: string }> = {
  ok: { word: 'Ready', color: 'var(--accent)' },
  warn: { word: 'Check', color: 'var(--amber, #f59e0b)' },
  bad: { word: 'Problem', color: 'var(--danger, #ef4444)' },
};

const f0 = (v: number) => v.toFixed(0);
const FACE_ON = PLACEMENT_SENTENCE;

export function healthRows(h: HealthInput): HealthRow[] {
  const rows: HealthRow[] = [];
  const c = h.camera;
  // camera
  if (!h.live) rows.push({ id: 'camera', label: 'Camera', status: 'idle', value: 'off', reason: 'start the camera' });
  else {
    const age = c.lastFrameAgeMs;
    let status: HealthStatus = 'ok', reason = 'frames arriving';
    let action: HealthRow['action'];
    // a paused element is only a problem when the frames stop too (a stepped clip pauses on purpose)
    if (c.paused && (age === null || age > 2000)) [status, reason, action] = ['bad', 'video paused', { kind: 'resume', label: 'Resume' }];
    else if (c.frames === 0) [status, reason] = ['bad', 'no frames yet'];
    else if (age !== null && age > 2000) [status, reason, action] = ['bad', `no new frame for ${(age / 1000).toFixed(0)} s`, { kind: 'resume', label: 'Resume' }];
    else if (c.fps > 0 && c.fps < 24) [status, reason] = ['warn', `${f0(c.fps)} fps: more light lets the camera run faster`];
    rows.push({ id: 'camera', label: 'Camera', status, value: `${c.fps.toFixed(0)} fps · ${c.frames} frames${c.width ? ` · ${c.width}×${c.height}` : ''}`, reason, action, stage: 'camera' });
  }
  // placement: face-on, not down the target line
  const pl = h.placement;
  if (!h.live || !pl || pl.verdict === 'unknown') rows.push({ id: 'placement', label: 'Placement', status: 'idle', value: '—', reason: h.live ? 'step into view, head to feet' : 'waits for the camera' });
  else if (pl.verdict === 'down-the-line') rows.push({ id: 'placement', label: 'Placement', status: 'bad', value: 'down the line', reason: `${FACE_ON} (${pl.reason})` });
  else rows.push({ id: 'placement', label: 'Placement', status: 'ok', value: 'face-on', reason: 'the ball flies across the picture' });
  // pose
  if (!h.live) rows.push({ id: 'pose', label: 'Pose', status: 'idle', value: '—', reason: 'waits for the camera' });
  else {
    const p = h.pose;
    let status: HealthStatus = 'ok', reason = 'tracking';
    if (p.error) [status, reason] = ['bad', p.error];
    else if (p.frames === 0) [status, reason] = ['idle', 'loading the pose model'];
    else if (p.detected === 0) [status, reason] = ['warn', 'nobody in view yet'];
    else if (p.ms > 60) [status, reason] = ['warn', `slow (${f0(p.ms)} ms a frame)`];
    rows.push({ id: 'pose', label: 'Pose', status, value: `${p.delegate || '—'} · ${p.frames ? `${f0(p.ms)} ms` : '—'}`, reason, stage: 'pose', action: status === 'bad' ? { kind: 'pipeline', label: 'Stages' } : undefined });
  }
  // mat
  const m = h.mat;
  if (m.mode === 'noMat') rows.push({ id: 'mat', label: 'Mat', status: 'idle', value: 'not used', reason: 'no-mat mode (Settings)' });
  else if (!h.live) rows.push({ id: 'mat', label: 'Mat', status: 'idle', value: '—', reason: 'waits for the camera' });
  else if (!m.cvReady) rows.push({ id: 'mat', label: 'Mat', status: 'idle', value: '—', reason: 'loading the mat finder' });
  else {
    let status: HealthStatus, value: string, reason: string;
    if (m.warning) [status, reason] = ['warn', m.warning];
    else if (!m.fit) [status, reason] = ['warn', m.reason || 'mat not found'];
    else [status, reason] = ['ok', m.notice || (m.source === 'manual' ? 'your corners' : 'found and locked')];
    if (!m.fit) value = 'not found';
    else value = m.source === 'manual' ? '(manual) corners' : `✓ locked${m.pxPerCm ? ` · ${(10 / m.pxPerCm).toFixed(1)} mm/px` : ''}`;
    rows.push({ id: 'mat', label: 'Mat', status, value, reason, stage: 'mat', action: { kind: 'refit', label: 'Re-fit mat' } });
  }
  // lighting
  if (!h.live || h.luma === null) rows.push({ id: 'light', label: 'Light', status: 'idle', value: '—', reason: 'waits for the camera' });
  else {
    const l = h.luma;
    const [status, reason]: [HealthStatus, string] = l < 50 ? ['warn', 'dark: add light'] : l > 215 ? ['warn', 'very bright: some of the picture is blown out'] : ['ok', 'good'];
    rows.push({ id: 'light', label: 'Light', status, value: `${f0(l)}/255`, reason, stage: 'camera' });
  }
  // swing detector
  if (!h.live || !h.flow) rows.push({ id: 'swing', label: 'Swing', status: 'idle', value: '—', reason: 'waits for the camera' });
  else rows.push({ id: 'swing', label: 'Swing', status: 'ok', value: h.flow.phase, reason: h.flow.waiting, stage: 'swing' });
  rows.push({ id: 'version', label: 'Version', status: 'ok', value: h.version, reason: '' });
  return rows;
}

/** The chip: the worst row (idle rows do not count; all idle reads Ready only once live). */
export function healthSummary(rows: HealthRow[]): 'ok' | 'warn' | 'bad' {
  if (rows.some((r) => r.status === 'bad')) return 'bad';
  if (rows.some((r) => r.status === 'warn')) return 'warn';
  return 'ok';
}
