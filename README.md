# swingcam

A ball-free golf simulator that runs entirely on an iPad, in Safari, as a PWA. The front camera
watches you face-on and a green-and-white brush mat records where the club went. From that, swingcam
times your swing (tempo, sway), reads the brush mark (low point, path, an estimated face angle),
estimates clubhead speed, and flies a ball through an RK4 physics model onto a 3D range. There is no
ball, no PC, no cloud, no account. After the first load it works offline.

Everything derived is an **estimate** and is marked `~` in the app. Face angle in particular is
inferred from the shape of the brush mark, not measured.

## iPad setup

1. Put the iPad on a tripod 2 to 2.5 m (6 to 8 ft) in front of you, at hip height, in landscape,
   tilted down so the picture shows your head and the whole mat across the bottom of the frame.
2. Lay the mat flat, long side along the target line. The default mat is 60 × 30 cm; change it in
   Settings if yours differs. No tape and no tapping: the app finds the green rectangle by itself.
3. Turn off **Center Stage** (Control Centre → Video Effects): it crops and pans the front camera.
4. Light the room brightly. Safari runs the camera at 60 fps in good light and drops to 30 fps when
   auto exposure needs longer frames; swingcam works at either (all timing is in seconds), but 60 fps
   gives better speed and impact timing. The probe panel (top right) shows the real resolution and fps.
5. Open the site in Safari, tap **Share → Add to Home Screen**, and start it from the Home Screen
   icon (full screen, offline). Tap **Start camera** and allow the camera.
6. Pick a club from the pills at the top. Stand over the ball line (dashed line on the mat, mat centre
   by default) and hold still for a second: the badge turns **ADDRESS** and you hear a chime. Swing.
   After the swing the shot panel opens with the flight, the numbers, the divot crop and the slow-mo
   replay. Brush the mat fibres back to green between shots.
7. If the mat outline (white) is wrong, tap **Mat** and drag the four corners; they are saved. **Reset
   to auto** goes back to the automatic fit. The mat is re-fitted at every address, with a warning if it
   moved more than 3 cm.
