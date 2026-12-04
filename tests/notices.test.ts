// @vitest-environment jsdom
// The open-source licences list (scripts/notices-lib.ts, made by
// scripts/notices.mjs) and its window (src/licences.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { inSettings } from "./on-screen";
import { licenceFiles, noticesText, normalise, wrap, type Notice } from "../scripts/notices-lib";
import { loadLicences, openLicences } from "../src/licences";

describe("which files are a package's licence", () => {
  it("takes the MIT file of a crate offered under MIT or Apache-2.0", () => {
    const files = ["Cargo.toml", "LICENSE-APACHE", "LICENSE-MIT", "README.md", "src"];
    expect(licenceFiles(files, "MIT OR Apache-2.0")).toEqual(["LICENSE-MIT"]);
    expect(licenceFiles(files, "MIT/Apache-2.0")).toEqual(["LICENSE-MIT"]);
  });

  it("takes every licence file and Apache's NOTICE otherwise", () => {
    expect(licenceFiles(["LICENSE", "NOTICE", "index.js", "licence.md"], "Apache-2.0")).toEqual(["LICENSE", "licence.md", "NOTICE"]);
    expect(licenceFiles(["COPYING", "UNLICENSE", "LICENSE-MIT"], "Unlicense OR MIT")).toEqual(["LICENSE-MIT"]);
  });

  it("finds nothing in a package published without one", () => {
    expect(licenceFiles(["package.json", "index.js", "licensed-by.txt.bak"], "MIT")).toEqual([]);
  });
});

describe("the list", () => {
  const MIT = "MIT License\r\n\r\nCopyright (c) Someone   \r\nPermission is hereby granted…";
  const entries: Notice[] = [
    { name: "yjs", version: "13.6.0", kind: "npm", licence: "MIT", texts: [MIT] },
    { name: "lib0", version: "0.2.0", kind: "npm", licence: "MIT", texts: [MIT.replace(/\r/g, "")] },
    { name: "serde", version: "1.0.0", kind: "Rust", licence: "MIT OR Apache-2.0", texts: ["Copyright serde\nMIT text"] },
    { name: "isarray", version: "1.0.0", kind: "npm", licence: "MIT", texts: [] },
  ];
  const text = noticesText("Simplesaurus 0.1.0", entries, "SIMPLESAURUS'S LICENCE\nGPL");

  it("lists every package by kind, with its licence", () => {
    expect(text).toContain("(4 packages)");
    expect(text.indexOf("npm:")).toBeLessThan(text.indexOf("Rust:"));
    expect(text).toContain("  serde 1.0.0: MIT OR Apache-2.0");
  });

  it("writes each licence text once, with every package that carries it", () => {
    expect(text.split("Permission is hereby granted").length - 1).toBe(1);
    expect(text).toContain("isarray 1.0.0: MIT\n");
    expect(text).toContain("lib0 0.2.0, yjs 13.6.0:\n\nMIT License\n\nCopyright (c) Someone\n");
  });

  it("names the packages published without a licence text, and ends with Simplesaurus's own", () => {
    expect(text).toMatch(/Published without their licence text.*\n\n {2}isarray 1\.0\.0: MIT/);
    expect(text.trimEnd().endsWith("SIMPLESAURUS'S LICENCE\nGPL")).toBe(true);
  });

  it("evens out line ends and wraps long lines at spaces", () => {
    expect(normalise("a  \r\nb\r\n\r\n")).toBe("a\nb");
    const wrapped = wrap(Array.from({ length: 40 }, (_, i) => `crate-${i} 1.0.0,`).join(" "));
    expect(Math.max(...wrapped.split("\n").map((l) => l.length))).toBeLessThanOrEqual(72);
    expect(wrapped.replace(/\n/g, " ")).toContain("crate-0 1.0.0, crate-1 1.0.0,");
  });
});

describe("the licences window", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });
  const serve = (status: number, body: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

  it("shows the list", async () => {
    serve(200, "Simplesaurus 0.1.0\n\nyjs 13.6.0: MIT");
    inSettings();
    await openLicences();
    expect(document.querySelector(".licences-text")?.textContent).toContain("yjs 13.6.0: MIT");
  });

  it("says when this copy hasn't got one: none built, or a dev server's page in its place", async () => {
    serve(404, "");
    expect(await loadLicences()).toBeNull();
    serve(200, "<!doctype html><html>");
    expect(await loadLicences()).toBeNull();
    inSettings();
    await openLicences();
    expect(document.querySelector(".licences-missing")?.textContent).toContain("built for release");
  });
});
