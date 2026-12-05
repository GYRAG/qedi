import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { EngineApp } from "./EngineApp";
import { App } from "./App";
// The team's design system: fonts (Mersad, Galio Bold), tokens, shapes, motion (docs/design-system).
import "../../../docs/design-system/qedi-system.css";
import "./app.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {new URLSearchParams(window.location.search).has("design") ? <App /> : <EngineApp />}
  </StrictMode>,
);
