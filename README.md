# swingcam

A ball-free golf simulator that runs entirely on an iPad, in Safari, as a PWA. The front camera
watches you face-on and a green-and-white brush mat records where the club went. From that, swingcam
times your swing (tempo, sway), reads the brush mark (low point, path, an estimated face angle),
estimates clubhead speed, and flies a ball through an RK4 physics model onto a 3D range. There is no
ball, no PC, no cloud, no account. After the first load it works offline.

Every number carries a badge: **MEAS** (measured: read straight from the camera, such as tempo,
sway and the brush mark), **EST** (estimated: inferred from what the camera saw, such as clubhead
speed and face angle) or **MODEL** (modelled: the launch and flight model, such as ball speed,
spin and carry). Each shot also gets a confidence bar; hover or focus it to see what lowered it (no
brush mark, wrist-only speed, mat not locked, a 30 fps camera). Face angle in particular is inferred
from the shape of the brush mark, not measured.

## Using the app

- **First run**: a four-step guide. *Place* the phone, tablet or laptop so it sees you face-on,
  head to feet, with the mat on the ground in view (any height or distance that fits); *Frame*
  checks that you and your feet are in the picture and shows the camera fps; *Mat* shows the fitted
  outline: **Lock mat** fixes it, **Adjust corners** lets you drag it; *Swing* waits for a test swing.
  Settings → **Run the setup guide again** repeats it.
- **Top bar**: state badge, mat status, then **Stats**, **Drills**, **History**, **Settings**; the
  club row below scrolls sideways on a phone. Panels open at the side (tablet, laptop, any
  landscape) or as a bottom sheet (phone portrait); Escape closes them.
- **Stats**: this session (since the app was opened) or all time: shots, average tempo, longest
  carry, and per club the average and best carry, spread, low point, club speed and tempo.
- **Drills**: low-point zone (bottom out 0 to 8 cm ahead of the ball line), tempo 3:1 (± 0.3),
  shape the shot (5 draws then 5 fades), sway limit (head within 5 cm), carry ladder (50, 75, 100,
  125, 150 yd, ± 7 yd per rung). Ten shots each; score and best streak go into the drill history.
- Accessibility: dark theme with AA contrast, a visible keyboard focus ring, labelled dialogs,
  and no animations when the system asks for reduced motion.

## Privacy

Everything runs on the device: the camera picture, pose, the mat and divot, speed and the ball
flight are all computed in the browser, and nothing is uploaded. swingcam has no server, no
account, no analytics and no third-party requests. The pose model, its WebAssembly runtime,
OpenCV.js and the fonts are served with the app itself.

- **Your data stays in this browser** until you delete it: settings, setup state and drills in
  localStorage, shot history in IndexedDB, the offline copy of the app in Cache Storage.
  **Settings → Delete all my data** clears all three.
- **Diagnostics and session files** are only made when you tap Save, and they go where you
  choose (the share sheet or a download).
- **GSPro**: the only network peer swingcam can talk to is the relay you run on your own PC on
  the LAN (see below), and only once you set it up.
- **MediaPipe's usage logging is removed at build time.** `@mediapipe/tasks-vision` 1.5.0
  contains a logger that would POST usage data to `odml.pa.googleapis.com` every 60 s, and a
  default download path on `www.gstatic.com`. `scripts/mediapipe-privacy.ts` (a Vite plugin)
  rewrites the bundle so the logger never sends and the default path is the local copy. The
  build fails if a MediaPipe update changes that code. `tests/e2e/privacy.spec.ts` runs a whole
  session (camera, pose, a swing, mat, flight, history, the demo) with every request to a host
  other than 127.0.0.1 blocked and recorded, and requires none.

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

## Demo mode (no camera)

**Watch the demo** on the start screen (or open `?demo=1`) runs the whole pipeline (pose, swing
state machine, mat fit, divot, speed, launch, flight) on a bundled clip instead of the camera. The
clip is the rendered synthetic golfer and mat from the tests (`npm run demo-clip` remakes
`public/demo/swing.webm` and `swing.mp4`), played frame by frame at real speed and looped. Browsers
without camera access get the demo as the main button. Demo shots use the clip's own setup (60 × 30 cm
mat, right-handed, no calibration), are not saved to History, and are sent to GSPro if the bridge is
connected, so the bridge can be tried without a camera. The synthetic golfer swings slowly (about
18 mph clubhead speed), so the demo shots are short.

