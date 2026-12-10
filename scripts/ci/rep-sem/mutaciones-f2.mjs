// REP-SEM-04/05 (F2 + F3) — pruebas de MUTACIÓN del código de aplicación. Cada sabotaje deliberado de un archivo de src/lib/reportes-semanales DEBE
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
const H = `${L}/viajes-consulta-f2h.db.test.ts`;
const B = `${L}/borradores.db.test.ts`;
const HB = `${L}/http-borradores.test.ts`;
const PA = `${L}/borradores-parcial.db.test.ts`;
const VC = `${L}/viajes-consulta.ts`;
const BO = `${L}/borradores.ts`;

// archivo, texto exacto a reemplazar, reemplazo, pruebas a ejecutar
const MUTACIONES = [
  { id: "F01", desc: "incluir viajes cancelados", archivo: `${L}/viajes-consulta.ts`, de: `"p.estado <> 'Cancelado'"]`, a: `"1 = 1"]`, pruebas: [DB] },
  { id: "F02", desc: "cliente sin validar contra la empresa", archivo: `${L}/viajes-consulta.ts`, de: "WHERE id = ? AND empresa_id = ? LIMIT 1", a: "WHERE id = ? AND ? > 0 LIMIT 1", pruebas: [DB] },
  { id: "F03", desc: "unidad de otra empresa visible", archivo: `${L}/viajes-consulta.ts`, de: "AND u.empresa_id = p.empresa_id", a: "", pruebas: [DB] },
  { id: "F04", desc: "km ausentes mostrados como 0", archivo: `${L}/viajes-consulta.ts`, de: "numOrNull(k?.fila.km_salida), numOrNull(k?.fila.km_llegada), Boolean(k), k?.registros ?? 0)", a: "numOrNull(k?.fila.km_salida) ?? 0, numOrNull(k?.fila.km_llegada) ?? 0, true, 1)", pruebas: [DB] },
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
  // --- REP-SEM-05: correcciones F2 (H01, H03, H04, km múltiple) ---
  { id: "F19", desc: "H01: sin modelo rep_* el estado pasa a SIN_REPORTE", archivo: VC, de: `!esq.reportes ? "DESCONOCIDO" :`, a: `!esq.reportes ? "SIN_REPORTE" :`, pruebas: [H] },
  { id: "F20", desc: "H03: conteo y página sin instantánea común", archivo: VC, de: `await conn.query("START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT");`, a: `await conn.query("SELECT 1");`, pruebas: [H] },
  { id: "F21", desc: "H04: «sin facturar» incluye vínculos de otra empresa", archivo: VC, de: `"f.id IS NULL AND fx.id IS NULL"`, a: `"f.id IS NULL"`, pruebas: [H] },
  { id: "F22", desc: "H04: el vínculo ajeno se interpreta como «sin factura»", archivo: VC, de: `if (vinculoAjeno) return "Vínculo inconsistente";`, a: ``, pruebas: [H] },
  { id: "F23", desc: "km múltiple: se toma uno de los registros", archivo: VC, de: `if (registros > 1) return`, a: `if (registros > 99) return`, pruebas: [H] },
  // --- REP-SEM-05: borradores (F3) ---
  { id: "G01", desc: "crear sin comprobar la entidad autorizada", archivo: BO, de: `if (!autorizaEntidad(a, e.entidadId)) return fallo("NO_AUTORIZADO_ENTIDAD"`, a: `if (false) return fallo("NO_AUTORIZADO_ENTIDAD"`, pruebas: [B] },
  { id: "G02", desc: "idempotencia: misma clave con otro contenido se acepta", archivo: BO, de: `if (String(fila.huella_creacion) !== h) return`, a: `if (false) return`, pruebas: [B] },
  { id: "G03", desc: "crear aunque haya viajes no elegibles (no es todo o nada)", archivo: BO, de: "    if (rechazos.length > 0) {\n      // Un reenvío", a: "    if (false) {\n      // Un reenvío", pruebas: [B] },
  { id: "G04", desc: "sin control de versión optimista", archivo: BO, de: `: cab.version !== esperada ?`, a: `: false ?`, pruebas: [B] },
  { id: "G05", desc: "un reporte no borrador sigue editable", archivo: BO, de: `cab.estado !== "BORRADOR" ? fallo("ESTADO_NO_EDITABLE"`, a: `false ? fallo("ESTADO_NO_EDITABLE"`, pruebas: [B] },
  { id: "G06", desc: "autorización por entidad siempre verdadera", archivo: BO, de: `entidadId !== null && a.entidadIds.includes(entidadId);`, a: `true;`, pruebas: [B] },
  { id: "G07", desc: "la lista no filtra por entidades autorizadas", archivo: BO, de: "`r.entidad_id IN (${permitidas.map(() => \"?\").join(\",\")})`", a: `"1 = 1"`, pruebas: [B] },
  { id: "G08", desc: "la lista no filtra por empresa", archivo: BO, de: `const w = ["r.empresa_id = ?", `, a: `const w = ["? > 0", `, pruebas: [B] },
  { id: "G09", desc: "numeración repetida", archivo: BO, de: `ultimo = LAST_INSERT_ID(ultimo + 1)`, a: `ultimo = LAST_INSERT_ID(1)`, pruebas: [B] },
  { id: "G10", desc: "retirar sin motivo obligatorio", archivo: BO, de: `s.trim().length >= (obligatorio ? 5 : 0)`, a: `s.trim().length >= 0`, pruebas: [B] },
  { id: "G11", desc: "retirar todas las líneas permitido", archivo: BO, de: `if (Number(restantes[0].n) === ids.length)`, a: `if (false)`, pruebas: [B] },
  { id: "G12", desc: "el retiro no queda en el historial con su acción", archivo: BO, de: `accion: "RETIRAR"`, a: `accion: "INCORPORAR"`, pruebas: [B] },
  { id: "G13", desc: "escribe en Programación al crear (viola solo-lectura de originales)", archivo: BO, de: "    const noCerrados = ids.filter((id) => !porId.get(id)!.cerrado).length;\n    await historial(c, { empresaId: a.empresaId, reporteId, accion: \"CREAR\"", a: "    await c.query(`UPDATE tms_planes_viaje SET estado = 'Cerrado' WHERE empresa_id = ? AND id IN (${ids.map(() => \"?\").join(\",\")})`, [a.empresaId, ...ids]);\n    const noCerrados = ids.filter((id) => !porId.get(id)!.cerrado).length;\n    await historial(c, { empresaId: a.empresaId, reporteId, accion: \"CREAR\"", pruebas: [B] },
  { id: "G14", desc: "viaje cancelado aceptado en un borrador", archivo: BO, de: `if (v.estado === "Cancelado") add("CANCELADO"`, a: `if (false) add("CANCELADO"`, pruebas: [B] },
  { id: "G15", desc: "la fecha fuera del período se acepta", archivo: BO, de: `if (v.fecha < periodo.desde || v.fecha > periodo.hasta) add(`, a: `if (false) add(`, pruebas: [B] },
  { id: "G16", desc: "el vínculo inconsistente no bloquea", archivo: BO, de: `if (v.facturacion === "Vínculo inconsistente") add("VINCULO_INCONSISTENTE"`, a: `if (false) add("VINCULO_INCONSISTENTE"`, pruebas: [B] },
  { id: "G17", desc: "un viaje no cerrado se considera facturable", archivo: BO, de: `facturable: vigentes.length > 0 && bloqueos === 0 && noCerrados === 0`, a: `facturable: vigentes.length > 0 && bloqueos === 0`, pruebas: [B] },
  { id: "G20", desc: "un reenvío simultáneo con la misma clave recibe un rechazo en vez del reporte guardado", archivo: BO, de: `      if (ya) return replay(c, a, ya, h);\n      return fallo("VIAJES_NO_ELEGIBLES"`, a: `      return fallo("VIAJES_NO_ELEGIBLES"`, pruebas: [B] },
  { id: "G18", desc: "un 1020 de MariaDB 11.8 no se reintenta", archivo: BO, de: `return n === 1213 || n === 1020; };`, a: `return n === 1213; };`, pruebas: [B] },
  { id: "G19", desc: "la escritura no corre en READ COMMITTED", archivo: BO, de: `await conn.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");`, a: ``, pruebas: [B] },
  { id: "H01", desc: "HTTP: se acepta cualquier origen", archivo: `${L}/http-borradores.ts`, de: `if (req.headers.get("sec-fetch-site") === "cross-site") return false;`, a: ``, pruebas: [HB] },
  { id: "H02", desc: "HTTP: el usuario se toma del cuerpo", archivo: `${L}/http-borradores.ts`, de: `actor: { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds }, cuerpo }`, a: `actor: { usuarioId: Number(cuerpo.usuarioId ?? g.session.id), empresaId: g.empresa.id, entidadIds: g.entidadIds }, cuerpo }`, pruebas: [HB] },
  { id: "H03", desc: "HTTP: la empresa se toma del cuerpo", archivo: `${L}/http-borradores.ts`, de: `actor: { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds }, cuerpo }`, a: `actor: { usuarioId: g.session.id, empresaId: Number(cuerpo.empresaId ?? g.empresa.id), entidadIds: g.entidadIds }, cuerpo }`, pruebas: [HB] },
  // --- REP-SEM-05 (auditoría independiente): esquema completo, permisos de lectura/gestión, entidad exacta, viaje ya en el mismo reporte ---
  { id: "I01", desc: "esquema F3: cualquier faltante se da por completo", archivo: `${L}/modelo-requerido.ts`, de: `return { completo: faltantes.length === 0, faltantes };`, a: `return { completo: true, faltantes };`, pruebas: [PA] },
  { id: "I02", desc: "esquema F3: plan_vigente_id común se acepta como generada", archivo: `${L}/modelo-requerido.ts`, de: `if (gen && !gen.generada) faltantes.push(`, a: `if (false) faltantes.push(`, pruebas: [PA] },
  { id: "I03", desc: "esquema F3: los índices únicos no se exigen", archivo: `${L}/modelo-requerido.ts`, de: `for (const u of UNICOS_REQUERIDOS) if (!unicos.some(`, a: `for (const u of UNICOS_REQUERIDOS) if (false && !unicos.some(`, pruebas: [PA] },
  { id: "I04", desc: "autorizarRepSem: permitido sin la entidad solicitada se concede", archivo: `${L}/autorizacion.ts`, de: `if (s.entidadId) return ids.includes(s.entidadId) ?`, a: `if (s.entidadId) return true ?`, pruebas: [`${L}/autorizacion.test.ts`] },
  { id: "I05", desc: "viaje ya vigente en el MISMO reporte no se rechaza explícitamente", archivo: BO, de: `if (reporteActualId !== null && v.reporte.reporteId === reporteActualId) add(`, a: `if (false) add(`, pruebas: [B] },
  { id: "I06", desc: "HTTP lista: siempre permite gestionar", archivo: `${L}/http-borradores.ts`, de: `permisos: { gestionar: await puedeGestionarBorradores(slug, deps.guard) } }) : responderFallo(r);`, a: `permisos: { gestionar: true } }) : responderFallo(r);`, pruebas: [HB] },
  { id: "I07", desc: "HTTP detalle: el permiso no mira la entidad del reporte", archivo: `${L}/http-borradores.ts`, de: `puedeGestionarBorradores(slug, deps.guard, r.reporte.entidadId)`, a: `puedeGestionarBorradores(slug, deps.guard)`, pruebas: [HB] },
  { id: "I08", desc: "HTTP: el permiso falla abierto ante una excepción", archivo: `${L}/http-borradores.ts`, de: `g.entidadIds.length > 0;\n  } catch { return false; }`, a: `g.entidadIds.length > 0;\n  } catch { return true; }`, pruebas: [HB] },
  { id: "I09", desc: "HTTP contexto: lo ve quien solo puede leer", archivo: `${L}/http-borradores.ts`, de: `const g = await deps.guard(slug, "gestionar_borradores");\n  if (g.error) return g.error;\n  const a = {`, a: `const g = await deps.guard(slug, "ver_reportes");\n  if (g.error) return g.error;\n  const a = {`, pruebas: [HB] },
  { id: "I10", desc: "HTTP viajes: siempre permite gestionar", archivo: `${L}/http.ts`, de: `permisos: { gestionar: await puedeGestionarBorradores(slug, deps.guard) }`, a: `permisos: { gestionar: true }`, pruebas: [`${L}/http.test.ts`] },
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
console.log(`\nMutaciones F2/F3: ${informe.length - malas.length} correctas, ${malas.length} fallas`);
process.exitCode = malas.length ? 1 : 0;
