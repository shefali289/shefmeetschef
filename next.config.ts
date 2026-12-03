import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  // Netlify's deploy context (production, deploy-preview, branch-deploy) is the Sentry environment,
  // in the browser too. Not a secret.
  env: { CONTEXT: process.env.CONTEXT ?? "" },
  // The story images read their fonts from disk at run time, so the function bundles need them.
  outputFileTracingIncludes: {
    "/recipes/[slug]/story": ["./src/assets/fonts/*.ttf"],
    "/remixes/[id]/story": ["./src/assets/fonts/*.ttf"],
  },
  async headers() {
    return [
      {
        // The service worker is always revalidated, so a fixed (or kill-switch) worker reaches
        // browsers on their next visit.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, max-age=0, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

// Always wrapped: with no DSN the SDK never starts. Source maps are uploaded (for readable stack
// traces) only when SENTRY_AUTH_TOKEN is set on Netlify.
const authToken = process.env.SENTRY_AUTH_TOKEN?.trim() || undefined;

export default withSentryConfig(nextConfig, {
  telemetry: false,
  silent: true,
  authToken,
  org: process.env.SENTRY_ORG || undefined,
  project: process.env.SENTRY_PROJECT || undefined,
  // Maps are deleted after an upload, so they are never served from the public build output.
  sourcemaps: { disable: !authToken, deleteSourcemapsAfterUpload: true },
});
