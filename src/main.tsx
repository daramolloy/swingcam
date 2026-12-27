import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { RangeLab } from "./ui/RangeLab.tsx";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {new URLSearchParams(location.search).has("range") ? <RangeLab /> : <App />}
  </StrictMode>,
);

// offline after the first load (production builds only; the dev server serves sw.js unprocessed)
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((e) => console.warn("service worker", e));
  });
}
