import test from "node:test";
import assert from "node:assert/strict";
import { extraerPaquetes, analizarRango, enRango, evaluar, aplicarExcepciones, codigoSalida, contrastar, avisoDesdeOsv } from "./auditor.mjs";

const lock = (m) => ({ packages: { "": {}, ...Object.fromEntries(Object.entries(m).map(([ruta, version]) => [`node_modules/${ruta}`, { version }])) } });
const aviso = (extra = {}) => ({ ghsa_id: "GHSA-test-0001-aaaa", severity: "high", summary: "x", vulnerabilities: [{ package: { name: "minimatch" }, vulnerable_version_range: ">= 7.0.0, < 11.0.1", first_patched_version: "11.0.1" }], ...extra });

test("regresión lote.find(): se evalúan TODAS las versiones del paquete, no solo la primera", () => {
  // 3.1.5 aparece primero y es segura; 10.2.6 (después) es vulnerable y NO debe pasar desapercibida
  const p = extraerPaquetes(lock({ "a/node_modules/minimatch": "3.1.5", "minimatch": "10.2.6", "b/node_modules/minimatch": "5.1.9" }));
  const h = evaluar(p, [aviso()]);
  assert.ok(h.some((x) => x.instalada === "10.2.6"));
  assert.ok(!h.some((x) => x.instalada === "3.1.5"));
  assert.deepEqual(h.map((x) => x.instalada), ["10.2.6"]);
});

test("varias versiones vulnerables del mismo paquete se informan todas", () => {
  const p = extraerPaquetes(lock({ "minimatch": "7.4.0", "x/node_modules/minimatch": "10.2.6", "y/node_modules/minimatch": "11.0.31" }));
  assert.deepEqual(evaluar(p, [aviso()]).map((x) => x.instalada).sort(), ["10.2.6", "7.4.0"]);
});

test("rango inválido no produce falso negativo: queda como infracción", () => {
  const p = extraerPaquetes(lock({ minimatch: "11.0.31" }));
  for (const r of ["", null, undefined, "foo", ">= x.y.z", ">=7.0.0 <11", "^7.0.0 || ^8"]) {
    const h = evaluar(p, [aviso({ vulnerabilities: [{ package: { name: "minimatch" }, vulnerable_version_range: r }] })]);
    assert.equal(h.length, 1, `rango ${JSON.stringify(r)} debe informarse`);
    assert.equal(h[0].motivo, "rango-ilegible");
  }
});

test("versión instalada ilegible o ausente se informa", () => {
  const p = extraerPaquetes({ packages: { "node_modules/minimatch": { version: "latest" }, "node_modules/otro/node_modules/minimatch": {} } });
  assert.deepEqual(evaluar(p, [aviso()]).map((x) => x.motivo), ["version-instalada-ilegible", "version-instalada-ilegible"]);
});

test("operadores y límites del rango", () => {
  assert.deepEqual(analizarRango("<= 3.24.6"), [{ op: "<=", version: "3.24.6" }]);
  assert.equal(enRango("3.24.6", analizarRango("<= 3.24.6")), true);
  assert.equal(enRango("3.25.0", analizarRango("<= 3.24.6")), false);
  assert.equal(enRango("11.0.1", analizarRango(">= 7.0.0, < 11.0.1")), false);
  assert.equal(enRango("11.0.0", analizarRango(">= 7.0.0, < 11.0.1")), true);
  assert.equal(enRango("1.2.3", analizarRango("= 1.2.3")), true);
  assert.equal(analizarRango(">= 7.0.0, < nope"), null);
});

test("el control falla (código ≠ 0) con hallazgos no exceptuados y pasa sin ellos", () => {
  const p = extraerPaquetes(lock({ minimatch: "10.2.6" }));
  const sin = aplicarExcepciones(evaluar(p, [aviso()]), []);
  assert.equal(codigoSalida(sin), 1);
  const limpio = aplicarExcepciones(evaluar(extraerPaquetes(lock({ minimatch: "11.0.31" })), [aviso()]), []);
  assert.equal(codigoSalida(limpio), 0);
});

