// @vitest-environment node
// H29 — AUDITORÍA ESTÁTICA (AST) de adquisición y liberación de conexiones: cada `getConnection()` de `src/` debe liberar (release/destroy) en un `finally` incondicional del `try` que lo cubre,
// o ser un sitio REVISADO A MANO (con su razón) o un HALLAZGO ABIERTO conocido. Un sitio nuevo que no cumpla hace fallar la prueba: o se corrige o se revisa y se añade con su razón.
// Con UN solo pool por proceso (db.ts) una conexión que se pierde ya no queda oculta entre muchos pools: 15 fugas bloquean la aplicación.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

type Sitio = { id: string; clase: "FINALLY" | "ADYACENTE" | "REVISAR"; motivo?: string };

function archivos(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n); const st = statSync(p);
    if (st.isDirectory()) { if (n !== "node_modules" && n !== ".next") archivos(p, out); }
    else if (/\.(ts|tsx)$/.test(n) && !/\.test\.|__tests__|\.lab\.|\.d\.ts/.test(p)) out.push(p);
  }
  return out;
}
const esLib = (n: ts.Node, v: string) => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ["release", "destroy"].includes(n.expression.name.text) && n.expression.expression.getText().replace(/[?!]/g, "") === v;
/** ¿garantiza liberar `v` en TODOS los caminos del bloque? (`if (v)` solo protege la adquisición; un `if` con otra condición debe liberar en ambas ramas) */
function incond(node: ts.Node | undefined, v: string): boolean {
  if (!node) return false;
  if (ts.isBlock(node)) return node.statements.some((x) => incond(x, v));
  if (ts.isExpressionStatement(node)) { let h = false; const r = (n: ts.Node) => { if (esLib(n, v)) h = true; if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) return; ts.forEachChild(n, r); }; r(node.expression); return h; }
  if (ts.isTryStatement(node)) return incond(node.tryBlock, v) || incond(node.finallyBlock, v);
  if (ts.isIfStatement(node)) {
    const c = node.expression.getText().replace(/\s/g, "");
    if ([v, `${v}!==undefined`, `${v}!==null`, `${v}!=null`, `${v}!=undefined`].includes(c)) return incond(node.thenStatement, v);
    return !!node.elseStatement && incond(node.thenStatement, v) && incond(node.elseStatement, v);
  }
  return false;
}
const alguna = (node: ts.Node, v: string) => { let h = false; const r = (n: ts.Node) => { if (esLib(n, v)) h = true; ts.forEachChild(n, r); }; r(node); return h; };
/** Declaraciones sin llamadas que puedan lanzar (flags, arreglos vacíos, plantillas, funciones sin ejecutar). */
const segura = (x: ts.Statement) => {
  if (!ts.isVariableStatement(x)) return false; let ok = true;
  const c = (y: ts.Node) => {
    if (ts.isCallExpression(y)) { const t = y.expression.getText(); if (!/^(Math\.\w+|hex|JSON\.stringify|String|Number|ahoraLocal|randomBytes)$/.test(t) && !/\.(slice|toString)$/.test(t)) ok = false; }
    if (ts.isAwaitExpression(y)) ok = false; if (ts.isArrowFunction(y) || ts.isFunctionExpression(y)) return; ts.forEachChild(y, c);
  };
  c(x); return ok;
};

