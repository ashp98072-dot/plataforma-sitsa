// REP-SEM-04 (F2) — pruebas de MUTACIÓN del código de aplicación. Cada sabotaje deliberado de un archivo de src/lib/reportes-semanales DEBE
// hacer fallar las pruebas; si una mutación «sobrevive», las pruebas no protegen esa regla. El archivo se restaura SIEMPRE (try/finally).
// Pensado para CI (checkout desechable) y para laboratorio local. Requiere el mismo entorno que las pruebas DB (REP_ARNES_DESTRUCTIVO, REP_DB_*).
//   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock node scripts/ci/rep-sem/mutaciones-f2.mjs [--salida=artifacts/rep-sem] [--solo=F01,F02]
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { RAIZ } from "./lib/entorno.mjs";

const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const salida = arg.salida || "artifacts/rep-sem";
const solo = arg.solo ? arg.solo.split(",") : null;
const L = "src/lib/reportes-semanales";
const DB = `${L}/viajes-consulta.db.test.ts`;

// archivo, texto exacto a reemplazar, reemplazo, pruebas a ejecutar
const MUTACIONES = [
  { id: "F01", desc: "incluir viajes cancelados", archivo: `${L}/viajes-consulta.ts`, de: `"p.estado <> 'Cancelado'"]`, a: `"1 = 1"]`, pruebas: [DB] },
  { id: "F02", desc: "cliente sin validar contra la empresa", archivo: `${L}/viajes-consulta.ts`, de: "WHERE id = ? AND empresa_id = ? LIMIT 1", a: "WHERE id = ? AND ? > 0 LIMIT 1", pruebas: [DB] },
  { id: "F03", desc: "unidad de otra empresa visible", archivo: `${L}/viajes-consulta.ts`, de: "AND u.empresa_id = p.empresa_id", a: "", pruebas: [DB] },
  { id: "F04", desc: "km ausentes mostrados como 0", archivo: `${L}/viajes-consulta.ts`, de: "numOrNull(k?.km_salida), numOrNull(k?.km_llegada), Boolean(k))", a: "numOrNull(k?.km_salida) ?? 0, numOrNull(k?.km_llegada) ?? 0, true)", pruebas: [DB] },
  { id: "F05", desc: "consultarViajes sin sesión de solo lectura", archivo: `${L}/viajes-consulta.ts`, de: "aplicarLimitesSesion(conn, LIMITE_SENTENCIA_MS, { soloLectura: true })", a: "aplicarLimitesSesion(conn, LIMITE_SENTENCIA_MS, { soloLectura: false })", pruebas: [DB] },
  { id: "F06", desc: "viajes sin filtro de empresa", archivo: `${L}/viajes-consulta.ts`, de: `"p.empresa_id = ?", "p.cliente_id = ?"`, a: `"? > 0", "p.cliente_id = ?"`, pruebas: [DB] },
  { id: "F07", desc: "tarifa expuesta en la salida", archivo: `${L}/viajes-consulta.ts`, de: "        seleccionable,\n        facturable: seleccionable && cerrado,", a: "        seleccionable, tarifa: 1,\n        facturable: seleccionable && cerrado,", pruebas: [DB] },
  { id: "F08", desc: "sesión no restablecida al devolver la conexión", archivo: `${L}/viajes-consulta.ts`, de: "sesionLimpia = await restablecerLimitesSesion(conn, aplicadas); }", a: "sesionLimpia = true; }", pruebas: [DB] },
  { id: "F09", desc: "búsqueda de clientes sin solo lectura", archivo: `${L}/viajes-consulta.ts`, de: "aplicarLimitesSesion(conn, 5_000, { soloLectura: true })", a: "aplicarLimitesSesion(conn, 5_000, { soloLectura: false })", pruebas: [DB] },
  { id: "F10", desc: "excepción automática para Admin", archivo: `${L}/autorizacion.ts`, de: "if (!d.permitido) {", a: `if (!d.permitido && tenant.session.rol !== "Admin") {`, pruebas: [`${L}/autorizacion.test.ts`] },
  { id: "F11", desc: "el puerto de producción autoriza", archivo: `${L}/autorizacion.ts`, de: `async autorizar() { return { permitido: false, motivo: "NO_INTEGRADO" }; },`, a: `async autorizar() { return { permitido: true }; },`, pruebas: [`${L}/autorizacion.test.ts`] },
  { id: "F12", desc: "falla abierto si el puerto lanza", archivo: `${L}/autorizacion.ts`, de: `    return { permitido: false, motivo: "NO_INTEGRADO" };\n  }\n}`, a: `    return { permitido: true };\n  }\n}`, pruebas: [`${L}/autorizacion.test.ts`] },
  { id: "F13", desc: "laboratorio activo con solo REP_SEM_LABORATORIO", archivo: `${L}/autorizacion.ts`, de: `if (process.env.REP_SEM_LABORATORIO !== "SI") return false;`, a: `if (process.env.REP_SEM_LABORATORIO !== "SI") return false;\n  return true;`, pruebas: [`${L}/autorizacion.test.ts`] },
  { id: "F14", desc: "rango máximo sin límite", archivo: `${L}/validacion.ts`, de: "export const MAX_DIAS_RANGO = 92;", a: "export const MAX_DIAS_RANGO = 99999;", pruebas: [`${L}/validacion.test.ts`] },
  { id: "F15", desc: "tamaño de página sin tope", archivo: `${L}/validacion.ts`, de: "export const PAGE_SIZE_MAXIMO = 100;", a: "export const PAGE_SIZE_MAXIMO = 100000;", pruebas: [`${L}/validacion.test.ts`] },
  { id: "F16", desc: "empresa tomada de la URL", archivo: `${L}/http.ts`, de: "await deps.consultar(deps.pool(), guard.empresa.id, v.filtros)", a: "await deps.consultar(deps.pool(), Number(url.searchParams.get(\"empresaId\") ?? guard.empresa.id), v.filtros)", pruebas: [`${L}/http.test.ts`] },
  { id: "F17", desc: "consultar sin pasar por el guard", archivo: `${L}/http.ts`, de: `  const guard = await deps.guard(slug, "ver_viajes");\n  if (guard.error) return guard.error;\n  const v = validarFiltrosViajes`, a: `  const guard = await deps.guard(slug, "ver_viajes");\n  const v = validarFiltrosViajes`, pruebas: [`${L}/http.test.ts`] },
  { id: "F18", desc: "mensaje SQL filtrado al cliente", archivo: `${L}/http.ts`, de: `return json({ error: "No se pudo consultar los viajes." }, 500);`, a: `return json({ error: e instanceof Error ? e.message : "x" }, 500);`, pruebas: [`${L}/http.test.ts`] },
];