## GSPro, OpenTeeGolf and Muni (Windows PC)

swingcam sends each shot to a simulator on your PC through the GSPro Open Connect v1 API: ball speed
(mph), vertical and horizontal launch angle, total spin (plus back and side spin), spin axis and club
speed. OpenTeeGolf and Muni accept the same API. All values are swingcam's estimates.

`relay/swingcam_relay.py` is one Python file, standard library only. It serves a copy of the app over
HTTPS on your LAN with a self-signed certificate it makes itself (so the phone can open the camera and
talk to the relay without a mixed-content block), takes the shots over a WebSocket (`/ws`) and forwards
them over TCP to `127.0.0.1:921`, with heartbeats every 2 s and the ready flags (ready when the app is
connected, ball detected at address).

1. Install Python 3.8 or later from python.org (tick **Add python.exe to PATH**).
2. Get the built app: `npm install` and `npm run build` in this folder (gives `dist\`), or a release with
   `dist\` in it.
3. In GSPro turn on Open Connect (the GSPro Connect window shows it listening on port 921) and start a
   round. For OpenTeeGolf or Muni, enable their Open Connect / GSPro API option; add
   `--gspro-port <port>` if it is not 921.
4. In a terminal in this folder: `python relay\swingcam_relay.py --app dist`. When Windows asks, allow
   Python on **private** networks. It prints the address to open, e.g. `https://192.168.1.20:8443/`.
5. On the phone or iPad (same Wi-Fi) open that address, accept the certificate warning once (Safari:
   **Show Details → visit this website**), and add it to the Home Screen. The **GSPro** button shows two
   dots, relay and GSPro; both turn green when connected.
6. Swing. Each shot appears in GSPro; GSPro's reply is shown at the bottom of the GSPro panel.

Options: `--port` (default 8443), `--gspro-host`, `--gspro-port`, `--heartbeat`, `--cert-dir` (default
`%USERPROFILE%\.swingcam-relay`; the certificate is remade when the PC's IP address changes, and the
phone then asks once more). If the app is opened from somewhere else (e.g. the public site), the GSPro
panel takes a relay address (`wss://<PC IP>:8443/ws`), which works once the device has accepted the
relay's certificate by opening the relay address once. `npm run relay` runs it from WSL or macOS.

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
| Android, Firefox | Gecko | tap Start | `requestVideoFrameCallback` (132+), polling before | CPU (WASM) | menu → Install | MediaPipe's WebGL path is slow on Firefox; see the Firefox note below |
| Windows / macOS / Linux, Chrome and Edge | Blink | click Start | `requestVideoFrameCallback` | GPU, auto CPU if slow | Install button in the app or address bar | rear mode falls back to the webcam |
| Windows / macOS / Linux, Firefox | Gecko | click Start | `requestVideoFrameCallback` (132+), polling before | CPU (WASM) | not installable on desktop | no battery info; see the Firefox note below |
| macOS, Safari 17+ | WebKit | click Start | `requestVideoFrameCallback` | GPU, auto CPU if slow | File → Add to Dock | |

Updates (all platforms): a new build takes over as soon as it is cached and the page reloads once
(see *Troubleshooting on the device*); offline after the first load (all files are precached).

**Firefox note (known issue).** In headless Firefox 162 (the Playwright build, software WebGL) the
MediaPipe pose graph aborts on every call (`Check failed: delegate_graph_context`), also on the CPU
delegate, so no pose runs there; the camera, frames, quality and PWA work. It is not yet checked
on a desktop Firefox with a real GPU.

Tested headless by `tests/e2e/v2-devices.spec.ts` in Chromium, WebKit and Firefox (where Playwright
has them installed) with a canvas fake camera that offers a front and a rear camera. Real devices
still need a manual check; the table is what the code does, from the platform documentation.

## Troubleshooting on the device

- **Which build is running?** The probe panel (first line), the start screen and Settings → Version
  show `v<git sha> · built <day> <month> <hh:mm>` (`-dirty` = built with uncommitted changes). The
  service worker takes over as soon as a new build is cached (`skipWaiting` + `clients.claim`); the
  page checks for a new `sw.js` on every load and whenever it becomes visible again, says
  *New version, reloading…* and reloads once (a second change within 30 s only offers a Reload button,
  so it can never loop). Page loads are network-first (3 s timeout), so a deploy shows up on the next
  load when online.
- **Probe lines.** 1: version. 2: resolution, measured fps (asked fps), `polled` or `timer` when
  `requestVideoFrameCallback` is missing or silent (polling the decoded-frame counter; the timer
  processes the element at 30 Hz when nothing at all moves although the video says it is playing).
  3: frames received, age of the last frame, `readyState`, playing or paused, `rVFC yes/no`.
  4: pose times (warm-up and steady state per delegate). Errors from the frame loop follow.
- **Camera.** The visible preview is the camera `<video>` itself (muted, `playsinline`, autoplay,
  mirrored with a CSS transform, overlay canvas on top); `play()` runs inside the Start camera tap;
  pose reads frames from that same element. Tap the probe to resume a paused video.
- **Mat.** *Reset mat* (top bar, always visible) clears the saved corners and any manual edits,
  fits again at once and says what came out (`Mat found (poly, 2.0 mm per px)` or the reason it
  was not). It is offered again next to the warning when the re-fit at address finds the mat moved.
  *Mat debug* shows the fit live: the mat-colour mask (magenta), every candidate blob (red =
  rejected, grey = not used) with its fitted 4-gon, the chosen quadrilateral (green) and, in the
  panel, each candidate's area, fill and the reason it was rejected (too small, not four-sided, cut
  off by the frame edge). *Learn colour* then a tap on a plain part of the mat sets the hue range
  and the saturation and brightness floors from the pixels around the tap. Settings → Mat colour has
  the same thresholds as sliders (hue range in degrees, saturation ≥, brightness ≥, minimum area in
  % of the frame) and a Defaults button (hue 70–170°, saturation ≥ 0.12, brightness ≥ 0.12, area ≥
  0.5 %: a green turf mat, also pale fibres under warm light; wood, grey and beige floors and white
  lines are out). *Drag corners* (or the Mat button) always works, fit or no fit.