function analizar(): Sitio[] {
  const out: Sitio[] = [];
  for (const f of archivos("src")) {
    const txt = readFileSync(f, "utf8"); if (!txt.includes("getConnection(")) continue;
    const sf = ts.createSourceFile(f, txt, ts.ScriptTarget.Latest, true); const rel = f.split(path.sep).join("/"); const vistos = new Map<string, number>();
    const visitar = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "getConnection") {
        let st: ts.Node = n; while (st.parent && !(st.parent && ts.isBlock(st.parent))) st = st.parent;
        const base = `${rel} :: ${st.getText().replace(/\s+/g, " ").slice(0, 80)}`; const k = (vistos.get(base) ?? 0) + 1; vistos.set(base, k); const id = `${base} #${k}`; /* #k: la k-ésima sentencia idéntica del archivo: un duplicado nuevo no hereda la revisión */ const add = (clase: Sitio["clase"], motivo?: string): void => { out.push({ id, clase, motivo }); };
        let v: string | null = null; let p: ts.Node = n.parent; while (p && (ts.isAwaitExpression(p) || ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p))) p = p.parent;
        if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) v = p.name.text; else if (p && ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(p.left)) v = p.left.text;
        if (!v) return add("REVISAR", "resultado no asignado a una variable");
        for (let t: ts.Node | undefined = n.parent; t; t = t.parent) {
          if (ts.isTryStatement(t) && t.finallyBlock && alguna(t.finallyBlock, v) && n.getStart() >= t.tryBlock.getStart() && n.getStart() <= t.tryBlock.getEnd()) return incond(t.finallyBlock, v) ? add("FINALLY") : add("REVISAR", "liberación condicional en el finally");
        }
        if (st.parent && ts.isBlock(st.parent)) {
          const arr = st.parent.statements; const i = arr.indexOf(st as ts.Statement);
          for (let j = i + 1; j < arr.length; j++) {
            const x = arr[j];
            if (ts.isTryStatement(x) && x.finallyBlock && alguna(x.finallyBlock, v)) {
              if (!incond(x.finallyBlock, v)) return add("REVISAR", "liberación condicional en el finally");
              return arr.slice(i + 1, j).every(segura) ? add("ADYACENTE") : add("REVISAR", `${j - i - 1} sentencia(s) entre la adquisición y el try/finally que libera`);
            }
          }
        }
        return add("REVISAR", `sin try/finally que libere «${v}»`);
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }
  return out;
}

