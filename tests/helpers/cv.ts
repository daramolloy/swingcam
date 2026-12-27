// Real OpenCV.js (@techstark/opencv-js, Apache-2.0) in Node for the unit tests: the same
// build the app loads from public/vendor/opencv.js in the browser.
import { createRequire } from 'node:module';
import type { CV } from '../../src/vision/cv.ts';

let ready: Promise<CV> | null = null;

export function getCv(): Promise<CV> {
  ready ??= (async () => {
    // Plain Node require (an ES import of this CommonJS module trips the test loader's interop).
    // module.exports is a promise of the initialised Emscripten module.
    const mod = createRequire(import.meta.url)('@techstark/opencv-js');
    const cv = (typeof mod.then === 'function' ? await mod : mod) as CV;
    if (!cv.Mat) await new Promise<void>((r) => (cv.onRuntimeInitialized = () => r()));
    // the module object itself may be a thenable: drop then() so it can be returned from a promise
    delete cv.then;
    return cv;
  })();
  return ready;
}
