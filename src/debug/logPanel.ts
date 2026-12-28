// ?debug=1: an on-screen log for devices without a console (iPad Safari). The last 50 console
// messages, errors and unhandled rejections, newest last, in a small panel that can be folded,
// copied and cleared. Installed before the app renders (main.tsx), so start-up errors show too.

export type LogLine = { t: number; level: string; text: string };
const MAX = 50;

export function installLogPanel(): LogLine[] {
  const lines: LogLine[] = [];
  (window as unknown as { __swingcamLog: LogLine[] }).__swingcamLog = lines;
  const t0 = performance.now();
  let render = () => {};
  const push = (level: string, args: unknown[]) => {
    const text = args.map(fmt).join(' ');
    lines.push({ t: (performance.now() - t0) / 1000, level, text: text.length > 600 ? text.slice(0, 600) + '…' : text });
    if (lines.length > MAX) lines.shift();
    render();
  };
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      orig(...args);
      push(level, args);
    };
  }
  window.addEventListener('error', (e) => push('error', [`uncaught: ${e.message}${e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : ''}`]));
  window.addEventListener('unhandledrejection', (e) => push('error', ['unhandled rejection:', e.reason]));

  const box = document.createElement('div');
  box.dataset.testid = 'debug-log';
  box.setAttribute('role', 'log');
  box.style.cssText =
    'position:fixed;z-index:9999;left:4px;bottom:4px;width:min(36rem,calc(100% - 8px));max-height:40vh;display:flex;flex-direction:column;' +
    'background:rgba(0,0,0,.85);color:#e6edf7;font:11px/1.35 ui-monospace,monospace;border:1px solid #5eead4;border-radius:8px;';
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;gap:8px;align-items:center;padding:4px 6px;border-bottom:1px solid #334;';
  const title = document.createElement('span');
  title.style.flex = '1';
  const body = document.createElement('pre');
  body.style.cssText = 'margin:0;padding:4px 6px;overflow:auto;white-space:pre-wrap;word-break:break-word;';
  const btn = (label: string, on: () => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'padding:2px 8px;border-radius:6px;background:#1f2937;color:inherit;border:0;';
    b.onclick = on;
    bar.appendChild(b);
    return b;
  };
  bar.appendChild(title);
  let open = true;
  const fold = btn('Hide', () => {
    open = !open;
    body.style.display = open ? '' : 'none';
    fold.textContent = open ? 'Hide' : 'Show';
  });
  btn('Copy', () => void navigator.clipboard?.writeText(lines.map(line).join('\n')).catch(() => {}));
  btn('Clear', () => {
    lines.length = 0;
    render();
  });
  box.append(bar, body);
  render = () => {
    const errs = lines.filter((l) => l.level === 'error').length;
    title.textContent = `debug log · ${lines.length} lines · ${errs} errors`;
    body.textContent = lines.map(line).join('\n');
    body.scrollTop = body.scrollHeight;
  };
  const mount = () => document.body.appendChild(box);
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
  render();
  push('info', [`debug log on · ${navigator.userAgent}`]);
  return lines;
}

function line(l: LogLine) {
  return `${l.t.toFixed(1).padStart(6)} ${l.level === 'log' ? '' : l.level.toUpperCase() + ' '}${l.text}`;
}

function fmt(a: unknown): string {
  if (a instanceof Error) return `${a.name}: ${a.message}`;
  if (typeof a === 'string') return a;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
}