/** Sitios REVISADOS A MANO: seguros, con la razón. La clave es archivo + inicio de la sentencia (no el número de línea). */
const REVISADOS: Record<string, string> = {
  "src/lib/contabilidad/cxp/facturas.ts :: const conn = await getPool().getConnection(); #1": "liberada solo cambia tras release anticipado; el finally libera en todos los dem?s caminos",
  "src/lib/contabilidad/cxp/pagos.ts :: const conn = await getPool().getConnection(); #1": "liberar es idempotente y el finally lo invoca siempre; las lecturas posteriores ocurren tras release",

  "src/lib/admin/limpiar-modulo.ts :: const conn = conexion ?? await getPool().getConnection(); #1": "conexión opcional prestada: el finally hace `if (!conexion) conn.release()` (solo libera la que adquirió)",
  "src/lib/db-plazo.ts :: const pendiente = pool.getConnection(); #1": "`conLimite` devuelve al pool la conexión que llega tarde; la obtenida se cierra en `cerrar()` (release o destroy) desde el finally de `conPlazo`; si falla la preparación se destruye",
  "src/lib/sandbox-db.ts :: conn = await raw.getConnection(); #1": "la conexión se entrega envuelta en un proxy cuyo release/destroy delega en ella; si la verificación de identidad falla se destruye antes de lanzar",
  "src/lib/tms/lector-vista-previa.ts :: const pendiente = pool.getConnection(); #1": "`liberar()` hace release o destroy (idempotente) y el único llamador de producción la invoca en su finally; la tardía se devuelve al pool; fallo de preparación → destroy",
  "src/app/api/empresas/[slug]/flota/vehiculos/route.ts :: const conn = await getPool().getConnection(); #1": "el finally hace `if (!descartarConexion) conn.release()`; el indicador solo se activa junto a `conn.destroy()`",
  "src/lib/facturacion/facturas.ts :: const conn = await getPool().getConnection(); #1": "finally `if (!descartada) conn.release()`; `descartada = true` solo junto a `conn.destroy()`",
  "src/lib/multas/backend.ts :: const conn = await getPool().getConnection(); #1": "finally `if (!descartada) conn.release()`; `descartada = true` solo junto a `conn.destroy()`",
  "src/lib/tms/vincular-viaje-plan.ts :: const conn: PoolConnection = await getPool().getConnection(); #1": "finally `if (!descartada) conn.release()`; `descartada = true` solo junto a `conn.destroy()`",
  "src/lib/rrhh/vacaciones-sync-estado.ts :: const conn = await getPool().getConnection(); #1": "finally: libera el lock y hace destroy o release (`destruida` solo tras destroy)",
  "src/app/api/empresas/[slug]/tms/planes/route.ts :: const lockConn = recursosNuevoPlan.length ? await getPool().getConnection() : nu #1": "la segunda adquisición libera lockConn en su catch; después el finally libera ambas conexiones",
  "src/app/api/empresas/[slug]/tms/planes/route.ts :: const conn = await getPool().getConnection().catch((error: unknown) => { // La c #1": "si la adquisición falla se libera lockConn; si tiene éxito, el finally libera conn",
  "src/app/api/empresas/[slug]/tms/planes/route.ts :: const conn = await getPool().getConnection(); #2": "PATCH: finally invoca liberarCandado incondicionalmente; devuelve la conexión o la destruye según el resultado",
  "src/lib/db-candado.ts :: conn = await pool.getConnection(); #1": "GET_LOCK fallido destruye; sin candado devuelve; con candado transfiere al llamador que libera en finally",
  "src/lib/tms/edicion-rapida-guardar.ts :: const conn = await getPool().getConnection(); #1": "finally incondicional llama liberarCandado con estado acreditado o incierto",
  "src/lib/tms/programacion-import.ts :: const lockConn = await getPool().getConnection(); #1": "finally incondicional llama liberarCandado con estado acreditado o incierto",
  "src/lib/tms/programacion-lote.ts :: const lockConn = await getPool().getConnection(); #1": "finally incondicional llama liberarCandado con estado acreditado o incierto",
  "src/lib/facturacion/cobros.ts :: const c = fiscal ?? await getPool().getConnection(); #1": "revisado a mano (MIL-CONSOL-04, corte CxC c36076df): usa la conexión fiscal ambiente si existe; si no, la propia, y el finally hace `if (!fiscal) c.release()` (nunca libera la ajena)",
  "src/lib/facturacion/cuentas-por-cobrar.ts :: const fiscal = conexionFiscalActual(), c = fiscal ?? await getPool().getConnecti #1": "revisado a mano (MIL-CONSOL-04, corte CxC c36076df): misma convención; el finally hace `if (!fiscal) c.release()`",
};
/** HALLAZGOS ABIERTOS (fugas reales, NO corregidas: otros módulos; requieren autorización según CLAUDE.md §2). Ver API-16-H29-AUDITORIA-CONEXIONES.md. */
const ABIERTOS: Record<string, string> = {
};

describe("H29 auditoría de adquisición/liberación de conexiones (AST)", () => {
  const sitios = analizar();
  it("el análisis cubre todos los getConnection() de src (cientos), no una muestra", () => { expect(sitios.length).toBeGreaterThan(190); expect(sitios.filter((s) => s.clase === "FINALLY" || s.clase === "ADYACENTE").length).toBeGreaterThan(180); });
  it("cada sitio libera en un finally incondicional, o está revisado a mano (con razón), o es un hallazgo abierto conocido; ninguno nuevo sin revisar", () => {
    const sinRevisar = sitios.filter((s) => s.clase === "REVISAR" && !(s.id in REVISADOS) && !(s.id in ABIERTOS)).map((s) => `${s.id} → ${s.motivo}`);
    expect(sinRevisar, "sitios nuevos sin liberación demostrable: corríjalos o revíselos y añádalos con su razón").toEqual([]);
  });
  it("las listas de revisados y de hallazgos abiertos no tienen entradas obsoletas (si se corrige un hallazgo, se retira de ABIERTOS)", () => {
    const ids = new Set(sitios.filter((s) => s.clase === "REVISAR").map((s) => s.id));
    expect(Object.keys(REVISADOS).filter((k) => !ids.has(k))).toEqual([]); expect(Object.keys(ABIERTOS).filter((k) => !ids.has(k))).toEqual([]);
  });
  it("no conserva los hallazgos F1 y F2 como abiertos tras corregirlos", () => { expect(Object.keys(ABIERTOS)).toHaveLength(0); });
});
