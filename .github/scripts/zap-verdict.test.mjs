// Tests du verdict ZAP (S-38) : node --test .github/scripts/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL, fileURLToPath } from "node:url";
import { lireRegles, verdict } from "./zap-verdict.mjs";

const regles = lireRegles(readFileSync(fileURLToPath(new URL("../../.zap/rules.tsv", import.meta.url)), "utf8"));
const site = (alerts) => ({ site: [{ "@name": "http://localhost:8080", alerts }] });
const alerte = (pluginid, alertRef, name, uris) => ({ pluginid, alertRef, name, riskcode: "0", confidence: "2", instances: uris.map((uri) => ({ uri })) });

test("la règle 10049 n'est plus ignorée en bloc", () => {
  assert.equal(regles.get("10049"), "WARN");
});

test("index.html stockable et cachable (régression S-16) : échec", () => {
  const r = verdict(site([alerte("10049", "10049-3", "Storable and Cacheable Content", ["http://localhost:8080/", "http://localhost:8080/assets/index-abc123.js"])]), regles);
  assert.equal(r.echecs.length, 1);
  assert.match(r.echecs[0], /localhost:8080\/(?!assets)/);
  assert.doesNotMatch(r.echecs[0], /assets/);
});

test("une route de l'application en cache (ex. /agenda) : échec", () => {
  const r = verdict(site([alerte("10049", "10049-3", "Storable and Cacheable Content", ["http://localhost:8080/agenda"])]), regles);
  assert.equal(r.echecs.length, 1);
});

test("fichiers statiques hachés en cache longue durée, pages en no-store : avertissement seulement", () => {
  const r = verdict(
    site([
      alerte("10049", "10049-3", "Storable and Cacheable Content", ["http://localhost:8080/assets/index-abc123.js", "http://localhost:8080/favicon.svg"]),
      alerte("10049", "10049-1", "Non-Storable Content", ["http://localhost:8080/", "http://localhost:8080/robots.txt"]),
    ]),
    regles,
  );
  assert.deepEqual(r.echecs, []);
  assert.equal(r.avertissements.length, 2);
});

test("ancien rapport sans alertRef : reconnu par le nom", () => {
  const r = verdict(site([{ pluginid: "10049", alert: "Storable and Cacheable Content", instances: [{ uri: "http://localhost:8080/" }] }]), regles);
  assert.equal(r.echecs.length, 1);
});

test("toute autre alerte non ignorée échoue, les règles ignorées et les faux positifs non", () => {
  const r = verdict(
    site([
      alerte("10038", "10038-1", "Content Security Policy (CSP) Header Not Set", ["http://localhost:8080/"]),
      alerte("10109", "10109", "Modern Web Application", ["http://localhost:8080/"]),
      { ...alerte("10020", "10020-1", "Missing Anti-clickjacking Header", ["http://localhost:8080/"]), confidence: "0" },
    ]),
    regles,
  );
  assert.equal(r.echecs.length, 1);
  assert.match(r.echecs[0], /^10038/);
});

test("rapport vide : échec (un scan qui n'a rien vu ne prouve rien)", () => {
  assert.equal(verdict({}, regles).echecs.length, 1);
  assert.equal(verdict({ site: [] }, regles).echecs.length, 1);
});
