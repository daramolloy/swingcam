// OpenCV.js (Apache-2.0) access and Mat lifetime. Every cv.Mat the app makes goes through a
// MatScope and is deleted in `close()` (call it in a finally), so nothing leaks on the WASM heap.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;
type Deletable = { delete(): void; isDeleted?: () => boolean };

let live = 0;

/** Number of Mats created through a MatScope and not yet deleted (all scopes). */
export const liveMats = () => live;

export class MatScope {
  private items: Deletable[] = [];
  private baseline: number;
  readonly cv: CV;

  constructor(cv: CV) {
    this.cv = cv;
    this.baseline = live;
  }

  /** Track an object that must be deleted (Mat, MatVector, ...). */
  add<T extends Deletable>(m: T): T {
    this.items.push(m);
    live++;
    return m;
  }

  /** new cv.Mat(...args), tracked. */
  mat(...args: unknown[]) {
    return this.add(new this.cv.Mat(...args));
  }

  close() {
    for (const m of this.items.splice(0)) {
      try {
        m.delete();
      } catch {
        /* already deleted */
      }
      live--;
    }
  }

  /** Mats created since this scope opened that are still alive (0 after every close()). */
  leaked() {
    return live - this.baseline;
  }
}

/** Run `fn` with a scope that is always closed. */
export function withScope<R>(cv: CV, fn: (s: MatScope) => R): R {
  const s = new MatScope(cv);
  try {
    return fn(s);
  } finally {
    s.close();
  }
}

let loading: Promise<CV> | null = null;

/** Browser: load public/vendor/opencv.js (13 MB, same origin) on first use. */
export function loadCv(): Promise<CV> {
  loading ??= new Promise<CV>((resolve, reject) => {
    const w = window as unknown as { cv?: CV };
    // the Emscripten module is a thenable: drop then() before resolving with it
    const ok = (cv: CV) => {
      delete cv.then;
      resolve(cv);
    };
    const done = () => {
      const cv = w.cv;
      if (cv?.Mat) return ok(cv);
      // this build sets window.cv to a promise of the initialised module
      if (typeof cv?.then === "function") return void cv.then((m: CV) => ok(m), reject);
      cv.onRuntimeInitialized = () => ok(cv);
    };
    if (w.cv) return void done();
    const s = document.createElement('script');
    s.src = new URL('vendor/opencv.js', document.baseURI).href;
    s.async = true;
    s.onload = () => void done();
    s.onerror = () => reject(new Error('could not load OpenCV.js'));
    document.head.appendChild(s);
  });
  return loading;
}
