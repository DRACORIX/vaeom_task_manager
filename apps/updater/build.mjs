import { build } from "esbuild";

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
