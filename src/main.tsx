import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { initPwa } from "./device/pwa.ts";
import "./index.css";

// offline after the first load, install prompt, updates (production builds only; the dev server
// serves sw.js unprocessed)
initPwa(import.meta.env.PROD);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
