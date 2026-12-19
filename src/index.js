import AppRecoveryBoundary from './components/AppRecoveryBoundary';
import { installDiagnosticErrorCapture, installResourceDiagnosticCapture } from './lib/diagnosticOperations';
import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { installDeferredResizeObserver } from "./lib/deferredResizeObserver";
import { installAIRequestAuthShim } from "./lib/installAIRequestAuthShim";
import { installDesktopUpdateSave } from './lib/desktopUpdateSave';

installDiagnosticErrorCapture();
installResourceDiagnosticCapture();
installAIRequestAuthShim();
installDesktopUpdateSave();

if (typeof window !== "undefined" && typeof window.ResizeObserver === "function") {
  installDeferredResizeObserver(window);

  const suppressResizeObserverOverlay = (event) => {
    const message = event?.message || event?.reason?.message || "";
    if (
      message.includes("ResizeObserver loop completed with undelivered notifications") ||
      message.includes("ResizeObserver loop limit exceeded")
    ) {
      event.preventDefault?.();
      event.stopImmediatePropagation?.();
    }
  };

  window.addEventListener("error", suppressResizeObserverOverlay);
  window.addEventListener("unhandledrejection", suppressResizeObserverOverlay);
}

if (process.env.REACT_APP_XHANDLE_REVIEW_MODE === "true") {
  require("./review-entry");
} else if (process.env.REACT_APP_SEMANTIC_EXPERIMENT === 'true') {
  require('./features/semantic-experiment/entry');
} else {
  const App = require("./App").default;
  const reportWebVitals = require("./reportWebVitals").default;
  const { LicenseProvider } = require("./license/LicenseContext");

  console.log("Backend URL from index.js:", process.env.BACKEND_URL);

  const root = ReactDOM.createRoot(document.getElementById("root"));
  root.render(
    <React.StrictMode>
      <LicenseProvider>
        <AppRecoveryBoundary><App /></AppRecoveryBoundary>
      </LicenseProvider>
    </React.StrictMode>
  );

  reportWebVitals();
}
