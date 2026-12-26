// MIL-ACEL-HOSTINGER-01 — Pruebas del empaquetado seguro: ningún archivo privado puede terminar dentro del paquete.
import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
// El módulo es JavaScript: se tipa como any para las pruebas.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as PAQ from "../../../scripts/hostinger/paquete.mjs";
const { planDelPaquete, verificarArchivos, prepararStage, leerDe, verificarZip, clausuraDeScripts, lista } = PAQ as any;

const raizReal = process.cwd();
const temporales: string[] = [];
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); temporales.push(d); return d; };
afterAll(() => { for (const d of temporales) fs.rmSync(d, { recursive: true, force: true }); });
const escribe = (raiz: string, rel: string, txt = "x") => { const f = path.join(raiz, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); };

/** Repositorio mínimo válido + (opcionalmente) archivos privados plantados en todos los sitios posibles. */
function repoFalso(plantar: boolean) {
  const r = tmp("paqrepo-");
  for (const f of ["package.json", "package-lock.json", "next.config.ts", "tsconfig.json", "postcss.config.mjs", "next-env.d.ts", "DEPLOY-HOSTINGER.md", "env.hostinger.example", "scripts/start-hostinger.mjs", "scripts/next-command.mjs", "scripts/sandbox-config.mjs", "scripts/init-db.mjs", "src/app/page.tsx", "src/lib/a.ts", "public/logo.svg", "sql/schema.sql"]) escribe(r, f, f.endsWith(".mjs") ? "export {};" : "ok");
  escribe(r, "env.hostinger.example", "DB_PASSWORD=tu_password_mysql\nAUTH_SECRET=secreto-largo-aleatorio\n");
  escribe(r, "src/lib/usa-script.ts", `import { x } from "../../scripts/ci/canecas/util.mjs"; export const y = x;`);
  escribe(r, "scripts/ci/canecas/util.mjs", `import { z } from "../../prototipos/otro.mjs"; export const x = z;`); escribe(r, "scripts/prototipos/otro.mjs", "export const z = 1;");
  if (plantar) {
    for (const f of [".env", ".env.local", ".env.production", ".lab-homologacion/usuarios.txt", ".lab-homologacion/auth.secret", ".lab-homologacion/base-sintetica.sql", ".lab-homologacion/next.log", "artifacts/informe.pdf", "C:/Users/x/secreto.txt", "__pycache__/a.pyc", "uploads/comprobante.pdf", "dist-hostinger/viejo.zip", "node_modules/x/index.js", ".next/cache/x", ".git/config", ".github/workflows/a.yml", ".claude/settings.local.json", "docs/evidencia.log", "docs/dump.sql", "infra/x.pem", "respaldo-produccion.sql", "volcado.sql", "base.sqlite", "clave.pem", "server.key", "cert.pfx", "debug.log", "next.pid", "usuarios.txt", "auth.secret", "src/.env", "src/lib/credenciales.pem", "src/lib/volcado-datos.sql", "sql/dump-produccion.sql", "scripts/lab/homologacion/usuarios.txt", "public/backup.zip", "sql/.env"]) escribe(r, f, "contenido privado");
  }
  return r;
}

describe("paquete: ningún archivo privado entra aunque exista en el árbol de trabajo", () => {
  it("el plan no incluye ninguno de los archivos privados plantados", () => {
    const r = repoFalso(true); const plan: string[] = planDelPaquete(r);
    for (const prohibido of [".env", ".env.local", ".lab-homologacion/usuarios.txt", "artifacts/informe.pdf", "C:/Users/x/secreto.txt", "docs/dump.sql", "respaldo-produccion.sql", "clave.pem", "debug.log", "usuarios.txt", "auth.secret", "dist-hostinger/viejo.zip", "node_modules/x/index.js", ".git/config", ".claude/settings.local.json"]) expect(plan).not.toContain(prohibido);
    expect(plan.some((f) => f.startsWith(".lab-homologacion") || f.startsWith("artifacts") || f.startsWith("C:") || f.startsWith("docs/"))).toBe(false);
  });
  it("los privados que están DENTRO de carpetas permitidas hacen fallar el empaquetado (fail-closed) y no se copia nada", () => {
    const r = repoFalso(true); const stage = tmp("paqstage-");
    expect(() => prepararStage(r, stage)).toThrow(/Paquete RECHAZADO/);
    let e: any; try { prepararStage(r, stage); } catch (x) { e = x; }
    const rutas = e.violaciones.map((v: any) => v.ruta);
    for (const esperado of ["src/.env", "src/lib/credenciales.pem", "src/lib/volcado-datos.sql", "sql/dump-produccion.sql", "sql/.env", "public/backup.zip"]) expect(rutas).toContain(esperado);
    expect(fs.readdirSync(stage)).toEqual([]);
  });
  it("sin archivos privados el paquete se genera completo, con la clausura de scripts importados por src/", () => {
    const r = repoFalso(false); const stage = tmp("paqstage-"); const plan: string[] = prepararStage(r, stage);
    expect(plan).toEqual(expect.arrayContaining(["scripts/ci/canecas/util.mjs", "scripts/prototipos/otro.mjs", "scripts/start-hostinger.mjs", "src/app/page.tsx", "sql/schema.sql"]));
    expect(lista(stage).sort()).toEqual([...plan].sort());
  });
  it("el ZIP generado se verifica por su contenido real: un ZIP con archivos privados es RECHAZADO", () => {
    if (spawnSync("zip", ["-v"]).status !== 0) return;
    const r = repoFalso(false); escribe(r, ".lab-homologacion/usuarios.txt", "Contraseña: x"); escribe(r, "artifacts/a.txt");
    const zip = path.join(tmp("paqzip-"), "malo.zip"); expect(spawnSync("zip", ["-q", "-r", zip, ".lab-homologacion", "artifacts", "src"], { cwd: r }).status).toBe(0);
    const inf = verificarZip(zip); const rutas = inf.violaciones.map((v: any) => v.ruta);
    expect(rutas).toEqual(expect.arrayContaining([".lab-homologacion/usuarios.txt", "artifacts/a.txt"]));
    const cli = spawnSync(process.execPath, ["scripts/hostinger/verificar-paquete.mjs", zip], { cwd: raizReal, encoding: "utf8" });
    expect(cli.status).toBe(1); expect(cli.stderr).toMatch(/PAQUETE RECHAZADO/);
  });
});

