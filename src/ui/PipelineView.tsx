// Pipeline view: the nine stages one by one, each with its picture, its numbers and a status
// (green / amber / red / idle) with a one-line reason, so the first red stage shows where it
// breaks. Sources: the live camera (refreshed every second), the last swing, or a diagnostics
// file loaded back in. Nothing runs while it is closed.
import { useEffect, useMemo, useRef, useState } from 'react';
import { inputFromDiagnostics } from '../debug/capture.ts';
import { firstRed, runStages, STAGE_ORDER, type MatData, type PipelineInput, type Stage, type StageId } from '../debug/pipeline.ts';
import type { CV } from '../vision/cv.ts';
import { versionLabel } from '../version.ts';
import { drawStage, STATUS_COLOR } from './pipelineDraw.ts';

type Source = 'live' | 'swing' | 'file';
const CANVAS_W = 1040, CANVAS_H = 600;
const STATUS_TEXT = { green: 'OK', amber: 'check', red: 'broken', idle: 'waiting' } as const;

export function PipelineView(props: {
  cv: CV | null;
  live: boolean;
  hasSwing: boolean;
  getLive: () => PipelineInput | null;
  getSwing: () => PipelineInput | null;
  onSave: (inp: PipelineInput | null) => void;
  onClose: () => void;
  /** open at this stage (the health card's rows) */
  initialStage?: StageId | null;
  /** the live mat tools over the preview: learn the colour from a tap, drag the corners */
  onMatTools?: () => void;
  onCorners?: () => void;
}) {
  const [source, setSource] = useState<Source>(props.hasSwing ? 'swing' : 'live');
  const [input, setInput] = useState<PipelineInput | null>(null);
  const [fileInput, setFileInput] = useState<PipelineInput | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [sel, setSel] = useState(() => Math.max(0, props.initialStage ? STAGE_ORDER.indexOf(props.initialStage) : 0));
  const [error, setError] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  // compute the stages for the chosen source (live: every second)
  useEffect(() => {
    let stop = false;
    const run = () => {
      if (stop) return;
      try {
        const p = propsRef.current;
        const inp = source === 'live' ? p.getLive() : source === 'swing' ? p.getSwing() : fileInput;
        setInput(inp);
        setStages(inp ? runStages(inp, p.cv) : []);
        setError(inp ? '' : source === 'file' ? 'Load a diagnostics file' : source === 'swing' ? 'No swing yet' : 'Camera not running');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    run();
    if (source !== 'live') return () => { stop = true; };
    const id = setInterval(run, 1000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [source, fileInput, props.cv]);

  const stage = stages[sel] ?? null;
  const red = useMemo(() => firstRed(stages), [stages]);

  useEffect(() => {
    if (canvasRef.current && stage) drawStage(canvasRef.current, stage);
  }, [stage]);

  // test and orchestrator hook: what the view shows
  useEffect(() => {
    (window as unknown as { __swingcamPipeline: unknown }).__swingcamPipeline = {
      source,
      label: input?.label ?? '',
      stages: stages.map((s) => ({ id: s.id, status: s.status, reason: s.reason, metrics: s.metrics })),
    };
  }, [stages, input, source]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') setSel((i) => Math.min(8, i + 1));
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') setSel((i) => Math.max(0, i - 1));
      if (e.key === 'Escape') propsRef.current.onClose();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  async function loadFile(f: File) {
    try {
      setError('Loading…');
      const inp = await inputFromDiagnostics(f, f.name);
      setFileInput(inp);
      setSource('file');
      setSel(red ? red.n - 1 : 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const tab = (s: Source, text: string, enabled = true) => (
    <button
      data-testid={`pipeline-source-${s}`}
      disabled={!enabled}
      className={`px-3 py-1.5 rounded-full text-sm font-medium transition ${source === s ? 'bg-white text-black' : 'text-neutral-300 hover:bg-white/10 disabled:opacity-35'}`}
      onClick={() => (s === 'file' ? fileRef.current?.click() : setSource(s))}
    >
      {text}
    </button>
  );

  return (
    <div data-testid="pipeline" className="fixed inset-0 z-30 bg-[#070a0e] text-neutral-100 flex flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-white/10">
        <div className="mr-2">
          <div className="text-lg font-bold tracking-tight">Pipeline</div>
          <div data-testid="pipeline-label" className="text-[11px] text-neutral-400 font-mono">{input?.label ?? '—'} · {versionLabel()}</div>
        </div>
        <div className="flex gap-1 p-1 rounded-full bg-white/5">
          {tab('live', 'Live', props.live)}
          {tab('swing', 'Last swing', props.hasSwing)}
          {tab('file', fileInput ? 'File ✓' : 'Load file…')}
        </div>
        <input
          ref={fileRef}
          data-testid="pipeline-file"
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadFile(f); e.target.value = ''; }}
        />
        <div className="flex-1" />
        {red ? (
          <button data-testid="pipeline-breaks" className="px-3 py-1 rounded-full bg-red-500/90 text-sm font-semibold" onClick={() => setSel(red.n - 1)}>
            Breaks at {red.n}. {red.title}
          </button>
        ) : stages.length ? (
          <span className="px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-sm font-semibold">No broken stage</span>
        ) : null}
        <button className="px-3 py-1 rounded-full bg-white/10 text-sm" onClick={() => props.onSave(input)}>Save diagnostics</button>
        <button data-testid="pipeline-close" aria-label="Close" className="w-11 h-11 rounded-full bg-white/10" onClick={props.onClose}>✕</button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col md:flex-row portrait:flex-col">
        {/* stage list: a column in landscape, a chip rail in portrait */}
        <ol className="md:w-80 portrait:w-auto shrink-0 flex md:flex-col portrait:flex-row gap-1 p-2 overflow-auto md:border-r portrait:border-r-0 border-white/10">
          {stages.map((s, i) => (
            <li key={s.id} className="shrink-0">
              <button
                data-testid={`stage-${s.id}`}
                data-status={s.status}
                className={`w-full text-left flex gap-3 items-start rounded-xl px-3 py-2 transition ${i === sel ? 'bg-white/10 ring-1 ring-white/20' : 'hover:bg-white/5'}`}
                onClick={() => setSel(i)}
              >
                <span className="mt-0.5 w-6 h-6 shrink-0 rounded-full grid place-items-center text-xs font-bold text-black" style={{ background: STATUS_COLOR[s.status] }}>{s.n}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{s.title}</span>
                  <span className={`block text-xs text-neutral-400 ${i === sel ? '' : 'truncate md:max-w-56 portrait:hidden'}`}>{s.reason}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>

        <main className="flex-1 min-h-0 overflow-y-auto p-4">
          {error && !stage && <p className="text-neutral-400">{error}</p>}
          {stage && (
            <div data-testid="stage-card" data-stage={stage.id} data-status={stage.status} className="max-w-[1100px] mx-auto space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-2xl font-bold tracking-tight">{stage.n}. {stage.title}</span>
                <span data-testid="stage-status" className="px-2.5 py-0.5 rounded-full text-xs font-bold text-black uppercase tracking-wide" style={{ background: STATUS_COLOR[stage.status] }}>
                  {STATUS_TEXT[stage.status]}
                </span>
                <span data-testid="stage-reason" className="text-sm text-neutral-300">{stage.reason}</span>
              </div>
              <canvas ref={canvasRef} data-testid="stage-canvas" width={CANVAS_W} height={CANVAS_H} className="w-full h-auto rounded-2xl bg-[#0b0f14]" />
              {stage.id === 'mat' && <MatDetails data={stage.data as MatData} onMatTools={props.onMatTools} onCorners={props.onCorners} />}
              <dl className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-2">
                {stage.metrics.map((m) => (
                  <div key={m.label} className="rounded-xl bg-white/5 px-3 py-2">
                    <dt className="text-[10px] uppercase tracking-wider text-neutral-400">{m.label}{m.est && <span title="estimate"> · estimate</span>}</dt>
                    <dd className="text-sm font-medium tabular-nums">{m.value}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex items-center gap-2 pt-1">
                <button data-testid="stage-prev" disabled={sel === 0} className="px-4 py-2 rounded-xl bg-white/10 disabled:opacity-30" onClick={() => setSel(sel - 1)}>← Back</button>
                <span className="text-sm text-neutral-400 tabular-nums">{sel + 1} of {stages.length}</span>
                <button data-testid="stage-next" disabled={sel === stages.length - 1} className="px-4 py-2 rounded-xl bg-white/10 disabled:opacity-30" onClick={() => setSel(sel + 1)}>Next →</button>
                {error && <span className="text-sm text-red-300">{error}</span>}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

const CAND_DOT = { chosen: 'bg-green-500', rejected: 'bg-red-500', 'not used': 'bg-neutral-400' } as const;

/** Mat stage extras (what Mat debug showed): the colour thresholds, every candidate with why it
 *  was chosen or rejected, and the live tools. */
function MatDetails({ data, onMatTools, onCorners }: { data: MatData; onMatTools?: () => void; onCorners?: () => void }) {
  const d = data.debug;
  return (
    <div data-testid="pipeline-mat-details" className="rounded-xl bg-white/5 px-3 py-2 space-y-2">
      {d && (
        <>
          <p className="text-xs text-neutral-300">
            Thresholds: hue {d.color.hueMin}–{d.color.hueMax}°, sat ≥ {d.color.satMin}, value ≥ {d.color.valMin}, area ≥ {d.color.minAreaPct}% · mask {d.maskPct.toFixed(1)}% of the frame
          </p>
          <ol data-testid="pipeline-mat-candidates" className="space-y-1 text-xs max-h-40 overflow-y-auto">
            {d.candidates.length === 0 && <li className="text-neutral-400">no green areas</li>}
            {d.candidates.map((c, i) => (
              <li key={i} className="flex gap-2 items-start">
                <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${CAND_DOT[c.status]}`} />
                <span><b>#{i + 1}</b> {c.areaPct.toFixed(1)}% · fill {(100 * c.fill).toFixed(0)}% · {c.status}: {c.reason}</span>
              </li>
            ))}
          </ol>
        </>
      )}
      {(onMatTools || onCorners) && (
        <div className="flex flex-wrap gap-2">
          {onMatTools && <button data-testid="pipeline-mat-tools" className="px-4 min-h-11 rounded-xl bg-white/10 text-sm" onClick={onMatTools}>Live mat tools (learn the colour)</button>}
          {onCorners && <button data-testid="pipeline-mat-corners" className="px-4 min-h-11 rounded-xl bg-white/10 text-sm" onClick={onCorners}>Drag the corners</button>}
        </div>
      )}
    </div>
  );
}
