// MIL-CONSOL-16/17 P0-A — Instalación INTEGRADA opcional sobre el laboratorio REP-SEM: aplica las migraciones oficiales y de laboratorio de Contabilidad/Facturación/CxC/Tesorería
// que el laboratorio base no trae (ci/integracion/esquema-consolidado.json) y VERIFICA que cada objeto SQL declarado por cada archivo existe de verdad (tablas, columnas, índices,
// restricciones y disparadores). Un error SQL distinto de «dependencia aún no creada» (que se reintenta) NO se tolera: la instalación se invalida. Un contador de fallas en cero no basta.
// Conserva las guardas: exige la identidad `rep_sem_arnes_<12 hex>`, el marcador `rep_arnes_identidad` con el token del laboratorio y no crea ni toca usuarios de BD.
import { readFileSync, existsSync } from "node:fs";
import { conectar } from "./entorno.mjs";

const DEPENDENCIA = new Set([1005, 1215, 1824, 1146, 1451, 1452]);
const YA_APLICADA = [   // aplicadas por crearEntorno({modo:"real"}); su existencia SÍ se verifica
  "migrate-2026-08-clientes-facturacion", "migrate-2026-08-fact-1-facturas-pagos", "migrate-2026-10-fact-2-borrador-snapshots-iva", "migrate-2026-10-fact-3-anuladas-historico",
  "migrate-2026-10-fact-4-lineas-contado-retencion", "migrate-2026-10-fel-2a-modelo", "migrate-2026-09-tms-plan-pilotos-adicionales"];
const RESERVADAS = /^(PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN|CHECK|FULLTEXT|SPATIAL|PERIOD)$/i;
const id = "`?([A-Za-z_][A-Za-z0-9_]*)`?";
const sinComentarios = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[ \t].*$/gm, " ").replace(/^\s*--$/gm, " ").replace(/^\s*#.*$/gm, " ");
const normalizar = (sql, db) => sql.replace(/^\s*DELIMITER\s+\S+\s*$/gim, "").replace(/(^|\S)[ \t]*\/\/[ \t]*$/gm, (_m, a) => `${a};`).replace(/\{\{\w*SCHEMA\w*\}\}/g, db);

/** Cuerpo entre paréntesis balanceados a partir de `desde` (posición del «(»). */
function cuerpo(sql, desde) { let d = 0; for (let i = desde; i < sql.length; i++) { if (sql[i] === "(") d++; else if (sql[i] === ")" && --d === 0) return sql.slice(desde + 1, i); } return ""; }
function partesNivel0(txt) { const r = []; let d = 0, ini = 0, q = null; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === q) q = null; continue; } if (c === "'" || c === '"') q = c; else if (c === "(") d++; else if (c === ")") d--; else if (c === "," && d === 0) { r.push(txt.slice(ini, i)); ini = i + 1; } } r.push(txt.slice(ini)); return r.map((x) => x.trim()).filter(Boolean); }