test("excepciones: solo valen si son expresas, vigentes, con motivo y coinciden en GHSA/paquete/versión", () => {
  const h = evaluar(extraerPaquetes(lock({ minimatch: "10.2.6" })), [aviso()]);
  const ok = { ghsa: "GHSA-test-0001-aaaa", paquete: "minimatch", version: "10.2.6", motivo: "solo desarrollo", vence: "2099-01-01" };
  assert.equal(codigoSalida(aplicarExcepciones(h, [ok])), 0);
  assert.equal(aplicarExcepciones(h, [ok]).exceptuados[0].excepcion.motivo, "solo desarrollo");
  const hoy = new Date("2026-12-30");
  for (const mala of [{ ...ok, vence: "2020-01-01" }, { ...ok, motivo: "" }, { ...ok, ghsa: "GHSA-otra" }, { ...ok, paquete: "semver" }, { ...ok, version: "9.9.9" }, { ...ok, vence: undefined }])
    assert.equal(codigoSalida(aplicarExcepciones(h, [mala], hoy)), 1, JSON.stringify(mala));
});

test("avisos retirados se ignoran; paquetes no instalados no generan hallazgo", () => {
  const p = extraerPaquetes(lock({ minimatch: "10.2.6" }));
  assert.equal(evaluar(p, [aviso({ withdrawn_at: "2026-01-01" })]).length, 0);
  assert.equal(evaluar(extraerPaquetes(lock({ semver: "7.8.6" })), [aviso()]).length, 0);
});

test("contraste con listado externo: base detectada, parche corregido", () => {
  const entradas = [{ vulnerability_id: "GHSA-test-0001-aaaa", package_name: "minimatch", installed_version: "10.2.6", fix_version: "11.0.1" }];
  const base = extraerPaquetes(lock({ minimatch: "10.2.6", "x/node_modules/minimatch": "3.1.5" }));
  const parche = extraerPaquetes(lock({ minimatch: "11.0.31", "x/node_modules/minimatch": "3.1.5" }));
  const [c] = contrastar(entradas, new Map([["GHSA-test-0001-aaaa", aviso()]]), base, parche);
  assert.equal(c.detectado_en_base, true);
  assert.equal(c.estado, "CORREGIDO");
  const [m] = contrastar(entradas, new Map([["GHSA-test-0001-aaaa", aviso()]]), base, base);
  assert.equal(m.estado, "PENDIENTE");
});

test("versiones parciales del rango de GitHub (\"13.0\") se interpretan; no son falsos positivos ni se descartan", () => {
  assert.deepEqual(analizarRango(">= 13.0, < 14.2.30"), [{ op: ">=", version: "13.0.0" }, { op: "<", version: "14.2.30" }]);
  const p = extraerPaquetes(lock({ next: "16.5.3", "x/node_modules/next": "14.2.10" }));
  const a = aviso({ vulnerabilities: [{ package: { name: "next" }, vulnerable_version_range: ">= 13.0, < 14.2.30", first_patched_version: "14.2.30" }] });
  assert.deepEqual(evaluar(p, [a]).map((x) => x.instalada), ["14.2.10"]);
  assert.equal(analizarRango(">= 13.x, < 14"), null);
});

test("sin aviso oficial: con varias líneas mayores instaladas no se da por corregido", () => {
  const e = [{ vulnerability_id: "GHSA-sin-aviso-0001", package_name: "semver", installed_version: "7.8.5", fix_version: "7.8.6" }];
  const parche = extraerPaquetes(lock({ semver: "7.8.6", "x/node_modules/semver": "6.3.2" }));
  assert.equal(contrastar(e, new Map(), parche, parche)[0].estado, "SIN_VERIFICAR");
  const uno = extraerPaquetes(lock({ semver: "7.8.6" }));
  assert.match(contrastar(e, new Map(), uno, uno)[0].estado, /^CORREGIDO/);
});

test("OSV: los eventos introduced/fixed/last_affected se convierten en rangos evaluables", () => {
  const osv = { id: "GHSA-osv-0001", affected: [{ package: { ecosystem: "npm", name: "mysql2" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "3.26.0" }, { introduced: "4.0.0" }, { last_affected: "4.1.0" }] }] }, { package: { ecosystem: "PyPI", name: "mysql2" }, ranges: [] }] };
  const a = avisoDesdeOsv(osv, "mysql2");
  assert.deepEqual(a.vulnerabilities.map((v) => v.vulnerable_version_range), [">= 0, < 3.26.0", ">= 4.0.0, <= 4.1.0"]);
  const h = (v) => evaluar(extraerPaquetes(lock({ mysql2: v })), [a]).length;
  assert.deepEqual([h("3.23.2"), h("3.26.0"), h("3.27.0"), h("4.0.5"), h("4.2.0")], [1, 0, 0, 1, 0]);
});
