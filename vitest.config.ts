import os from "node:os";
import { defineConfig } from "vitest/config";

// The tests give way to whatever else the computer is doing. Left alone,
// Vitest starts a process per core, each with its own copy of the app's
// modules and a jsdom: on a 16-core laptop that is enough memory and
// processor to stall everything else. A few processes, at low priority
// (which the processes they start inherit), take a little longer and leave
// the computer usable. TEST_WORKERS=8 npm test runs more where there's room.
const workers = Number(process.env.TEST_WORKERS) || Math.max(1, Math.min(4, os.availableParallelism() - 1));
try {
  os.setPriority(os.constants.priority.PRIORITY_LOW);
} catch {
  /* not allowed here: the tests run as they would have */
}

// The command line's tests start node and git several times each, which takes
// seconds on the Windows runners, so a test gets 30s rather than vitest's 5s.
// Node.js 25 and later have a localStorage of their own, which hides
// jsdom's (and is undefined without --localstorage-file), so the tests turn it off.
export default defineConfig({ test: { include: ["tests/**/*.test.ts"], globalSetup: ["tests/cli-bundle.setup.ts"], testTimeout: 30000, maxWorkers: workers, minWorkers: 1, execArgv: ["--no-experimental-webstorage"] } });
