import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup/fast-check.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // server.ts only wires createApp() to a port; behavior is covered via createApp().
      exclude: ["src/server.ts"],
      reporter: ["text", "html", "lcov", "json"],
      thresholds: { lines: 95, functions: 95, branches: 95, statements: 95 },
    },
  },
});