const correr = (pruebas) => spawnSync("npx", ["vitest", "run", ...pruebas, "--no-file-parallelism", "--reporter=dot"], { cwd: RAIZ, encoding: "utf8", timeout: 600_000, env: process.env });

mkdirSync(salida, { recursive: true });
const informe = [];
const base = correr([`${L}`]);
informe.push({ id: "BASE", desc: "sin mutación (todo debe pasar)", ok: base.status === 0, detalle: base.status === 0 ? "pasa" : (base.stdout + base.stderr).slice(-400) });
if (base.status !== 0) { console.log(`FALLA BASE ${informe[0].detalle}`); }
else {
  for (const m of MUTACIONES) {
    if (solo && !solo.includes(m.id)) continue;
    const ruta = resolve(RAIZ, m.archivo);
    const original = readFileSync(ruta, "utf8");
    const respaldo = `${salida}/respaldo-${m.id}.bak`;
    try {
      if (!original.includes(m.de)) { informe.push({ id: m.id, desc: m.desc, ok: false, detalle: "mutación no aplicable: patrón no encontrado" }); continue; }
      copyFileSync(ruta, respaldo);
      writeFileSync(ruta, original.replace(m.de, m.a));
      const r = correr(m.pruebas);
      informe.push({ id: m.id, desc: m.desc, ok: r.status !== 0, detalle: r.status !== 0 ? "detectada" : "SOBREVIVIÓ: las pruebas siguen pasando" });
    } finally { writeFileSync(ruta, original); }
  }
}
for (const r of informe) console.log(`${r.ok ? "OK   " : "FALLA"} ${r.id} ${r.desc} — ${r.detalle}`);
writeFileSync(`${salida}/mutaciones-f2.json`, JSON.stringify(informe, null, 2));
const malas = informe.filter((r) => !r.ok);
console.log(`\nMutaciones F2: ${informe.length - malas.length} correctas, ${malas.length} fallas`);
process.exitCode = malas.length ? 1 : 0;
