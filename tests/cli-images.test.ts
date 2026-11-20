// Moving a document's images with it from the command line (cli/images.ts).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { carryImages, tidyImages } from "../cli/images";

describe("simplesaurus move takes the images along", () => {
  it("copies them, renames on a clash, and removes unused old copies", () => {
    const lib = fs.mkdtempSync(path.join(os.tmpdir(), "ss-img-"));
    const w = (p: string, b: string) => (fs.mkdirSync(path.dirname(path.join(lib, p)), { recursive: true }), fs.writeFileSync(path.join(lib, p), b));
    w("a/images/red-1.png", "red");
    w("a/images/shared-2.png", "shared");
    w("b/images/red-1.png", "another red");
    w("a/other.md", "![S](images/shared-2.png)");
    const text = '![Red](images/red-1.png) ![S](images/shared-2.png "t") ![Web](https://x.org/a.png)';
    const r = carryImages(lib, path.join(lib, "a"), path.join(lib, "b"), text);
    const red = /\(images\/(red-1-[0-9a-f]{8}\.png)\)/.exec(r.text)![1];
    expect(fs.readFileSync(path.join(lib, "b/images", red), "utf8")).toBe("red");
    expect(r.text).toContain('![S](images/shared-2.png "t")');
    expect(r.text).toContain("(https://x.org/a.png)");
    tidyImages(lib, r.old);
    expect(fs.existsSync(path.join(lib, "a/images/red-1.png"))).toBe(false);
    expect(fs.existsSync(path.join(lib, "a/images/shared-2.png"))).toBe(true);
    fs.rmSync(lib, { recursive: true });
  });
});