describe("verificarArchivos: reglas de contenido", () => {
  const verifica = (rel: string, txt: string) => { const r = tmp("paqcont-"); escribe(r, rel, txt); return verificarArchivos([rel], leerDe(r)).map((v: any) => v.regla); };
  it("detecta una clave privada dentro de un archivo permitido", () => { expect(verifica("src/lib/k.ts", "const k = `-----BEGIN RSA PRIVATE KEY-----\nMII`;").join()).toMatch(/clave privada/); });
  it("detecta un token de GitHub", () => { expect(verifica("src/lib/t.ts", "const t = 'ghp_" + "a".repeat(36) + "';").join()).toMatch(/token de GitHub/); });
  it("detecta contraseñas y secretos reales en formato de archivo de entorno (no las plantillas)", () => {
    expect(verifica("DEPLOY-HOSTINGER.md", "DB_PASSWORD=Sup3rSecreta-2026\n").join()).toMatch(/secreto asignado/);
    expect(verifica("env.hostinger.example", "AUTH_SECRET=3f9a8c1d2b7e4f60a1b2c3d4e5f60718\n").join()).toMatch(/secreto asignado/);
    expect(verifica("env.hostinger.example", "DB_PASSWORD=tu_password_mysql\nAUTH_SECRET=secreto-largo-aleatorio\nFEL_CLAVE=\n")).toEqual([]);
  });
  it("detecta un volcado de base de datos dentro de sql/", () => { expect(verifica("sql/x.sql", "-- MariaDB dump 10.19  Distrib 11.8\nINSERT INTO usuarios VALUES (1);").join()).toMatch(/volcado/); });
  it("un SQL de esquema legítimo en sql/ o src/**/sql/ no genera violaciones", () => {
    expect(verifica("sql/ok.sql", "CREATE TABLE a (id INT);")).toEqual([]);
    expect(verifica("src/lib/x/sql/ok.sql", "CREATE TABLE a (id INT);")).toEqual([]);
  });
  it("el paquete no incluye archivos de prueba de src/", () => { const r = repoFalso(false); escribe(r, "src/lib/a.test.ts", "x"); expect(planDelPaquete(r)).not.toContain("src/lib/a.test.ts"); });
});

describe("repositorio real", () => {
  it("el paquete real no tiene ninguna violación y contiene toda la clausura de scripts que src/ importa", () => {
    const plan: string[] = planDelPaquete(raizReal);
    expect(verificarArchivos(plan, leerDe(raizReal))).toEqual([]);
    const src = plan.filter((f) => f.startsWith("src/"));
    const cl: string[] = clausuraDeScripts(raizReal, src); expect(cl.length).toBeGreaterThan(5);
    for (const s of cl) expect(plan).toContain(s);
    for (const f of ["package.json", "package-lock.json", "next.config.ts", "scripts/start-hostinger.mjs", "scripts/sandbox-config.mjs", "sql/schema.sql"]) expect(plan).toContain(f);
  });
  it("nada de .lab-homologacion, artifacts, docs ni pruebas viaja en el paquete real", () => {
    const plan: string[] = planDelPaquete(raizReal);
    expect(plan.filter((f) => /^(\.lab-homologacion|artifacts|C:|docs|infra|\.github|\.claude)\//.test(f) || /\.test\.(ts|tsx)$/.test(f) || /^scripts\/lab\//.test(f))).toEqual([]);
  });
});
