// MIL-ACEL-HOSTINGER-02 (P0-D) — Pruebas negativas del verificador de paquetes: allowlist completa, enlaces simbólicos, rutas peligrosas, archivos que el escáner no
// puede inspeccionar, artefacto de homologación en un paquete productivo y secretos de homologación.
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verificarArbol, verificarZip } from "../../../scripts/hostinger/paquete.mjs";

const NULO = 'export const ARTEFACTO_HOMOLOGACION: string | null = null;\n';
const ID = "hom-" + "a".repeat(64);
const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function arbol(extra: Record<string, string | Buffer> = {}, artefacto = NULO): string {
  const d = mkdtempSync(join(tmpdir(), "pk-test-")); dirs.push(d);
  const archivos: Record<string, string | Buffer> = { "package.json": "{}", "src/lib/homologacion/artefacto.ts": artefacto, "src/app/page.tsx": "export default function P(){return null}", ...extra };
  for (const [r, c] of Object.entries(archivos)) { mkdirSync(join(d, r, ".."), { recursive: true }); writeFileSync(join(d, r), c); }
  return d;
}
const reglas = (d: string, perfil: "productivo" | "homologacion" = "productivo") => (verificarArbol(d, { perfil }).violaciones as { ruta: string; regla: string }[]).map((v) => `${v.ruta}: ${v.regla}`).join("\n");

describe("paquete: verificación completa del árbol", () => {
  it("un árbol mínimo correcto no tiene violaciones", () => { expect(reglas(arbol())).toBe(""); });
  it("rechaza entradas de la raíz fuera de la lista permitida", () => {
    expect(reglas(arbol({ "backup-final.txt": "x" }))).toMatch(/backup-final\.txt: entrada de la raíz fuera de la lista permitida/);
    expect(reglas(arbol({ "otra-carpeta/leeme.txt": "x" }))).toMatch(/otra-carpeta/);
  });
  it("rechaza scripts fuera de la clausura permitida", () => {
    expect(reglas(arbol({ "scripts/herramienta-extra.mjs": "export {}" }))).toMatch(/scripts\/herramienta-extra\.mjs: script fuera de la lista permitida/);
  });
  it("rechaza enlaces simbólicos (a archivos y a carpetas), también dentro de src", () => {
    const d = arbol(); symlinkSync("/etc/passwd", join(d, "src/app/enlace.ts")); symlinkSync("/tmp", join(d, "public-link"));
    const r = reglas(d); expect(r).toMatch(/src\/app\/enlace\.ts: enlace simbólico/); expect(r).toMatch(/public-link: enlace simbólico/);
  });
  it("rechaza archivos grandes que el escáner no puede inspeccionar (texto o binario), salvo binarios públicos", () => {
    const grande = Buffer.alloc(5 * 1024 * 1024, 97);
    const r = reglas(arbol({ "src/app/datos.json": grande, "src/lib/blob.bin": grande, "public/foto.png": grande, "public/volcado.txt": grande }));
    expect(r).toMatch(/src\/app\/datos\.json: archivo de 5 MB/); expect(r).toMatch(/src\/lib\/blob\.bin/); expect(r).toMatch(/public\/volcado\.txt: archivo de 5 MB/);
    expect(r).not.toMatch(/public\/foto\.png/);
  });
  it("rechaza archivos binarios no reconocidos aunque sean pequeños", () => { expect(reglas(arbol({ "src/lib/raro.dat": Buffer.from([0, 1, 2, 3]) }))).toMatch(/raro\.dat: archivo no textual no reconocido/); });
  it("rechaza rutas con «..» o barras invertidas", () => { expect(reglas(arbol({ "src/a\\b.ts": "x" }))).toMatch(/ruta absoluta, con «\.\.» o con caracteres no admitidos/); });
  it("rechaza secretos y archivos de homologación en cualquier paquete", () => {
    const tok = "c".repeat(64);
    expect(reglas(arbol({ "src/lib/x.ts": `export const t = "x";\n// HOM_TOKEN=${tok}\n` }))).toMatch(/token o contraseña del perfil de homologación/);
    expect(reglas(arbol({ "hom-secretos.env": "x" }))).toMatch(/archivo privado/);
    expect(reglas(arbol({ "src/lib/hom-usuarios.txt": "x" }))).toMatch(/archivo privado/);
    expect(reglas(arbol({ "src/lib/respaldo-hom.sql": "-- x" }))).toMatch(/SQL fuera|volcado|respaldo/);
  });
});

