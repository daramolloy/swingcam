import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { initPwa } from "./device/pwa.ts";
import { RangeLab } from "./ui/RangeLab.tsx";
import "./index.css";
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
