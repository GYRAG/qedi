import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Console } from "./screens/Console";
import { consoleText, t } from "./strings";
import { startTheme } from "./theme";
// The team's design system: fonts (Mersad, Galio Bold), tokens, shapes, motion (docs/design-system).
import "../../../docs/design-system/qedi-system.css";
import "./app.css";
import "./customer.css";

// One app, two audiences: the customer at /, the bank's analysts at /console (Vite serves index.html for both).
const isConsole = window.location.pathname.replace(/\/+$/, "") === "/console";
if (isConsole) document.title = `${consoleText.title} · ${t.brand}`;
// The customer app follows the light or dark theme; the console has no switch and stays light (see index.html).
else startTheme();

createRoot(document.getElementById("root")!).render(<StrictMode>{isConsole ? <Console /> : <App />}</StrictMode>);
