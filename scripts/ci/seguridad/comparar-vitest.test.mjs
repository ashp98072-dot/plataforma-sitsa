import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const informe = (raiz, pruebas) => ({ testResults: [{ name: `${raiz}/src/a.test.ts`, status: "passed", assertionResults: pruebas.map(([n, status]) => ({ fullName: n, status })) }] });
function correr(base, parche) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cmp-")); fs.writeFileSync(`${d}/b.json`, JSON.stringify(informe("/b", base))); fs.writeFileSync(`${d}/p.json`, JSON.stringify(informe("/p", parche)));
  return spawnSync("node", [new URL("./comparar-vitest.mjs", import.meta.url).pathname, `${d}/b.json`, `${d}/p.json`, "/b", "/p"], { encoding: "utf8" });
}
const base = [["ok", "passed"], ["roto", "failed"], ["omitida", "skipped"]];
test("resultados idénticos (incluidos fallos y omitidas preexistentes) = sin diferencias", () => assert.equal(correr(base, base).status, 0));
test("un fallo nuevo en el parche hace fallar la comparación", () => assert.equal(correr(base, [["ok", "failed"], ["roto", "failed"], ["omitida", "skipped"]]).status, 1));
test("una prueba pasada que ahora se omite hace fallar", () => assert.equal(correr(base, [["ok", "skipped"], ["roto", "failed"], ["omitida", "skipped"]]).status, 1));
test("una prueba que desaparece o se añade hace fallar", () => { assert.equal(correr(base, base.slice(0, 2)).status, 1); assert.equal(correr(base, [...base, ["nueva", "passed"]]).status, 1); });
test("un fallo preexistente que se corrige también se informa (cambio de estado)", () => assert.equal(correr(base, [["ok", "passed"], ["roto", "passed"], ["omitida", "skipped"]]).status, 1));
