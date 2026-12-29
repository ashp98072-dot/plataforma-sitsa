// Hallazgo de la instalación real en Windows: el empaquetador exigía zip.exe. Ahora usa zip si existe y, si no, tar (bsdtar de Windows 10+). Pruebas con ejecutables REALES y con ausencia simulada.
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { crearZip } from "../../../scripts/hostinger/paquete.mjs";

const hay = (bin: string) => { try { execFileSync(bin, ["--version"], { stdio: "ignore" }); return true; } catch { return false; } };
const enoent = () => Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });

describe("crearZip (compatibilidad con Windows sin zip.exe)", () => {
  it("con ejecutables reales crea un ZIP legible con el contenido", () => {
    const stage = mkdtempSync(path.join(tmpdir(), "zipc-")); mkdirSync(path.join(stage, "a")); writeFileSync(path.join(stage, "a", "x.txt"), "hola"); const salida = path.join(tmpdir(), `zipc-${Date.now()}.zip`);
    try {
      if (!hay("zip") && !hay("tar")) return;                      // entorno sin ninguno: lo cubren las pruebas simuladas
      const usado = crearZip(stage, salida); expect(["zip", "tar"]).toContain(usado); expect(existsSync(salida)).toBe(true);
      if (hay("unzip")) expect(execFileSync("unzip", ["-Z1", salida], { encoding: "utf8" })).toContain("a/x.txt");
    } finally { rmSync(stage, { recursive: true, force: true }); rmSync(salida, { force: true }); }
  });
  it("sin zip.exe en Windows usa tar; con zip ausente en otra plataforma también cae a tar", () => {
    const llamadas: string[] = [];
    const ejecutar = ((bin: string) => { llamadas.push(bin); if (bin === "zip") throw enoent(); return Buffer.from(""); }) as never;
    expect(crearZip("/s", "/o.zip", { ejecutar, plataforma: "linux" })).toBe("tar"); expect(llamadas).toEqual(["zip", "tar"]);
    llamadas.length = 0; expect(crearZip("C:\\s", "C:\\o.zip", { ejecutar, plataforma: "win32" })).toBe("tar"); expect(llamadas).toEqual(["tar"]);     // en Windows se prefiere tar.exe
  });
  it("sin zip ni tar falla con un mensaje claro (no deja un ZIP a medias silencioso)", () => {
    const ejecutar = (() => { throw enoent(); }) as never;
    expect(() => crearZip("/s", "/o.zip", { ejecutar, plataforma: "win32" })).toThrow(/No se pudo crear el ZIP.*no disponible/);
  });
});

import { readFileSync } from "node:fs";
describe("instalar-candidato.ps1 -ConDatos: orden correcto y PowerShell 5.1", () => {
  const ps = readFileSync("scripts/hostinger/windows/instalar-candidato.ps1", "utf8");
  it("siembra ANTES de sellar, y sellar→endurecer→aislamiento→usuarios en ese orden", () => {
    const i = (t: string) => ps.indexOf(t);
    expect(i("sembrar-homologacion.mjs")).toBeGreaterThan(i("'instalar')"));
    expect(i("laboratorio-f2.mjs")).toBeGreaterThan(i("sembrar-homologacion.mjs"));
    expect(i("pack-homologacion.mjs")).toBeGreaterThan(i("laboratorio-f2.mjs"));
    expect(i("'sellar', 'endurecer', 'probar-aislamiento', 'usuarios'")).toBeGreaterThan(i("pack-homologacion.mjs"));
  });
  it("ASCII, sin sintaxis de PowerShell 7 y sin imprimir contrasenas", () => {
    expect(/[^\x00-\x7F]/.test(ps)).toBe(false);
    expect(/\?\?|\?\./.test(ps.replace(/"[^"]*"/g, '""'))).toBe(false);
    expect(ps).not.toMatch(/Write-Host[^\n]*(PASSWORD|CLAVE)\b[^\n]*\$/i);
  });
});
