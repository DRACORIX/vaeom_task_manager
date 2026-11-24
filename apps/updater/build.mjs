import { build } from "esbuild";
import { rmSync } from "node:fs";

// dist/ ne contient que updater.mjs (+ updater.mjs.LEGAL.txt s'il y a des mentions légales) : copié tel quel dans la version.
rmSync("dist", { recursive: true, force: true });
await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/updater.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  minify: true,
  legalComments: "external",
});