8. Calibrate: after a typical shot with a club, type the carry you know you hit with it ("This carried
   … yd"); swingcam scales its speed estimate for that club from then on.

Settings: right or left-handed, yards or metres, your height (used for the body scale), mat size,
ball line, chime. Shot history (numbers only) stays on the iPad in IndexedDB; the History panel shows a
dispersion plot and per-club averages.

## How it works

- **Camera and pose.** `getUserMedia` front camera (asks for 60 fps), shown mirrored; all processing
  runs on the unmirrored frame. MediaPipe Tasks Vision pose landmarker (lite model, GPU delegate on the
  iPad) runs on every frame in a `requestVideoFrameCallback` loop that writes straight to canvases and
  DOM refs; React only re-renders once per shot. Pose runs in per-frame (IMAGE) mode by default because
  the tracking mode smooths landmarks and lags ~0.1 s in the slow phases of the swing (`?posemode=video`
  switches back).
- **Probe panel** (top right; under the buttons in portrait). Written every 500 ms by a wall-clock
  timer, not by the frame loop, so it keeps updating when frames stop: `720×1280 · 30.0 fps (asked 60)
  · pose GPU 25 ms (warm-up 509)`. It says `0 fps — video paused (tap here)` or `0 fps — no new
  frames` when no frames arrive, and `polled` when `requestVideoFrameCallback` is missing or never
  fires (it then polls the decoded-frame counter from `getVideoPlaybackQuality`; a camera stream's
  `currentTime` moves with the display, not the camera). The first pose call (WebGL shader
  compilation, model init) is shown as the warm-up; the other number is the steady-state mean. If the
  GPU steady state is over 60 ms, the CPU (WASM) delegate is tried and the faster one kept; both
  numbers stay in the probe. `?delegate=gpu` or `?delegate=cpu` forces one. Pose gets the frame scaled
  to 640 px on the long side.
- **Portrait.** A phone held upright gives a portrait stream (720×1280). Pose, the swing state machine
  (torso units, aspect-corrected) and the mat fit all work on it, and the layout adapts, but the
  intended setup is the iPad in landscape; the app says so when the stream is portrait.
- **Swing state machine** (`src/core/swingState.ts`): IDLE → ADDRESS (hands still near hip height for
  1 s) → BACKSWING → DOWNSWING → impact (hands sweep back through the address position) →
  FOLLOW_THROUGH (0.5 s, so the club clears the mat) → PROCESS. Takeaway and top are extrapolated from
  threshold crossings (pose jitters at the top). Tempo = backswing time / downswing time.
- **Replay**: a 2 s ring buffer of preallocated canvases (sized in seconds, so 30 fps still works).
- **Mat** (`src/vision/matFit.ts`): green chromaticity mask, OpenCV.js morphology, largest contour,
  convex hull → 4-point polygon, each side refined by a least-squares line, corners from the line
  intersections (minAreaRect as a fallback). Gives the homography and the scale in px per cm.
- **Divot** (`src/vision/divot.ts`): before (takeaway) and after (impact + 0.5 s) frames warped to a
  top-down 8 px/cm view, excess-green drop (green → white brushed fibres), largest blob, minAreaRect.
  Low point = divot centre vs the ball line; path = divot axis; face (estimate) = path + entry-edge skew.
  Every `cv.Mat` is created through a `MatScope` and deleted.
- **Speed** (`src/core/speed.ts`): the dark clubhead is tracked in the replay frames around impact on
  the mat band; displacement along the target line (mat cm) over time gives clubhead speed. Fallback:
  peak lead-wrist speed × 4 (typical hand-to-head ratio), scaled by your height. Then × the per-club
  calibration.
- **Launch and flight** (`src/core/launch.ts`, `src/core/rk4.ts`): ball speed = club speed × smash
  (cut for fat/thin), launch from the club table, start line 0.75 face + 0.25 path, spin axis from face
  minus path (D-plane), then RK4 at dt = 0.01 s with gravity, quadratic drag and Magnus lift with spin
  decay. With TrackMan tour launch numbers it carries a 7-iron 176 yd (published 172) and a driver
  273 yd (published 275).
- **Range**: Three.js flat range with yardage flags and a glowing arc, rendered on demand.

## Devices and browsers

One codebase for phones, tablets and laptops. Front camera by default; **Rear camera (best
accuracy)** on the start card or in Settings asks for 1920x1080 at 60 fps from the back camera, does
not mirror the preview, speaks each result (Web Speech) and shows it large after the swing, because
you cannot read the screen from the mat. If there is no rear camera (a laptop), it falls back to the
front one and says so. Camera requests use only `ideal` resolution and frame rate and step down
through looser constraints to `video: true`, so every browser gets a camera.

The pose loop adapts to the device: the long side of the image handed to the pose model goes
640 → 512 → 384 → 256 px, then pose runs on every 2nd or 3rd frame, whenever the measured pose time
does not fit the camera's frame interval (and back up when it does). The probe shows the level
(`L0 640px` … `L5 256px 1/3`). Pose pauses while the page is hidden, the screen is kept awake while a
session is live, and below 20 % battery (unplugged, where the browser exposes it) quality is capped.
The replay buffers are sized in seconds at the camera's own rate (2 s; 1.5 s on 2 GB devices).

| Platform | Engine | Camera start | Frame callback | Pose delegate (first) | Install (PWA) | Notes |
|---|---|---|---|---|---|---|
| iPad / iPhone, Safari 16.4+ | WebKit | tap **Start** (camera, audio, speech need the tap); `playsinline`, muted | `requestVideoFrameCallback` (15.4+), polling fallback | GPU (WebGL2), auto CPU if slow | Share → Add to Home Screen | every iOS browser (Chrome, Firefox, Edge) is WebKit and behaves the same; turn off Center Stage; dim light can drop to 30 fps; wake lock from 16.4 |
| Android, Chrome / Edge / Samsung | Blink | tap Start | `requestVideoFrameCallback` | GPU, auto CPU if slow | Install button (beforeinstallprompt) | low-memory phones start one quality level down; battery saver works here |
| Android, Firefox | Gecko | tap Start | polling (no rVFC) | CPU (WASM) | menu → Install | MediaPipe's WebGL path is slow on Firefox |
| Windows / macOS / Linux, Chrome and Edge | Blink | click Start | `requestVideoFrameCallback` | GPU, auto CPU if slow | Install button in the app or address bar | rear mode falls back to the webcam |
| Windows / macOS / Linux, Firefox | Gecko | click Start | polling (no rVFC) | CPU (WASM) | not installable on desktop | no wake lock, no battery info |
| macOS, Safari 17+ | WebKit | click Start | `requestVideoFrameCallback` | GPU, auto CPU if slow | File → Add to Dock | |

Updates: a new version is downloaded in the background and waits; the app shows **A new version is
ready · Update**, and only that tap switches to it and reloads, so an update never interrupts a
swing. Offline after the first load (all files are precached).

Tested headless by `tests/e2e/v2-devices.spec.ts` in Chromium, WebKit and Firefox (where Playwright
has them installed) with a canvas fake camera that offers a front and a rear camera. Real devices
still need a manual check; the table is what the code does, from the platform documentation.

## Development (WSL)

```bash
npm install          # also copies the MediaPipe WASM and OpenCV.js into public/ (scripts/copy-assets.mjs)
npm run dev          # https://<your LAN IP>:5240/ with a self-signed certificate
npm test             # unit tests (vitest), production build, headless Playwright tests (Chromium; the
                     # device spec also in WebKit and Firefox where installed, port 5241)
npx playwright install webkit firefox   # optional; without sudo for system libraries: bash scripts/webkit-libs.sh
npm run build        # dist/: index.html, manifest, service worker, assets
```

The headless tests use only synthetic data: `scripts/make-fake-camera.ts` renders a golfer swinging a
club over a green mat that turns partly white after impact, writes it as a Y4M for Chromium's fake
camera and as a lossless WebM (needs `ffmpeg`) that the app steps through frame by frame
(`?clip=...`) so results do not depend on machine speed. Each frame carries a frame-index barcode so
the tests can compare what the app measured with the clip's ground truth. Unit tests render synthetic
mat images and run the real OpenCV.js build in Node.

Opening the dev server from the iPad: see the commands in the project report (Windows firewall, and a
port proxy if WSL uses NAT networking). Accept the self-signed certificate warning once in Safari.

## Deploy (Cloudflare)

Static files only: `npm run build`, then `npx wrangler deploy` (Workers static assets, `wrangler.jsonc`,
planned host golf.daramolloy.dev). Every file is same-origin and under Cloudflare's 25 MiB limit; the
largest is `mediapipe/vision_wasm_internal.wasm` at 13.2 MiB.

## Credits and licences

| Component | Use | Licence |
| --- | --- | --- |
| [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) (`@mediapipe/tasks-vision`) | pose landmarker runtime (WASM) | Apache-2.0 |
| MediaPipe Pose Landmarker lite model (`pose_landmarker_lite.task`) | pose model | Apache-2.0 |
| [OpenCV.js](https://opencv.org/) (`@techstark/opencv-js`, OpenCV 4.x/5.x) | mat fit, warp, divot blob | Apache-2.0 |
| [Three.js](https://threejs.org/) | 3D range | MIT |
| React, Vite, Tailwind CSS | UI and build | MIT |

No GPL or AGPL code. Club launch references: TrackMan PGA Tour averages. Body segment ratios:
Drillis and Contini anthropometric tables. swingcam itself: MIT.