### Diagnostics file

*Save diagnostics* (Settings → Version, or the Mat debug panel) builds one zip and hands it to the
share sheet (AirDrop, Mail, Save to Files). If iOS refuses the share because building the file took
too long after the tap, a *Share file* button appears; where there is no share sheet the file is
downloaded. Name: `swingcam-diag-<sha>-<yyyymmdd>-<hhmmss>.zip` (time in UTC). The zip is stored
(not compressed) and holds:

| File | Content |
| --- | --- |
| `diagnostics.json` | see below |
| `frame.png` | the current camera frame, full resolution, **unmirrored** (what the pipeline sees) |
| `mask.png` | the mat-colour mask after morphology, white = mat colour, same size as the frame |
| `mat-debug.png` | the frame with the mask (magenta), the candidates and the chosen quadrilateral drawn on it |

`diagnostics.json` (`"format": "swingcam-diagnostics/1"`):

| Key | Content |
| --- | --- |
| `createdAt` | ISO time |
| `version` | `{ sha, builtAt }` of the build |
| `device` | `userAgent`, `platform`, `screen` (`width`, `height`, `dpr`, `orientation`), `viewport`, `standalone` (home-screen app) |
| `probe` | the probe panel text, lines separated by `\n` |
| `engine` | `camera` (`width`, `height`, `fps`, `frames`, `settingsFps`), `pose` (`frames`, `detected`, `delegate`, `ms` steady, `warmupMs`, `gpuMs`, `cpuMs`, `summary`), `video` (`state`, `source` rvfc/currentTime/timer, `paused`, `readyState`, `frames`, `lastFrameAgeMs`, `rvfc`), `errors` (last 5), `state` |
| `camera` | the video track: `label`, `readyState`, `muted`, `settings` (`getSettings()`: width, height, frameRate, facingMode, …) and `capabilities` (`getCapabilities()`, null where missing) |
| `settings` | all settings, including `matColor` and `manualCorners` |
| `mat` | `source` (auto/manual/none), `warning`, `reason`, `fitMs`, `fit` (`method`, `corners` TL TR BR BL in frame px, `pxPerCm`, `mmPerPx`, `widthCm`, `depthCm`) or null |
| `matDebug` | the auto fit on `frame.png`: `width`, `height`, `maskPct`, `color` (thresholds used), `reason`, `candidates` (largest first: `status` chosen/rejected/not used, `reason`, `areaPct`, `fill`, `solidity`, `borderShare`, `quad`) |
| `files` | what each PNG is, or `missing` (camera not running) |