/** Objetos que el archivo declara (se comprueban contra information_schema tras instalar). Un objeto eliminado después por el mismo conjunto se resuelve contra el estado FINAL. */
export function objetosEsperados(sqlCrudo) {
  const sql = sinComentarios(sqlCrudo), o = { tablas: new Set(), columnas: new Set(), indices: new Set(), restricciones: new Set(), disparadores: new Set() };
  for (const m of sql.matchAll(new RegExp(`CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${id}\\s*\\(`, "gi"))) {
    const t = m[1]; o.tablas.add(t);
    for (const p of partesNivel0(cuerpo(sql, m.index + m[0].length - 1))) {
      const k = p.match(new RegExp(`^(?:UNIQUE\\s+)?(?:KEY|INDEX)\\s+${id}`, "i")); const c = p.match(new RegExp(`^CONSTRAINT\\s+${id}`, "i")); const col = p.match(new RegExp(`^${id}\\s+\\S`));
      if (k && !/^(KEY|INDEX)$/i.test(k[1])) o.indices.add(`${t}.${k[1]}`);
      else if (c) o.restricciones.add(`${t}.${c[1]}`);
      else if (col && !RESERVADAS.test(col[1])) o.columnas.add(`${t}.${col[1]}`);
    }
  }
  for (const m of sql.matchAll(new RegExp(`ALTER\\s+TABLE\\s+${id}\\s+([^;]+);`, "gi"))) {
    const t = m[1];
    for (const p of partesNivel0(m[2])) {
      let x;
      if ((x = p.match(new RegExp(`^ADD\\s+COLUMN\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${id}`, "i")))) o.columnas.add(`${t}.${x[1]}`);
      else if ((x = p.match(new RegExp(`^ADD\\s+(?:UNIQUE\\s+)?(?:INDEX|KEY)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${id}`, "i"))) && !/^(UNIQUE|KEY|INDEX)$/i.test(x[1])) o.indices.add(`${t}.${x[1]}`);
      else if ((x = p.match(new RegExp(`^ADD\\s+CONSTRAINT\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${id}`, "i")))) o.restricciones.add(`${t}.${x[1]}`);
    }
  }
  for (const m of sql.matchAll(new RegExp(`CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${id}\\s+ON\\s+${id}`, "gi"))) o.indices.add(`${m[2]}.${m[1]}`);
  for (const m of sql.matchAll(new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:DEFINER\\s*=\\s*\\S+\\s+)?TRIGGER\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${id}`, "gi"))) o.disparadores.add(m[1]);
  // El estado FINAL manda: lo que el mismo conjunto elimina no se exige.
  for (const m of sql.matchAll(new RegExp(`DROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${id}`, "gi"))) o.tablas.delete(m[1]);
  for (const m of sql.matchAll(new RegExp(`DROP\\s+TRIGGER\\s+(?:IF\\s+EXISTS\\s+)?${id}`, "gi"))) { /* el CREATE posterior lo repone: se conserva */ void m; }
  return o;
}

/** Objetos eliminados explícitamente por un archivo: [{tipo,nombre}] (restricciones, índices y columnas). */
export function eliminados(sqlCrudo) {
  const sql = sinComentarios(sqlCrudo), r = [];
  for (const m of sql.matchAll(new RegExp(`DROP\\s+(CONSTRAINT|CHECK|INDEX|KEY|COLUMN|FOREIGN\\s+KEY)\\s+(?:IF\\s+EXISTS\\s+)?${id}`, "gi"))) r.push({ tipo: /COLUMN/i.test(m[1]) ? "columna" : /INDEX|KEY/i.test(m[1]) && !/FOREIGN/i.test(m[1]) ? "índice" : "restricción", nombre: m[2].toLowerCase() });
  return r;
}

export async function verificarObjetos(db, archivos) {
  const c = await conectar(db);
  const faltantes = [];
  try {
    const q = async (s, p = []) => (await c.query(s, p))[0];
    const tablas = new Set((await q("SELECT table_name n FROM information_schema.tables WHERE table_schema=?", [db])).map((x) => x.n.toLowerCase()));
    const columnas = new Set((await q("SELECT CONCAT(table_name,'.',column_name) n FROM information_schema.columns WHERE table_schema=?", [db])).map((x) => x.n.toLowerCase()));
    const indices = new Set((await q("SELECT DISTINCT CONCAT(table_name,'.',index_name) n FROM information_schema.statistics WHERE table_schema=?", [db])).map((x) => x.n.toLowerCase()));
    const restr = new Set((await q("SELECT CONCAT(table_name,'.',constraint_name) n FROM information_schema.table_constraints WHERE table_schema=?", [db])).map((x) => x.n.toLowerCase()));
    const trig = new Set((await q("SELECT trigger_name n FROM information_schema.triggers WHERE trigger_schema=?", [db])).map((x) => x.n.toLowerCase()));
    const comprobar = (archivo, tipo, conj, nombres) => { for (const n of nombres) if (!conj.has(n.toLowerCase())) faltantes.push({ archivo, tipo, objeto: n }); };
    let total = 0;
    const drops = archivos.map(({ sql }) => eliminados(sql));
    const retirado = (i, tipo, objeto) => { const n = objeto.split(".")[1].toLowerCase(); return drops.slice(i).some((d) => d.some((x) => x.tipo === tipo && x.nombre === n)); };
    for (const [i, { archivo, sql }] of archivos.entries()) {
      const o = objetosEsperados(sql);
      for (const k of ["indices", "restricciones"]) for (const x of [...o[k]]) if (retirado(i, k === "indices" ? "índice" : "restricción", x)) o[k].delete(x);
      for (const x of [...o.columnas]) if (retirado(i, "columna", x)) o.columnas.delete(x); total += o.tablas.size + o.columnas.size + o.indices.size + o.restricciones.size + o.disparadores.size;
      comprobar(archivo, "tabla", tablas, o.tablas); comprobar(archivo, "columna", columnas, o.columnas); comprobar(archivo, "índice", indices, o.indices);
      comprobar(archivo, "restricción", restr, o.restricciones); comprobar(archivo, "disparador", trig, o.disparadores);
    }
    return { faltantes, objetosVerificados: total };
  } finally { await c.end(); }
}

export async function instalarIntegrado({ db, token, tokenIntegrado }) {
  if (!/^rep_sem_arnes_[a-f0-9]{12}$/.test(db)) throw new Error("La instalación integrada solo opera sobre rep_sem_arnes_<12 hex>");
  if (!/^[a-f0-9]{32}$/.test(tokenIntegrado ?? "")) throw new Error("Falta el token exclusivo de la ejecución integrada (32 hex)");
  const root = await conectar(undefined);
  try {
    const [m] = await root.query(`SELECT token FROM \`${db}\`.rep_arnes_identidad`).catch(() => [[]]);
    if (m.length !== 1 || m[0].token !== token) throw new Error("Marcador de identidad del laboratorio ausente o con otro token: no se instala nada");
  } finally { await root.end(); }
  const manifiesto = JSON.parse(readFileSync("ci/integracion/esquema-consolidado.json", "utf8"));
  const aplicar = async (sql) => {
    const c = await conectar(db, { multipleStatements: true });
    try { await c.query("SET SESSION foreign_key_checks=1"); await c.query(normalizar(sql, db)); return { ok: true }; }
    catch (e) { return { ok: false, errno: e.errno, error: `${e.code ?? ""} ${String(e.message).slice(0, 300)}` }; }
    finally { await c.end(); }
  };
  const informe = { oficial: [], laboratorio: [], fallas: 0, verificacion: null };
  const leidos = [];
  const oficiales = manifiesto.oficial.filter((x) => typeof x === "string" && existsSync(x)).map((f) => ({ f, sql: readFileSync(f, "utf8") }));
  for (const u of oficiales) leidos.push({ archivo: u.f, sql: u.sql });
  let pendientes = oficiales.filter((u) => !YA_APLICADA.some((y) => u.f.includes(y)));
  for (let pase = 1; pendientes.length; pase++) {
    const sig = []; let progreso = false;
    for (const u of pendientes) {
      const r = await aplicar(u.sql);
      if (r.ok) { progreso = true; informe.oficial.push({ archivo: u.f, estado: "OK" }); }
      else if (DEPENDENCIA.has(r.errno)) sig.push({ ...u, error: r.error });
      else { informe.fallas++; informe.oficial.push({ archivo: u.f, estado: "FALLA", error: r.error }); progreso = true; }
    }
    pendientes = sig;
    if (!progreso) { for (const u of pendientes) { informe.fallas++; informe.oficial.push({ archivo: u.f, estado: "PENDIENTE", error: u.error }); } break; }
  }
  for (const f of manifiesto.laboratorio.map((x) => (typeof x === "string" ? x : x.archivo))) {
    if (!existsSync(f)) { informe.fallas++; informe.laboratorio.push({ archivo: f, estado: "AUSENTE" }); continue; }
    const sql = readFileSync(f, "utf8"); leidos.push({ archivo: f, sql });
    const r = await aplicar(sql);
    if (!r.ok) informe.fallas++;
    informe.laboratorio.push({ archivo: f, estado: r.ok ? "OK" : "FALLA", error: r.ok ? undefined : r.error });
  }
  // schema.sql: sus tablas también deben existir
  leidos.unshift({ archivo: "sql/schema.sql", sql: readFileSync("sql/schema.sql", "utf8") });
  informe.verificacion = await verificarObjetos(db, leidos);
  if (informe.verificacion.faltantes.length) informe.fallas += informe.verificacion.faltantes.length;
  // Token EXCLUSIVO de la ejecución integrada (lo exige el perfil rep-sem-integrado-ci)
  const c = await conectar(db);
  try {
    await c.query("CREATE TABLE IF NOT EXISTS cont_lab_desechable (id INT NOT NULL PRIMARY KEY, token VARCHAR(80) NOT NULL) ENGINE=InnoDB");
    await c.query("INSERT INTO cont_lab_desechable(id,token) VALUES (2,?) ON DUPLICATE KEY UPDATE token=VALUES(token)", [`rep-sem-integrado:${tokenIntegrado}`]);
  } finally { await c.end(); }
  return informe;
}
