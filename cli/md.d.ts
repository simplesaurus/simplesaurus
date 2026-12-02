declare module "*.md" {
  const text: string;
  export default text;
}

// pdf.js's smaller builds (cli/pdf.ts): the same module as the one with types.
declare module "pdfjs-dist/legacy/build/pdf.min.mjs" {
  export * from "pdfjs-dist/legacy/build/pdf.mjs";
}
declare module "pdfjs-dist/legacy/build/pdf.worker.min.mjs";
