import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { initPwa } from "./device/pwa.ts";
import { RangeLab } from "./ui/RangeLab.tsx";
import "./index.css";
import { installLogPanel } from "./debug/logPanel.ts";

// ?debug=1: on-screen log of console messages and errors (iPad Safari has no console)
if (new URLSearchParams(location.search).get("debug") === "1") installLogPanel();
import { browserUpdateEnv, startUpdates } from "./pwa/update.ts";
import { setUpdateStatus } from "./pwa/updateStatus.ts";

// install prompt and service worker status (src/device/pwa.ts)
initPwa(import.meta.env.PROD);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {new URLSearchParams(location.search).has("range") ? <RangeLab /> : <App />}
  </StrictMode>,
);

// offline after the first load, and updates that arrive (production builds only; the dev server
// serves sw.js unprocessed)
if (import.meta.env.PROD) {
  const env = browserUpdateEnv(setUpdateStatus);
  if (env) window.addEventListener("load", () => void startUpdates(env));
}
