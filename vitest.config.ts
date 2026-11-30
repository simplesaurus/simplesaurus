import { defineConfig } from "vitest/config";
// The command line's tests start node and git several times each, which takes
// seconds on the Windows runners, so a test gets 30s rather than vitest's 5s.
export default defineConfig({ test: { include: ["tests/**/*.test.ts"], testTimeout: 30000 } });
