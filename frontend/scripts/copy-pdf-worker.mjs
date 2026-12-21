// Copies the pdf.js worker to public/, where the browser loads it from
// (src/lib/pdf.ts). Runs before `next dev` and `next build`, so the
// worker always matches the installed pdfjs-dist version.
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const source = require.resolve("pdfjs-dist/build/pdf.worker.min.mjs");
fs.copyFileSync(source, new URL("../public/pdf.worker.min.mjs", import.meta.url));