Since the Pipeline view, the file also holds a Pipeline snapshot (live camera, with the last swing
when there is one) so every stage can be replayed: the key `pipeline` in `diagnostics.json` is the
snapshot with each image replaced by `{"$image": "pipeline/<name>"}`, and the images are in the zip
under `pipeline/`: `camera.png` (the frame, also used for pose and the mat), `before.png` and
`after.png` (full-resolution stills at takeaway and finish), `speed-NNN.png` (every buffered frame
within 0.15 s of impact, ring resolution, exact) and `ring-NNN.jpg` (every third buffered frame
elsewhere, for the filmstrip). The rest of the snapshot: `camera` (numbers as in the probe),
`pose` (33 landmarks with visibility, delegate, times), `swing` (`trace` of hand position and
state per frame, `events`, `timing`), `ring` (`count`, `spanS`, `beforeT`, `impactT`, `afterT`),
`shot.timing` and `settings`. Older files without the key load too (camera and mat stages only).

Read it on the laptop with `unzip`, or `python3 -c "import zipfile,json;z=zipfile.ZipFile('f.zip');print(json.loads(z.read('diagnostics.json'))['probe'])"`.

## Pipeline view

*Pipeline* (top bar, and on the start screen) walks through the nine stages one at a time, each with
its own picture, its key numbers and a status: green, amber (works, but check), red (broken) or grey
(waiting, e.g. no swing yet), with a one-line reason, so the first red stage shows where it breaks
(*Breaks at …* in the header jumps there). Tap a stage in the list, or step with Back and Next (or
the arrow keys).

1. **Camera**: the raw frame, resolution, fps against the fps asked for, frames received, last
   frame age, playing or paused, rVFC, a brightness histogram with exposure hints.
2. **Pose**: keypoints and skeleton, a confidence bar per point, delegate and pose time.
3. **Swing state**: the hand-height trace over time with the state strip under it and the frames
   where address, takeaway, top, impact and finish were detected; tempo, sway, hand speed.
4. **Ring buffer**: a filmstrip of the buffered frames with before, impact and after marked.
5. **Mat**: the colour mask, every candidate with its 4-gon, the chosen quadrilateral, the
   top-down warp with a 10 cm grid, mm per px.
6. **Divot**: warped before and after, the excess-green drop as a heat map, the threshold mask,
   the cleaned mask, the blob with its rotated rectangle, the ball line, low point, path, face
   (labelled estimates).
7. **Speed**: the frames around impact with the clubhead sightings, the darker-than-before mask
   in the mat band with the track, the clubhead, wrist and default estimates, the scale and the
   calibration factor, the club speed used.
8. **Launch**: ball speed, VLA, HLA, spin axis and spin, each with the formula and inputs it came
   from, and a top view (path, face, start line) and a side view (launch angle).
9. **Flight**: the RK4 trajectory from the side and from above with gravity, drag and Magnus
   arrows at five points; carry, offline, apex, flight time, landing angle.

Sources: **Live** (refreshed every second; stages 3 to 9 from the last swing), **Last swing**
(everything from the captured shot), and **Load file…** (a diagnostics zip; works with the camera
off, so a device's data can be replayed on the laptop: open the app, *Pipeline view* on the start
screen, *Load file…*). *Save diagnostics* in the header saves the snapshot on show. The view
computes nothing while it is closed; the frame loop only writes a small preallocated hand trace.
`window.__swingcamPipeline` holds the stages' ids, statuses, reasons and numbers (for tests and
scripts).

## Development (WSL)

```bash
npm install          # also copies the MediaPipe WASM and OpenCV.js into public/ (scripts/copy-assets.mjs)
npm run dev          # https://<your LAN IP>:5175/ with a self-signed certificate
npm test             # unit tests (vitest), relay test (python3), production build, headless Playwright tests
                     # (Chromium; the device spec also in WebKit and Firefox where installed, port 5261)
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
| [Inter](https://rsms.me/inter/) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (variable woff2, `src/assets/fonts`) | UI and number fonts | SIL OFL 1.1 |

No GPL or AGPL code. Club launch references: TrackMan PGA Tour averages. Body segment ratios:
Drillis and Contini anthropometric tables. swingcam itself: MIT.
