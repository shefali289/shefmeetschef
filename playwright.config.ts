import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  // Service workers would carry over between tests on the production build; pwa.spec.ts opts in.
  use: { baseURL: "http://localhost:3100", serviceWorkers: "block" },
  projects: [{ name: "mobile", use: { ...devices["Pixel 7"] } }],
  webServer: {
    // CI already built the site in `npm run check`, so it only starts it.
    command: process.env.CI ? "npx next start -p 3100" : "npm run build && npx next start -p 3100",
    url: "http://localhost:3100",
    reuseExistingServer: !process.env.CI,
    timeout: 240000,
  },
});
