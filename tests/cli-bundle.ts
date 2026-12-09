// The command, bundled once for the run (tests/cli-bundle.setup.ts), copied
// to `to`: where a test file runs it from, beside what it puts there.
import fs from "node:fs";
import { inject } from "vitest";

export function copyBundle(to: string): void {
  fs.copyFileSync(inject("cliBundle"), to);
}

declare module "vitest" {
  export interface ProvidedContext {
    cliBundle: string;
  }
}
