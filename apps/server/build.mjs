import { build } from "esbuild";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

// Version par défaut (APP_VERSION) : celle du package.json racine, figée dans le bundle.
const { version } = JSON.parse(readFileSync("../../package.json", "utf8"));

// dist/ : server.mjs, server.mjs.LEGAL.txt, healthcheck.mjs, copiés tels quels dans le dossier de version.
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/server.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  minify: true,
  sourcemap: false,
  legalComments: "external",
  define: { __VAEOM_VERSION__: JSON.stringify(version) },
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
});
writeFileSync(
  "dist/healthcheck.mjs",
  "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1));\n",
);
