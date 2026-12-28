// The latest update status, for the UI (a tiny store: main.tsx writes, App reads).
import type { UpdateStatus } from './update.ts';

let current: UpdateStatus | '' = '';
const subs = new Set<(s: UpdateStatus | '') => void>();

export function setUpdateStatus(s: UpdateStatus) {
  current = s;
  subs.forEach((f) => f(s));
}

export function onUpdateStatus(f: (s: UpdateStatus | '') => void): () => void {
  subs.add(f);
  f(current);
  return () => subs.delete(f);
}
