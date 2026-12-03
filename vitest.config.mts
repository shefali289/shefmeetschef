import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths(), react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "tests/db/**/*.test.ts", "tests/sw/**/*.test.ts", "tests/ci/**/*.test.ts", "tests/scripts/**/*.test.ts"],
    testTimeout: 30000,
  },
});
