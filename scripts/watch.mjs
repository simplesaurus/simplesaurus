// While working: the type checker and the tests, both watching the files.
// A save reruns the types and only the tests that reach the file saved
// (Vitest follows imports), so the answer comes in seconds. `npm run gate`
// is the whole check, before a push.
import { spawn } from "node:child_process";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const bin = (p) => path.join(root, "node_modules", p);
const runs = [
  spawn(process.execPath, [bin("typescript/bin/tsc"), "--watch", "--preserveWatchOutput", "--pretty"], { cwd: root, stdio: "inherit" }),
  spawn(process.execPath, [bin("vitest/vitest.mjs"), "watch", ...process.argv.slice(2)], { cwd: root, stdio: "inherit" }),
];
const stop = () => runs.forEach((r) => r.kill());
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const r of runs) r.on("exit", (code) => (stop(), process.exit(code ?? 0)));
