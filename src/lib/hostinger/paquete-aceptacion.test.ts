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

describe("guía rápida de homologación inicial (HOSTINGER-03B)", () => {
  const guia = leer("GUIA-RAPIDA-HOMOLOGACION-INICIAL.md"), guion = filasCsv(leer("GUION-PRUEBAS-MANUALES.csv").replace(/^\ufeff/, "")).slice(1).filter((f) => f.length > 1);
  const pos = new Map(guion.map((f, i) => [f[0], i]));
  const filas = guia.split("\n").filter((l) => /^\| R\d\d \|/.test(l)).map((l) => l.split("|").map((c) => c.trim()));
  it("tiene entre 10 y 15 recorridos, cada uno con rol, filas del guion y cifra de control", () => {
    expect(filas.length).toBeGreaterThanOrEqual(10); expect(filas.length).toBeLessThanOrEqual(15);
    for (const f of filas) { expect(f[2].length).toBeGreaterThan(5); expect(f[3].length).toBeGreaterThan(3); expect(f[6].length).toBeGreaterThan(10); }
  });
  it("cada tramo de filas existe en el guion completo, en orden, y el número de pasos declarado es exacto", () => {
    let total = 0;
    for (const f of filas) {
      let n = 0;
      for (const tramo of f[4].split(";").map((t) => t.trim())) {
        const [a, b] = tramo.split("…").map((x) => x.trim()); expect(pos.has(a), a).toBe(true); expect(pos.has(b), b).toBe(true);
        const d = pos.get(b)! - pos.get(a)! + 1; expect(d, tramo).toBeGreaterThan(0); n += d;
      }
      expect(Number(f[5]), f[1]).toBe(n); total += n;
    }
    expect(guia).toContain(`cubren ${total} pasos`);
  });
  it("reutiliza el guion completo sin eliminar ni reducir criterios, y no afirma aprobación", () => {
    expect(guia).toMatch(/836 pasos/); expect(guia).toMatch(/No sustituye/); expect(guia).toMatch(/siguen íntegros/); expect(guia).toMatch(/NO APROBADO/); expect(guia).toMatch(/90,8 %/);
    expect(guion.length).toBe(836);   // UAT-01 añadió 11 criterios, UAT-02 otros 17 y NOVALVION 2027 otros 11 y B06 otros 23 (I35–I38) (nunca se elimina ni se reduce ninguno)
  });
  it("las cifras de control de la guía existen en el guion", () => {
    const g = leer("GUION-PRUEBAS-MANUALES.csv");
    for (const c of ["Q1,680.00", "2,464.00", "196.67", "373.33", "112.00", "Q240.00", "Q250.00", "3250.00", "Q850", "Q820.00", "1,700.00"]) { expect(guia, c).toContain(c); expect(g, c).toContain(c); }
  });
});

describe("restauración y verificación del manifiesto (HOSTINGER-03B)", () => {
  const t = leer("RESTAURACION-Y-VERIFICACION.md");
  it("documenta que una restauración nunca aprueba un esquema alterado ni vuelve a sellar", () => {
    expect(t).toMatch(/nunca aprueba/); expect(t).toMatch(/RESTAURACIÓN NO APROBADA/); expect(t).toMatch(/No ejecutar `sellar`/); expect(t).toMatch(/nunca se restaura sobre la base de control vigente/i);
    expect(t).toMatch(/no se ejecutó en ningún servidor real/i);
  });
  it("cubre verificación rutinaria, mismo servidor, servidor nuevo, diferencias, credenciales y límite conocido", () => {
    for (const s of ["## 2. Verificación rutinaria", "## 3. Restaurar datos en el MISMO servidor", "## 4. Servidor nuevo", "## 5. Si el esquema restaurado difiere", "## 6. Credenciales", "## 7. Límite conocido"]) expect(t).toContain(s);
  });
  it("el instalador implementa los comandos documentados y no modifica hom_control al verificar", () => {
    const i = readFileSync(path.join(RAIZ, "scripts/hostinger/homologacion-servidor.mjs"), "utf8");
    expect(i).toContain("'verificar-restauracion'"); expect(i).toContain("RESTAURACIÓN NO APROBADA");
    const cuerpo = i.slice(i.indexOf("export async function verificarRestauracion"), i.indexOf("async function main()"));
    expect(cuerpo).not.toMatch(/INSERT INTO hom_control|UPDATE hom_control|DELETE FROM hom_control|sellar\(/);
  });
});