describe("paquete: el artefacto de homologación nunca entra en uno productivo", () => {
  it("el paquete productivo exige ARTEFACTO_HOMOLOGACION = null", () => {
    expect(reglas(arbol({}, `export const ARTEFACTO_HOMOLOGACION: string | null = "${ID}";\n`))).toMatch(/debe llevar ARTEFACTO_HOMOLOGACION = null/);
    expect(reglas(arbol({}, "export const X = 1;\n"))).toMatch(/debe llevar ARTEFACTO_HOMOLOGACION = null/);
  });
  it("un identificador de artefacto en cualquier otro archivo de un paquete productivo se rechaza", () => { expect(reglas(arbol({ "src/lib/copia.ts": `export const a = "${ID}";` }))).toMatch(/identificador de artefacto de homologación/); });
  it("el paquete de homologación exige un identificador válido y admite HOMOLOGACION-ENV.txt", () => {
    expect(reglas(arbol({ "HOMOLOGACION-ENV.txt": "x" }, `export const ARTEFACTO_HOMOLOGACION: string | null = "${ID}";\n`), "homologacion")).toBe("");
    expect(reglas(arbol({}, NULO), "homologacion")).toMatch(/debe llevar un identificador de artefacto válido/);
    expect(reglas(arbol({}, 'export const ARTEFACTO_HOMOLOGACION: string | null = "hom-corto";\n'), "homologacion")).toMatch(/identificador de artefacto válido/);
    expect(reglas(arbol({ "HOMOLOGACION-ENV.txt": "x" }))).toMatch(/HOMOLOGACION-ENV\.txt: entrada de la raíz/);   // en uno productivo no se admite
  });
  it("el código versionado trae artefacto null", () => { expect(readFileSync("src/lib/homologacion/artefacto.ts", "utf8")).toContain(NULO.trim()); });
});

describe("paquete: ZIP con entradas peligrosas", () => {
  it("un ZIP con enlace simbólico se rechaza sin extraerlo", () => {
    const d = arbol(); symlinkSync("/etc/passwd", join(d, "src/app/enlace.ts"));
    const zip = join(d, "..", `t-${Date.now()}.zip`); execFileSync("zip", ["-q", "-r", "-y", zip, "."], { cwd: d }); dirs.push(zip);
    const r = verificarZip(zip) as { violaciones: { regla: string }[] }; expect(r.violaciones.map((v) => v.regla).join()).toMatch(/enlace simbólico/);
  });
  it("un ZIP limpio se acepta y uno con archivo inesperado se rechaza", () => {
    const d = arbol(); const zip = join(d, "..", `l-${Date.now()}.zip`); execFileSync("zip", ["-q", "-r", zip, "."], { cwd: d }); dirs.push(zip);
    expect((verificarZip(zip) as { violaciones: unknown[] }).violaciones).toEqual([]);
    const d2 = arbol({ "sobrante.txt": "x" }); const zip2 = join(d2, "..", `m-${Date.now()}.zip`); execFileSync("zip", ["-q", "-r", zip2, "."], { cwd: d2 }); dirs.push(zip2);
    expect((verificarZip(zip2) as { violaciones: { regla: string }[] }).violaciones.map((v) => v.regla).join()).toMatch(/fuera de la lista permitida/);
  });
});
