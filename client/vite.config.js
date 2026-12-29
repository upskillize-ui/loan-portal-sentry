import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { sentryVitePlugin } from "@sentry/vite-plugin";

// Source maps are uploaded to Sentry only when SENTRY_AUTH_TOKEN is set
// (on Render). Without it the build still works; stack traces are just minified.
const upload = Boolean(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT_FRONTEND);
if (!upload) console.warn("[build] SENTRY_AUTH_TOKEN / SENTRY_ORG / SENTRY_PROJECT_FRONTEND not set: source maps will not be uploaded.");

export default defineConfig({
  plugins: [
    react(),
    ...(upload
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT_FRONTEND,
            authToken: process.env.SENTRY_AUTH_TOKEN,
            telemetry: false,
            sourcemaps: { filesToDeleteAfterUpload: ["./dist/**/*.map"] },
          }),
        ]
      : []),
  ],
  build: { sourcemap: upload ? "hidden" : false, chunkSizeWarningLimit: 4000 },
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:4000", "/healthz": "http://127.0.0.1:4000" } },
});
