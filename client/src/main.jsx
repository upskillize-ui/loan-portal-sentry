// Sentry starts first so it can capture errors during startup.
import "./sentry.js";

import * as Sentry from "@sentry/react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import "./styles.css";

const root = createRoot(document.getElementById("root"), {
  // React 19 reports rendering errors through these hooks.
  onUncaughtError: Sentry.reactErrorHandler(),
  onCaughtError: Sentry.reactErrorHandler(),
  onRecoverableError: Sentry.reactErrorHandler(),
});
root.render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
