import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/index.css";
import { App } from "./App";
import { PaneWindow } from "./shell/PaneWindow";
import { windowView } from "./shell/windows";
import { ErrorBoundary } from "./components/system/ErrorBoundary";
import { installGlobalErrorHandlers } from "./lib/diagnostics";
import { installOverflowTitles } from "./ui/overflowTitle";

installGlobalErrorHandlers();
installOverflowTitles();

// Browser keys the app does not use would load it anew (and lose what is not
// saved) or open the browser's own print, search and download panels.
if (import.meta.env.PROD) {
  window.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!e.defaultPrevented && (e.key === "F5" || e.key === "F3" || e.key === "F7" || (mod && /^[rpfgjuh]$/i.test(e.key)))) e.preventDefault();
  });
}

const pane = windowView();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary name="AETHER-OS" root>
      {pane ? <PaneWindow view={pane} /> : <App />}
    </ErrorBoundary>
  </React.StrictMode>
);
