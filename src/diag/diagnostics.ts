// "Save diagnostics": one zip with everything needed to see on the laptop what the device saw.
// Format (documented in the README, "Diagnostics file"):
//   diagnostics.json  format 'swingcam-diagnostics/1': version, device, probe, engine numbers,
//                     camera track settings, settings, mat status, mat fit candidates
//   frame.png         the current camera frame, full resolution, unmirrored
//   mask.png          the mat-colour mask after morphology (white = mat colour)
//   mat-debug.png     the frame with the mask, candidates and chosen quadrilateral drawn on it
//   pipeline/*        (when a Pipeline snapshot is given) the images of the "pipeline" key in
//                     diagnostics.json, so the Pipeline view can replay every stage on the laptop
import type { DebugInfo } from '../engine/engine.ts';
import type { MatStatus } from '../engine/matController.ts';
import type { Settings } from '../store/settings.ts';
import { drawMatDebug } from '../ui/matDebugDraw.ts';
import type { FitDebug } from '../vision/matFit.ts';
import { APP_VERSION } from '../version.ts';
import { makeZip, type ZipEntry } from './zip.ts';
import { serializeInput } from '../debug/capture.ts';
import type { Img, PipelineInput } from '../debug/pipeline.ts';

export const DIAG_FORMAT = 'swingcam-diagnostics/1';

export type DiagInput = {
  engine: DebugInfo | null;
  probeText: string;
  settings: Settings;
  mat: MatStatus | null;
  matDebug: FitDebug | null;
  frame: ImageData | null;
  track: MediaStreamTrack | null;
  /** a Pipeline snapshot (live, or with the last swing) to replay later */
  pipeline?: PipelineInput | null;
};

const r1 = (x: number) => Math.round(x * 10) / 10;

async function png(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, 0.85));
  if (!blob) throw new Error('PNG encoding failed');
  return new Uint8Array(await blob.arrayBuffer());
}

function imgCanvas(img: Img) {
  const c = canvasOf(img.width, img.height);
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return c;
}

function canvasOf(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function diagnosticsJson(d: DiagInput, now = new Date()) {
  const e = d.engine;
  const track = d.track;
  const fit = d.mat?.fit ?? null;
  return {
    format: DIAG_FORMAT,
    createdAt: now.toISOString(),
    version: APP_VERSION,
    device: {
      userAgent: navigator.userAgent,
      platform: (navigator as unknown as { platform?: string }).platform ?? '',
      screen: { width: screen.width, height: screen.height, dpr: devicePixelRatio, orientation: screen.orientation?.type ?? '' },
      viewport: { width: innerWidth, height: innerHeight },
      standalone: matchMedia('(display-mode: standalone)').matches,
    },
    probe: d.probeText,
    engine: e ? { camera: e.camera, pose: e.pose, video: e.video, errors: e.errors, state: e.state, flow: e.flow ?? null, swingRejects: e.swingRejects ?? [] } : null,
    camera: track
      ? { label: track.label, readyState: track.readyState, muted: track.muted, settings: track.getSettings(), capabilities: track.getCapabilities?.() ?? null }
      : null,
    settings: d.settings,
    mat: d.mat
      ? {
          source: d.mat.source,
          warning: d.mat.warning,
          reason: d.mat.reason,
          fitMs: r1(d.mat.fitMs),
          fit: fit ? { method: fit.method, corners: fit.corners.map((p) => ({ x: r1(p.x), y: r1(p.y) })), pxPerCm: r1(fit.pxPerCm * 100) / 100, mmPerPx: r1((10 / fit.pxPerCm) * 100) / 100, widthCm: fit.widthCm, depthCm: fit.depthCm } : null,
        }
      : null,
    matDebug: d.matDebug
      ? {
          width: d.matDebug.width,
          height: d.matDebug.height,
          maskPct: r1(d.matDebug.maskPct * 100) / 100,
          color: d.matDebug.color,
          reason: d.matDebug.reason,
          candidates: d.matDebug.candidates.map((c) => ({
            status: c.status,
            reason: c.reason,
            areaPct: r1(c.areaPct * 100) / 100,
            fill: r1(c.fill * 100) / 100,
            solidity: r1(c.solidity * 100) / 100,
            borderShare: r1(c.borderShare * 100) / 100,
            quad: c.quad?.map((p) => ({ x: r1(p.x), y: r1(p.y) })) ?? null,
          })),
        }
      : null,
    files: {
      'frame.png': d.frame ? 'camera frame, full resolution, unmirrored' : 'missing (camera not running)',
      'mask.png': d.matDebug ? 'mat-colour mask after morphology, white = mat colour' : 'missing',
      'mat-debug.png': d.frame && d.matDebug ? 'frame with mask (magenta), candidates (red rejected, grey not used) and the chosen quadrilateral (green)' : 'missing',
    },
  };
}

export async function buildDiagnostics(d: DiagInput, now = new Date()): Promise<{ file: File; json: ReturnType<typeof diagnosticsJson> }> {
  const json: ReturnType<typeof diagnosticsJson> & { pipeline?: unknown } = diagnosticsJson(d, now);
  const extra: ZipEntry[] = [];
  if (d.pipeline) {
    const s = serializeInput(d.pipeline);
    json.pipeline = s.json;
    for (const im of s.images) extra.push({ name: im.name, data: await png(imgCanvas(im.img), im.type) });
    (json.files as Record<string, string>)['pipeline/'] = `${s.images.length} images of the Pipeline snapshot (see the "pipeline" key)`;
  }
  const entries: ZipEntry[] = [{ name: 'diagnostics.json', data: new TextEncoder().encode(JSON.stringify(json)) }];
  if (d.frame) {
    const c = canvasOf(d.frame.width, d.frame.height);
    c.getContext('2d')!.putImageData(d.frame, 0, 0);
    entries.push({ name: 'frame.png', data: await png(c) });
    if (d.matDebug && d.matDebug.width === d.frame.width && d.matDebug.height === d.frame.height) {
      drawMatDebug(c.getContext('2d')!, d.matDebug);
      entries.push({ name: 'mat-debug.png', data: await png(c) });
    }
  }
  if (d.matDebug) {
    const m = canvasOf(d.matDebug.width, d.matDebug.height);
    const img = new ImageData(d.matDebug.width, d.matDebug.height);
    for (let i = 0; i < d.matDebug.mask.length; i++) {
      const v = d.matDebug.mask[i];
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    m.getContext('2d')!.putImageData(img, 0, 0);
    entries.push({ name: 'mask.png', data: await png(m) });
  }
  entries.push(...extra);
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  const zip = makeZip(entries, now);
  return { file: new File([zip], `swingcam-diag-${APP_VERSION.sha}-${stamp}.zip`, { type: 'application/zip' }), json };
}

/**
 * Hand the file to the share sheet (iOS: AirDrop, Mail, Save to Files) or download it.
 * iOS only allows share() during a tap; building the zip is async, so if the share is refused
 * the caller shows a "Share file" button whose tap calls this again with the built file.
 */
export async function shareOrDownload(file: File): Promise<'shared' | 'downloaded' | 'cancelled' | 'needs-tap'> {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: 'swingcam diagnostics' });
      return 'shared';
    } catch (e) {
      const name = (e as Error).name;
      if (name === 'AbortError') return 'cancelled';
      if (name === 'NotAllowedError') return 'needs-tap';
      // anything else: fall through to the download
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'downloaded';
}
