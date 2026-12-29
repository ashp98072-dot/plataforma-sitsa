import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const leer = (r: string) => readFileSync(r, "utf8");
const sinComentarios = (t: string) => t.replace(/<#[\s\S]*?#>/g, "").replace(/^\s*#.*$/gm, "");
const PRE_RAW = leer("scripts/hostinger/windows/preflight-candidato.ps1"), LAB_RAW = leer("scripts/hostinger/windows/laboratorio.ps1");
const INS_RAW = leer("scripts/hostinger/windows/instalar-candidato.ps1");
const LIB_RAW = leer("scripts/hostinger/windows/lib-laboratorio.ps1"), FUN_RAW = leer("scripts/hostinger/windows/pruebas-funcionales.ps1");
const PRE = sinComentarios(PRE_RAW), LAB = sinComentarios(LAB_RAW), LIB = sinComentarios(LIB_RAW);
const DOC = leer("docs/MIL-ACEL/uat-03/PROCEDIMIENTO-NUEVO-CANDIDATO.md");

describe("MIL-ACEL post-UAT-03 · procedimiento de candidato en Windows PowerShell 5.1", () => {
  it("los scripts son ASCII (PowerShell 5.1 sin BOM lee ANSI) y no usan sintaxis de PowerShell 7", () => {
    for (const s of [PRE_RAW, LAB_RAW, LIB_RAW, FUN_RAW, INS_RAW]) {
      expect(/[^\x00-\x7F]/.test(s)).toBe(false);
      expect(/\?\?|\?\.|\s\?\s.*\s:\s|&&|\|\|(?!\s*\{)/.test(s.replace(/#.*$/gm, "").replace(/"[^"]*"/g, '""'))).toBe(false);
      expect(s).not.toMatch(/ForEach-Object\s+-Parallel|Get-Content\s+-AsByteStream/);
    }
  });
  it("el preflight es de solo lectura: exige 11.8.9, Node 22+, puerto libre y rutas nuevas, y no se conecta a bases", () => {
    expect(PRE).toMatch(/11\\\.8\\\.9/); expect(PRE).toMatch(/-ge 22/); expect(PRE).toMatch(/TcpListener/); expect(PRE).toMatch(/Test-Path/);
    expect(PRE).not.toMatch(/\b(DROP|TRUNCATE|DELETE|Remove-Item|rmdir|mysql\b|mariadb\.exe|Stop-Process)\b/i);
  });
  it("laboratorio.ps1 protege instancias y datos existentes", () => {
    expect(LAB).not.toMatch(/\b(DROP|TRUNCATE|Remove-Item|rmdir)\b/i);
    expect(LAB).not.toMatch(/Stop-Process|taskkill/i);                      // solo apagado ordenado
    expect(LAB).toMatch(/hom-laboratorio-nuevo\.marca/);                    // no reutiliza datadir ajeno
    expect(LAB).toMatch(/--bind-address=127\.0\.0\.1/);                     // solo loopback
    expect(LAB).toMatch(/preflight-candidato\.ps1/); expect(LAB).toMatch(/-Modo Instalacion/);   // la carpeta YA existe al iniciar: sin contradicción con el preflight previo
    expect(LAB).toMatch(/Puerto-Pertenece-A/);                              // el socket en escucha pertenece al PID
    // identidad: igualdad EXACTA de ejecutable, datadir y puerto; nunca coincidencias parciales
    expect(LIB).toMatch(/-ne \$exeEsperado/); expect(LIB).toMatch(/-ne \$dirEsperado/); expect(LIB).toMatch(/-ne \[string\]\$puerto/);
    expect(LIB).not.toMatch(/\.Contains\(|-like\b|\.StartsWith\(|\.IndexOf\(/);
    expect(PRE).toMatch(/-Modo|\$Modo/);
  });
  it("el procedimiento usa el instalador OFICIAL y no el arnés de CI", () => {
    const anexo = DOC.slice(DOC.indexOf("## Anexo — Windows"));
    expect(anexo).toMatch(/homologacion-servidor\.mjs/);
    const comandos = anexo.match(/```powershell[\s\S]*?```/g)!.join("\n");
    expect(comandos).not.toMatch(/instalador-consolidado\.mjs/);
    expect(comandos).toMatch(/preflight-candidato\.ps1/); expect(comandos).toMatch(/laboratorio\.ps1/);
    expect(comandos).not.toMatch(/\bDROP\b|\bTRUNCATE\b|Remove-Item/i);
  });
  it("instalar-candidato.ps1 usa el instalador oficial, el preflight previo y nunca comandos destructivos", () => {
    const I = sinComentarios(INS_RAW);
    expect(I).toMatch(/preflight-candidato\.ps1/); expect(I).toMatch(/-Modo Previo/); expect(I).toMatch(/laboratorio\.ps1/); expect(I).toMatch(/homologacion-servidor\.mjs/);
    expect(I).not.toMatch(/instalador-consolidado\.mjs/); expect(I).not.toMatch(/\b(DROP|TRUNCATE|Remove-Item|rmdir|reset|rebase|merge|checkout|pull|git push)\b/i);
    expect(I).toMatch(/git worktree add/);
  });
});

describe("instalador: ejecución directa en Windows", () => {
  it("detecta el modo CLI con fileURLToPath (URL.pathname falla en Windows: /D:/...)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("scripts/hostinger/homologacion-servidor.mjs", "utf8");
    expect(src).toMatch(/fileURLToPath\(import\.meta\.url\)/);
    expect(src).not.toMatch(/new URL\(import\.meta\.url\)\.pathname/);
  });
});

describe("laboratorio.ps1: base predeterminada test", () => {
  it("la retira solo vacía y sin borrado recursivo", () => {
    const L = readFileSync("scripts/hostinger/windows/laboratorio.ps1", "utf8");
    expect(L).toMatch(/\[System\.IO\.Directory\]::Delete\(\$testDir, \$false\)/);
    expect(L).not.toMatch(/Directory\]::Delete\([^)]*\$true/);
  });
});

describe("huella de esquema: finales de línea", () => {
  it("CRLF y LF dan la misma firma (checkout de Windows vs respaldo restaurado)", async () => {
    // @ts-expect-error módulo .mjs sin tipos
    const { inventarioEsquema } = await import("../../../scripts/hostinger/huella-esquema.mjs");
    const mk = (cuerpo: string) => async (sql: string) => (sql.includes("information_schema.TRIGGERS") ? [{ t: "trg", o: "tab", ev: "INSERT", ti: "BEFORE", ori: "ROW", st: cuerpo }] : []);
    const a = await inventarioEsquema(mk("BEGIN\r\n SET @a=1;\r\nEND"), "x"), b = await inventarioEsquema(mk("BEGIN\n SET @a=1;\nEND"), "x"), c = await inventarioEsquema(mk("BEGIN\n SET @a=2;\nEND"), "x");
    expect(a).toEqual(b); expect(a).not.toEqual(c);
  });
});
