// MIL-ACEL-HOSTINGER-03 P1 — El paquete de aceptación está completo, vigente y NO afirma más de lo verificado.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const RAIZ = path.resolve(__dirname, "../../..");
const D = "docs/MIL-ACEL/aceptacion-homologacion";
const leer = (r: string) => readFileSync(path.join(RAIZ, D, r), "utf8");
const filasCsv = (t: string) => { const f: string[][] = []; let c: string[] = [], v = "", q = false; for (let i = 0; i < t.length; i++) { const ch = t[i]; if (q) { if (ch === '"' && t[i + 1] === '"') { v += '"'; i++; } else if (ch === '"') q = false; else v += ch; } else if (ch === '"') q = true; else if (ch === ",") { c.push(v); v = ""; } else if (ch === "\n") { c.push(v); f.push(c); c = []; v = ""; } else v += ch; } return f; };

describe("guion de pruebas manuales", () => {
  const filas = filasCsv(leer("GUION-PRUEBAS-MANUALES.csv").replace(/^\ufeff/, ""));
  it("está vigente respecto de los recorridos automatizados (se regenera de ellos)", () => {
    expect(() => execFileSync(process.execPath, ["scripts/hostinger/generar-guion-aceptacion.mjs", "--verificar"], { cwd: RAIZ, stdio: "pipe" })).not.toThrow();
  });
  it("cada fila tiene módulo, rol, resultado esperado, referencia automatizada y columnas para anotar el resultado", () => {
    expect(filas[0]).toEqual(["ID", "Módulo", "Sección del recorrido", "Rol de ejecución (sugerido)", "Operación y resultado esperado", "Cifras de control citadas", "Resultado obtenido (completar)", "Aprueba / Rechaza", "Referencia automatizada"]);
    const datos = filas.slice(1).filter((f) => f.length > 1);
    expect(datos.length).toBeGreaterThan(700);
    for (const f of datos) { expect(f).toHaveLength(9); expect(f[0]).toMatch(/^[A-Z]{3}-\d{3}$/); expect(f[4].length).toBeGreaterThan(8); expect(f[6]).toBe(""); expect(f[7]).toBe(""); expect(f[8]).toMatch(/\.mjs:\d+$/); }
    expect(new Set(datos.map((f) => f[0])).size).toBe(datos.length);
    expect(new Set(datos.map((f) => f[1])).size).toBe(13);
  });
  it("cubre Reportes Semanales, fondos y liquidaciones, seguridad B1 y los módulos financieros", () => {
    const mods = new Set(filas.slice(1).map((f) => f[1]));
    for (const m of ["Reportes Semanales → Facturación → CxC → Tesorería → Mayor", "Caja chica, fondos, activos y partidas recurrentes", "Seguridad: permisos, B1 y segregación de funciones", "Tesorería y Bancos", "Facturación y Cuentas por Cobrar", "Compras y Cuentas por Pagar"]) expect(mods.has(m)).toBe(true);
  });
});

describe("documentos del paquete", () => {
  it("el registro de diferencias tiene decisión pendiente y tratamiento en cada fila, y cubre los seis grupos sin cobertura", () => {
    const f = filasCsv(leer("REGISTRO-DIFERENCIAS-MILENIUM.csv").replace(/^\ufeff/, "")).filter((x) => x.length > 1);
    expect(f.length).toBeGreaterThanOrEqual(14);
    for (const x of f.slice(1)) { expect(x).toHaveLength(9); expect(x[6].length).toBeGreaterThan(3); expect(x[8]).toBe(""); }
    const todo = f.map((x) => x.join(" ")).join(" ");
    for (const id of ["D07", "D09", "O03", "O08", "S01", "S03", "S06", "S07", "S09", "P01", "P06", "Q05", "R08", "R11"]) expect(todo).toContain(id);
  });
  it("el plan S09 no ejecuta nada, deja las decisiones al responsable y conserva A+B1 y la cobertura", () => {
    const p = leer("PLAN-CONTINGENCIA-S09.md");
    expect(p).toMatch(/No se ejecuta ninguna migración/); expect(p).toMatch(/DECISIÓN/); expect(p).toMatch(/177\/195 = 90,8 %/); expect(p).toMatch(/A\+B1: \*\*NO APROBADO\*\*/); expect(p).toMatch(/Lo que este plan NO hace/);
    for (const c of ["G1", "G2", "G3", "G4", "G5"]) expect(p).toContain(`| ${c} |`);
  });
  it("el paquete declara su nivel de evidencia sin afirmar aprobación de producción", () => {
    const t = leer("PAQUETE-ACEPTACION.md");
    expect(t).toMatch(/VERIFICADOS TÉCNICAMENTE en CI/); expect(t).toMatch(/No PROBADO por personas/); expect(t).toMatch(/NO APROBADO/); expect(t).toMatch(/90,8 %/);
    for (const u of ["u91", "u92", "u93", "u94", "u98", "admin_hom"]) expect(t).toContain(u);
    for (const s of ["Criterios de aprobación y rechazo", "EXCLUIDA del primer alcance", "Cifras de control clave"]) expect(t).toContain(s);
    expect(t).not.toMatch(/APROBADO PARA PRODUCCIÓN\*\*\.? ?(?!$)(?:sí|está)/i);
  });
  it("las cifras del paquete existen en el guion (no se inventan)", () => {
    const g = leer("GUION-PRUEBAS-MANUALES.csv"), t = leer("PAQUETE-ACEPTACION.md");
    for (const ref of ["Q1,680.00", "2,464.00", "Q2,714.00", "196.67", "373.33", "112.00", "Q240.00", "3250.00", "35.50", "Q850", "Q820.00"]) { expect(t).toContain(ref); expect(g).toContain(ref); }
  });
});
