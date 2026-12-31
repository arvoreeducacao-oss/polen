import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["src/**/*.rehearsal.ts"], maxConcurrency: 3 },
});
