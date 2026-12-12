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
const CA = `${L}/calculo.ts`;
const CT = `${L}/calculo.test.ts`;
const TS = `${L}/tarifas.ts`;
const TD = `${L}/tarifas.db.test.ts`;
const HTP = `${L}/http-tarifas.ts`;
const HTT = `${L}/http-tarifas.test.ts`;
const AU = `${L}/autorizacion.ts`;
const AUT = `${L}/autorizacion.test.ts`;
const MR = `${L}/modelo-requerido.ts`;
const MO = `${L}/moneda.ts`;
const MT = `${L}/modelo-tarifas.test.ts`;
const EC = `${L}/economia.ts`;
const ED = `${L}/economia.db.test.ts`;
const HAC = `${L}/http-actor.ts`;
const HE = `${L}/http-economia.ts`;
const HET = `${L}/http-economia.test.ts`;
const HBT = `${L}/http-borradores.test.ts`;
const HBO = `${L}/http-borradores.ts`;
const PV = `${L}/protocolo-viajes.ts`;
const AH = `${L}/aprobacion-huella.ts`;
const AHT = `${L}/aprobacion-huella.test.ts`;
const AP = `${L}/aprobacion.ts`;
const APD = `${L}/aprobacion.db.test.ts`;
const JM1 = `${L}/integracion-milenium.db.test.ts`;
const JM = `${L}/integracion-milenium-aprobacion.db.test.ts`;
const SQL8 = "docs/reportes-semanales/borrador-sql/REP-SEM-08-002-inmutabilidad-triggers.sql";
const SQL8A = "docs/reportes-semanales/borrador-sql/REP-SEM-08-001-aprobacion-aditivo.sql";
const XC = `${L}/exportacion-config.ts`;
const XE = `${L}/exportacion-excel.ts`;
const XS = `${L}/exportacion.ts`;
const XT = `${L}/exportacion.test.ts`;
const XD = `${L}/exportacion.db.test.ts`;
const HX = `${L}/http-exportacion.ts`;
const HXT = `${L}/http-exportacion.test.ts`;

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
  { id: "H02", desc: "HTTP: el usuario se toma del cuerpo", archivo: `${L}/http-borradores.ts`, de: `actor: { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds, fiscal: await resolverProveedorFiscal() }, cuerpo }`, a: `actor: { usuarioId: Number(cuerpo.usuarioId ?? g.session.id), empresaId: g.empresa.id, entidadIds: g.entidadIds, fiscal: await resolverProveedorFiscal() }, cuerpo }`, pruebas: [HB] },
  { id: "H03", desc: "HTTP: la empresa se toma del cuerpo", archivo: `${L}/http-borradores.ts`, de: `actor: { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds, fiscal: await resolverProveedorFiscal() }, cuerpo }`, a: `actor: { usuarioId: g.session.id, empresaId: Number(cuerpo.empresaId ?? g.empresa.id), entidadIds: g.entidadIds, fiscal: await resolverProveedorFiscal() }, cuerpo }`, pruebas: [HB] },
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

  // --- REP-SEM-06 F3 residual: la expresión de plan_vigente_id ---
  { id: "I11", desc: "el sondeo ya no compara la expresión de plan_vigente_id", archivo: MR, de: `else if (gen && normalizarExpresion(gen.expresion ?? "") !== EXPRESION_PLAN_VIGENTE_NORMALIZADA)`, a: `else if (false)`, pruebas: [PA] },
  // --- REP-SEM-06 F4a: motor de cálculo puro ---
  { id: "J01", desc: "redondeo hacia abajo en vez de mitad hacia arriba", archivo: CA, de: `return d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);`, a: `return d.toDecimalPlaces(2, Decimal.ROUND_DOWN);`, pruebas: [CT] },
  { id: "J02", desc: "la vigencia incluye el día de fin (exclusivo → inclusivo)", archivo: CA, de: `e.fechaServicio < t.vigenteHastaExcl`, a: `e.fechaServicio <= t.vigenteHastaExcl`, pruebas: [CT] },
  { id: "J03", desc: "la vigencia excluye el día de inicio", archivo: CA, de: `t.vigenteDesde <= e.fechaServicio`, a: `t.vigenteDesde < e.fechaServicio`, pruebas: [CT] },
  { id: "J04", desc: "precedencia: la tarifa general gana a la de ruta+tamaño", archivo: CA, de: `{ RUTA_Y_TAMANO: 3, RUTA: 2, TAMANO: 1, GENERAL: 0 }`, a: `{ RUTA_Y_TAMANO: 0, RUTA: 1, TAMANO: 2, GENERAL: 3 }`, pruebas: [CT] },
  { id: "J05", desc: "ambigüedad: se elige la primera en vez de rechazar", archivo: CA, de: `  if (ganadoras.length > 1) {`, a: `  if (false) {`, pruebas: [CT] },
  { id: "J06", desc: "km ausente se toma como 0", archivo: CA, de: `if (e.km === null) return { estado: "SIN_KM"`, a: `if (false) return { estado: "SIN_KM"`, pruebas: [CT] },
  { id: "J07", desc: "un importe en cero se acepta", archivo: CA, de: `if (monto.lte(0)) return { estado: "MONTO_CERO"`, a: `if (false) return { estado: "MONTO_CERO"`, pruebas: [CT] },
  { id: "J08", desc: "otras monedas se calculan como GTQ", archivo: CA, de: `if (!esGtqExplicito(t.moneda)) return false;`, a: ``, pruebas: [CT] },
  { id: "J09", desc: "tarifas de otro cliente aplican", archivo: CA, de: `if (t.empresaId !== e.empresaId || t.clienteId !== e.clienteId) return false;`, a: `if (t.empresaId !== e.empresaId) return false;`, pruebas: [CT] },
  { id: "J10", desc: "tarifas de otra empresa aplican", archivo: CA, de: `if (t.empresaId !== e.empresaId || t.clienteId !== e.clienteId) return false;`, a: `if (t.clienteId !== e.clienteId) return false;`, pruebas: [CT] },
  { id: "J11", desc: "km con decimales se aceptan (truncarían)", archivo: CA, de: `const KM_ENTERO = /^\\d{1,9}$/;`, a: `const KM_ENTERO = /^\\d{1,9}(\\.\\d+)?$/;`, pruebas: [CT] },
  { id: "J12", desc: "el modo no se compara (FIJA y POR_KM se mezclan)", archivo: CA, de: `if (t.modo !== e.modo) return false;`, a: ``, pruebas: [CT] },
  // --- REP-SEM-06 F4b: permisos de tarifas ---
  { id: "K01", desc: "permisos: sin nivel de tarifas se permite ver", archivo: AU, de: `if ((c.nivelTarifas ?? 0) < nivel) return`, a: `if (false) return`, pruebas: [AUT] },
  { id: "K02", desc: "permisos: gestionar se permite con nivel 1", archivo: AU, de: `ver_tarifas: 1, gestionar_tarifas: 2, adoptar_tarifas: 3`, a: `ver_tarifas: 1, gestionar_tarifas: 1, adoptar_tarifas: 1`, pruebas: [AUT] },
  { id: "K03", desc: "permisos: solo lectura puede gestionar tarifas", archivo: AU, de: `if (nivel >= 2 && c.soloLectura) return`, a: `if (false) return`, pruebas: [AUT] },
  { id: "K04", desc: "HTTP: la vista previa de adopción solo exige gestionar", archivo: HTP, de: `actorInterseccion(slug, ["adoptar_tarifas", "ver_tarifas"], deps.guard)`, a: `actorInterseccion(slug, ["gestionar_tarifas", "ver_tarifas"], deps.guard)`, pruebas: [HTT] },
  { id: "K05", desc: "HTTP: crear tarifa solo exige ver", archivo: HTP, de: `const a = await actorEscritura(slug, "gestionar_tarifas", req, deps); if ("error" in a) return a.error;\n  const b = a.cuerpo;\n  const ver = await verMonto(slug, deps);\n  return responder("crear"`, a: `const a = await actorEscritura(slug, "ver_tarifas", req, deps); if ("error" in a) return a.error;\n  const b = a.cuerpo;\n  const ver = await verMonto(slug, deps);\n  return responder("crear"`, pruebas: [HTT] },
  { id: "K06", desc: "HTTP: sin defensa de origen en escrituras", archivo: HTP, de: `if (!origenPermitido(req)) return { error: json({ error: "Origen no permitido." }, 403) };`, a: ``, pruebas: [HTT] },
  { id: "K07", desc: "HTTP: la lista siempre informa que puede gestionar", archivo: HTP, de: `const permisos = { gestionar: await puede(slug, "gestionar_tarifas", deps.guard), adoptar`, a: `const permisos = { gestionar: true, adoptar`, pruebas: [HTT] },
  { id: "K08", desc: "HTTP: el historial se lee con ver_reportes (sin permiso de tarifas)", archivo: HTP, de: `const a = await actorDe(slug, "ver_tarifas", deps); if ("error" in a) return a.error;\n  const id = idRuta(idTxt); if (id === null) return json({ error: "Tarifa no encontrada.", codigo: "NO_ENCONTRADO" }, 404);\n  return responder("historial"`, a: `const a = await actorDe(slug, "ver_reportes", deps); if ("error" in a) return a.error;\n  const id = idRuta(idTxt); if (id === null) return json({ error: "Tarifa no encontrada.", codigo: "NO_ENCONTRADO" }, 404);\n  return responder("historial"`, pruebas: [HTT] },
  // --- REP-SEM-06 F4b: servicio de tarifas ---
  { id: "K09", desc: "tarifas: el acceso al cliente no mira las entidades autorizadas", archivo: TS, de: `WHEN pe.entidad_id IN (`, a: `WHEN 1 = 1 OR pe.entidad_id IN (`, pruebas: [TD] },
  { id: "K10", desc: "tarifas: cliente sin validar contra la empresa", archivo: TS, de: `WHERE cl.empresa_id = ? AND cl.id = ?\`, [...a.entidadIds, a.empresaId, clienteId]`, a: `WHERE ? > 0 AND cl.id = ?\`, [...a.entidadIds, a.empresaId, clienteId]`, pruebas: [TD] },
  { id: "K11", desc: "tarifas: la tarifa por id no verifica el cliente/entidad autorizados", archivo: TS, de: `  if (!(await clienteAutorizado(c, a, t.clienteId))) return { error: fallo("NO_ENCONTRADO", "Tarifa no encontrada.") };`, a: ``, pruebas: [TD] },
  { id: "K12", desc: "tarifas: se admite un monto numérico (float)", archivo: TS, de: `typeof m === "string" && MONTO.test(m)`, a: `(typeof m === "number" || typeof m === "string") && MONTO.test(String(m))`, pruebas: [TD] },
  { id: "K13", desc: "tarifas: monto cero permitido", archivo: TS, de: `&& /[1-9]/.test(m)`, a: ``, pruebas: [TD] },
  { id: "K14", desc: "tarifas: la clave idempotente no compara el contenido", archivo: TS, de: `if (String(prev[0].huella) !== h || String(prev[0].tipo) !== tipo)`, a: `if (false)`, pruebas: [TD] },
  { id: "K15", desc: "tarifas: el traslape se traduce a error genérico / no se reintenta la carrera", archivo: TS, de: `        if (intento === 0) continue;\n`, a: ``, pruebas: [TD] },
  { id: "K16", desc: "tarifas: reemplazar ignora las líneas ya calculadas", archivo: TS, de: `if (usada !== null && e.vigenteDesde <= usada) return fallo("VIGENCIA_USADA"`, a: `if (false) return fallo("VIGENCIA_USADA"`, pruebas: [TD] },
  { id: "K17", desc: "tarifas: cerrar ignora las líneas ya calculadas", archivo: TS, de: `if (usada !== null && e.vigenteHastaExcl <= usada) return fallo("VIGENCIA_USADA"`, a: `if (false) return fallo("VIGENCIA_USADA"`, pruebas: [TD] },
  { id: "K18", desc: "tarifas: cerrar puede ampliar la vigencia", archivo: TS, de: `if (e.vigenteHastaExcl >= t.vigenteHastaExcl) return fallo("VALIDACION"`, a: `if (false) return fallo("VALIDACION"`, pruebas: [TD] },
  { id: "K19", desc: "tarifas: reemplazar con el mismo monto se acepta", archivo: TS, de: `if (canon(e.monto) === canon(t.monto)) return fallo("SIN_CAMBIO"`, a: `if (false) return fallo("SIN_CAMBIO"`, pruebas: [TD] },
  { id: "K20", desc: "tarifas: reemplazar no exige que la tarifa esté abierta", archivo: TS, de: `if (!t.abierta) return fallo("VIGENCIA_NO_ABIERTA"`, a: `if (false) return fallo("VIGENCIA_NO_ABIERTA"`, pruebas: [TD] },
  { id: "K21", desc: "tarifas: reemplazar sin bloquear la fila de la tarifa", archivo: TS, de: `const cur = await cargarTarifa(c, a, id, true); if ("error" in cur) return cur.error;\n    const t = cur.t;\n    if (!t.abierta)`, a: `const cur = await cargarTarifa(c, a, id, false); if ("error" in cur) return cur.error;\n    const t = cur.t;\n    if (!t.abierta)`, pruebas: [TD] },
  { id: "K22", desc: "tarifas: el historial de reemplazo no registra el cierre", archivo: TS, de: `accion: "REEMPLAZAR_CIERRE"`, a: `accion: "CERRAR"`, pruebas: [TD] },
  { id: "K23", desc: "adopción: el fin inclusivo no se convierte en exclusivo", archivo: TS, de: `const hastaExcl = base.hasta ? sumarDias(base.hasta, 1) : null;`, a: `const hastaExcl = base.hasta ?? null;`, pruebas: [TD] },
  { id: "K24", desc: "adopción: no exige que la previa coincida (huella)", archivo: TS, de: `if (o.huella !== it.huella) return fallo("PREVIA_OBSOLETA"`, a: `if (false) return fallo("PREVIA_OBSOLETA"`, pruebas: [TD] },
  { id: "K25", desc: "adopción: un origen ya adoptado se vuelve a adoptar", archivo: TS, de: `if (ctx.adoptados.has(o.origenId)) return "YA_ADOPTADA";`, a: ``, pruebas: [TD] },
  { id: "K26", desc: "adopción: no es todo o nada (ignora los rechazos)", archivo: TS, de: `if (rechazos.length > 0) return fallo("ADOPCION_RECHAZADA"`, a: `if (false) return fallo("ADOPCION_RECHAZADA"`, pruebas: [TD] },
  { id: "K27", desc: "adopción: acepta otras monedas", archivo: TS, de: `if (mon.tipo === "OTRA") return "MONEDA_NO_SOPORTADA";`, a: ``, pruebas: [TD] },
  { id: "K28", desc: "adopción: acepta montos en cero", archivo: TS, de: `if (!montoValido(o.monto)) return "MONTO_INVALIDO";`, a: ``, pruebas: [TD] },
  { id: "K29", desc: "adopción: ignora conflictos con tarifas existentes", archivo: TS, de: `if (ctx.existentes.some(`, a: `if (false && ctx.existentes.some(`, pruebas: [TD] },
  { id: "K30", desc: "adopción: la previa lista tarifas inactivas", archivo: TS, de: `AND t.activa = 1 ORDER BY`, a: `ORDER BY`, pruebas: [TD] },
  { id: "K31", desc: "adopción: la previa no acota las rutas al cliente", archivo: TS, de: `WHERE t.empresa_id = ? AND r.cliente_id = ? AND t.activa = 1`, a: `WHERE t.empresa_id = ? AND ? > 0 AND t.activa = 1`, pruebas: [TD] },
  { id: "K32", desc: "adopción: sin tope de ítems", archivo: TS, de: `export const MAX_ITEMS_ADOPCION = 200;`, a: `export const MAX_ITEMS_ADOPCION = 2000;`, pruebas: [TD] },
  { id: "K33", desc: "tarifas: el esquema sin WITHOUT OVERLAPS se acepta", archivo: MR, de: `/^vigencia\\s+WITHOUT\\s+OVERLAPS$/i.test(`, a: `/^vigente|^vigencia/i.test(`, pruebas: [TD, MT] },
  { id: "K34", desc: "tarifas: se admite cualquier moneda", archivo: TS, de: `if (e.moneda !== "GTQ") return fallo("VALIDACION", "Solo se admite GTQ.");`, a: ``, pruebas: [TD] },
  { id: "K35", desc: "tarifas: la ruta no se valida contra el cliente", archivo: TS, de: `WHERE empresa_id = ? AND cliente_id = ? AND id = ?", [a.empresaId, clienteId, rutaId]`, a: `WHERE empresa_id = ? AND ? > 0 AND id = ?", [a.empresaId, clienteId, rutaId]`, pruebas: [TD] },
  { id: "K36", desc: "tarifas: el replay se entrega a quien ya no está autorizado", archivo: TS, de: `if (!(await clienteAutorizado(c, a, r.clienteId))) return NO_ENC_CLIENTE();\n          return { ...r`, a: `return { ...r`, pruebas: [TD] },
  // --- REP-SEM-06 observaciones de la revisión 11:09 ---
  { id: "J13", desc: "moneda del viaje ausente se toma como GTQ", archivo: CA, de: `if (mon.tipo === "NO_DETERMINADA") return { estado: "MONEDA_NO_DETERMINADA"`, a: `if (false) return { estado: "MONEDA_NO_DETERMINADA"`, pruebas: [CT] },
  { id: "J14", desc: "moneda vacía se clasifica como otra moneda en vez de no determinada", archivo: MO, de: `if (m === "") return { tipo: "NO_DETERMINADA" };`, a: ``, pruebas: [CT] },
  { id: "J15", desc: "una tarifa sin moneda se acepta", archivo: CA, de: `if (!esGtqExplicito(t.moneda)) return false;`, a: `if (clasificarMoneda(t.moneda).tipo === "OTRA") return false;`, pruebas: [CT] },
  { id: "K37", desc: "adopción: moneda de Programación vacía se adopta como GTQ", archivo: TS, de: `if (mon.tipo === "NO_DETERMINADA") return "MONEDA_NO_DETERMINADA";`, a: ``, pruebas: [TD] },
  { id: "K38", desc: "catálogo: basta una entidad autorizada de las del cliente", archivo: TS, de: `return total > 0 && total === Number(r[0]?.propias ?? 0);`, a: `return total > 0 && Number(r[0]?.propias ?? 0) > 0;`, pruebas: [TD] },
  { id: "K39", desc: "esquema: no se exige el CHECK monto > 0", archivo: MR, de: `if (!plano.includes("checkmonto>0"))`, a: `if (false)`, pruebas: [TD] },
  { id: "K40", desc: "esquema: no se exige el CHECK fin > inicio", archivo: MR, de: `if (!plano.includes("checkvigente_hasta_excl>vigente_desde"))`, a: `if (false)`, pruebas: [TD] },
  { id: "K41", desc: "esquema: el PERIOD puede tener otro nombre o columnas", archivo: MR, de: `if (!periodo || periodo[1].toLowerCase() !== "vigencia" || periodo[2].toLowerCase() !== "vigente_desde" || periodo[3].toLowerCase() !== "vigente_hasta_excl")`, a: `if (!periodo)`, pruebas: [MT] },
  { id: "K42", desc: "esquema: el WITHOUT OVERLAPS puede estar en un índice de otro alcance", archivo: MR, de: `&& cols.slice(0, -1).map((c) => c.toLowerCase()).sort().join(",") === esperadas);`, a: `);`, pruebas: [MT] },
  { id: "K43", desc: "HTTP: crear devuelve montos aunque no pueda ver tarifas", archivo: HTP, de: `json({ tarifa: ver ? r.tarifa : sinMonto(r.tarifa), repetido: r.repetido }, r.repetido ? 200 : 201)`, a: `json({ tarifa: r.tarifa, repetido: r.repetido }, r.repetido ? 200 : 201)`, pruebas: [HTT] },
  { id: "K44", desc: "HTTP: reemplazar devuelve montos aunque no pueda ver tarifas", archivo: HTP, de: `nueva: ver ? r.nueva : sinMonto(r.nueva)`, a: `nueva: r.nueva`, pruebas: [HTT] },
  { id: "K45", desc: "HTTP: cerrar devuelve montos aunque no pueda ver tarifas", archivo: HTP, de: `json({ tarifa: ver ? r.tarifa : sinMonto(r.tarifa), repetido: r.repetido }))`, a: `json({ tarifa: r.tarifa, repetido: r.repetido }))`, pruebas: [HTT] },
  { id: "K46", desc: "HTTP: la vista previa no exige ver tarifas", archivo: HTP, de: `actorInterseccion(slug, ["adoptar_tarifas", "ver_tarifas"], deps.guard)`, a: `actorInterseccion(slug, ["adoptar_tarifas"], deps.guard)`, pruebas: [HTT] },
  // --- F4c: economía de las líneas ---
  { id: "L01", desc: "el recálculo pisa el monto final de una línea ajustada (calculado)", archivo: EC, de: "monto_final = IF(ajustada = 1, monto_final, ?), version_fila = version_fila + 1 WHERE empresa_id = ? AND id = ?", a: "monto_final = ?, version_fila = version_fila + 1 WHERE empresa_id = ? AND id = ?", pruebas: [ED] },
  { id: "L02", desc: "el recálculo borra un ajuste manual al quedar sin monto calculable", archivo: EC, de: "monto_final = IF(ajustada = 1, monto_final, NULL), version_fila", a: "monto_final = NULL, version_fila", pruebas: [ED] },
  { id: "L03", desc: "economía: líneas ajenas al reporte sin comprobar cliente/entidades (calcular)", archivo: EC, de: "if (!(await clienteAutorizado(c, a, cab.clienteId))) return fallo(\"NO_ENCONTRADO\", \"Reporte no encontrado.\");", a: "", pruebas: [ED] },
  { id: "L04", desc: "economía: lectura sin comprobar el alcance del catálogo por cliente", archivo: EC, de: "    if (!(await clienteAutorizado(c, a, clienteId))) return fallo(\"NO_ENCONTRADO\", \"Reporte no encontrado.\");", a: "", pruebas: [ED] },
  { id: "L05", desc: "economía: se permite operar sobre reportes no editables", archivo: EC, de: "const bloq = verificaEditable(cab, versionEsperada); if (bloq) return deBorradores(bloq);", a: "", pruebas: [ED] },
  { id: "L06", desc: "economía: la operación no sube la versión del reporte", archivo: EC, de: "const version = await subeVersion(c, a, cab);", a: "const version = cab.version;", pruebas: [ED] },
  { id: "L07", desc: "ajuste: el monto igual al calculado ya no se rechaza", archivo: EC, de: "if (l.montoCalculado !== null && canon2(l.montoCalculado) === canon2(v as string) && l.eco?.cortesia !== true) return fallo(\"SIN_CAMBIO\"", a: "if (false) return fallo(\"SIN_CAMBIO\"", pruebas: [ED] },
  { id: "L08", desc: "cortesía no marca la bandera de cortesía", archivo: EC, de: "UPDATE rep_linea_economia SET cortesia = 1, version_fila", a: "UPDATE rep_linea_economia SET cortesia = 0, version_fila", pruebas: [ED] },
  { id: "L09", desc: "revertir un ajuste deja el monto final en el valor ajustado", archivo: EC, de: "\"monto_final = monto_calculado, ajustada = 0\"", a: "\"monto_final = monto_final, ajustada = 0\"", pruebas: [ED] },
  { id: "L10", desc: "el desfase por cambio de catálogo no se detecta", archivo: EC, de: "else if (l.eco.estado !== res.estado || (res.estado === \"TARIFADA\" && claveGuardada(l) !== claveResultado(res))) motivos.push(\"CATALOGO_CAMBIO\");", a: "", pruebas: [ED] },
  { id: "L11", desc: "el desfase por cambio de entradas no se detecta", archivo: EC, de: "else if (l.eco.huella !== huella) motivos.push(\"ENTRADA_CAMBIO\");", a: "", pruebas: [ED] },
  { id: "L12", desc: "el historial económico no ordena cronológicamente", archivo: EC, de: "DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s.%f') AS c", a: "DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') AS c", pruebas: [ED] },
  { id: "L13", desc: "el reintento por 1062 en carrera de la misma clave se elimina", archivo: EC, de: "if (esDuplicado(e)) { if (intento === 0) continue;", a: "if (esDuplicado(e)) { if (false) continue;", pruebas: [ED] },
  // --- F4c/F4d: HTTP de economía y detalle sin montos ---
  { id: "M01", desc: "HTTP economía: leer solo exige ver_reportes (sin ver_tarifas)", archivo: HE, de: "async function responderEconomia(slug: string, idTxt: string, deps: DepsEconomia): Promise<Response> {\n  const a = await actorCon(slug, [\"ver_reportes\", \"ver_tarifas\"], deps);", a: "async function responderEconomia(slug: string, idTxt: string, deps: DepsEconomia): Promise<Response> {\n  const a = await actorCon(slug, [\"ver_reportes\"], deps);", pruebas: [HET] },
  { id: "M02", desc: "HTTP economía: ajustar no exige ajustar_montos (basta gestionar_tarifas)", archivo: HE, de: "[\"gestionar_borradores\", \"ajustar_montos\"]", a: "[\"gestionar_borradores\", \"gestionar_tarifas\"]", pruebas: [HET] },
  { id: "M03", desc: "HTTP economía: calcular no exige gestionar_tarifas", archivo: HE, de: "[\"gestionar_borradores\", \"gestionar_tarifas\"]", a: "[\"gestionar_borradores\"]", pruebas: [HET] },
  { id: "M04", desc: "HTTP economía: el historial no exige ver_tarifas", archivo: HE, de: "async function responderHistorialEco(slug: string, idTxt: string, lineaTxt: string, deps: DepsEconomia): Promise<Response> {\n  const a = await actorCon(slug, [\"ver_reportes\", \"ver_tarifas\"], deps);", a: "async function responderHistorialEco(slug: string, idTxt: string, lineaTxt: string, deps: DepsEconomia): Promise<Response> {\n  const a = await actorCon(slug, [\"ver_reportes\"], deps);", pruebas: [HET] },
  { id: "M05", desc: "HTTP economía: se acepta origen cross-site", archivo: HE, de: "if (!origenPermitido(req)) return { error: json({ error: \"Origen no permitido.\" }, 403) };", a: "", pruebas: [HET] },
  { id: "M07", desc: "HTTP economía: un error interno filtra su mensaje", archivo: HE, de: "return json({ error: \"No se pudo completar la operación.\" }, 500); };", a: "return json({ error: e instanceof Error ? e.message : \"x\" }, 500); };", pruebas: [HET] },
  { id: "M08", desc: "detalle del reporte: los montos se piden siempre al servicio", archivo: HBO, de: "{ incluirMontos: conMontos.length > 0 }", a: "{ incluirMontos: true }", pruebas: [HBT] },
  { id: "M09", desc: "detalle del reporte: no se redactan montos de otra entidad", archivo: HBO, de: "if (r.ok && !(r.reporte.entidadId !== null && conMontos.includes(r.reporte.entidadId))) r.reporte.lineas = r.reporte.lineas.map((l) => ({ ...l, monto: null }));", a: "", pruebas: [HBT] },
  { id: "M10", desc: "rutas del cliente: no exigen autorización sobre todas las entidades", archivo: TS, de: "    if (!(await clienteAutorizado(c, a, clienteId))) return NO_ENC_CLIENTE();\n    const [r] = await c.query<RowDataPacket[]>(\"SELECT id, codigo, nombre FROM tms_cliente_rutas", a: "    const [r] = await c.query<RowDataPacket[]>(\"SELECT id, codigo, nombre FROM tms_cliente_rutas", pruebas: [TD] },
  // --- residual F4: intersección de entidades entre permisos ---
  { id: "N01", desc: "el alcance es el del último permiso evaluado (sin intersección)", archivo: HAC, de: "alcance = alcance === null ? propias : new Set([...alcance].filter((e) => propias.has(e)));", a: "alcance = propias;", pruebas: [HET] },
  { id: "N02", desc: "se concede con intersección vacía", archivo: HAC, de: "if (!base || entidadIds.length === 0) return", a: "if (!base) return", pruebas: [HET] },
  { id: "N03", desc: "indicadores de la interfaz sin comprobar la entidad del reporte", archivo: HAC, de: "if (g.error || !g.entidadIds.includes(entidadId)) return false;", a: "if (g.error) return false;", pruebas: [HET] },
  { id: "N04", desc: "indicadores de la interfaz: solo el primer permiso", archivo: HAC, de: "for (const accion of acciones) {\n      const g = await guard(slug, accion, entidadId);", a: "for (const accion of acciones.slice(0, 1)) {\n      const g = await guard(slug, accion, entidadId);", pruebas: [HET] },
  { id: "N05", desc: "vista previa de adopción sin intersección (solo adoptar)", archivo: HTP, de: "actorInterseccion(slug, [\"adoptar_tarifas\", \"ver_tarifas\"], deps.guard)", a: "actorInterseccion(slug, [\"adoptar_tarifas\"], deps.guard)", pruebas: [HTT] },

  // --- REP-SEM-06 (F5): plantillas y exportaciones ---
  { id: "P01", desc: "lista blanca de columnas admite costos operativos", archivo: XC, de: "export const CLAVES_COLUMNA = [", a: "export const CLAVES_COLUMNA = [\"costo_operativo\", ", pruebas: [XT] },
  { id: "P02", desc: "el cliente recibe las columnas internas", archivo: XC, de: 'filter((c) => audiencia === "INTERNO" || !c.def.soloInterna)', a: "filter(() => true)", pruebas: [XT] },
  { id: "P03", desc: "validarConfig admite claves no permitidas", archivo: XC, de: "if (!permitidas.has(k)) e.push(", a: "if (false) e.push(", pruebas: [XT] },
  { id: "P04", desc: "el total incluye viajes pendientes o sin moneda", archivo: XE, de: "const inc = d.lineas.filter((l) => l.incluida);", a: "const inc = d.lineas;", pruebas: [XT] },
  { id: "P05", desc: "los km de viajes fuera del total se suman", archivo: XE, de: "km: inc.reduce(", a: "km: d.lineas.reduce(", pruebas: [XT] },
  { id: "P06", desc: "se exporta el importe de un viaje con moneda no determinada", archivo: XE, de: "return incluida ? NUM(l.montoFinal) : (", a: "return NUM(l.montoFinal) ?? (", pruebas: [XT] },
  { id: "P07", desc: "sin banner de reporte preliminar", archivo: XE, de: "REPORTE PRELIMINAR — NO FACTURABLE", a: "REPORTE", pruebas: [XT] },
  { id: "P08", desc: "la nota de IVA asume un tratamiento", archivo: XE, de: "Tratamiento de IVA pendiente de definición", a: "IVA incluido en los importes", pruebas: [XT] },
  { id: "P09", desc: "el archivo del cliente incluye la hoja de conciliación", archivo: XE, de: 'if (d.audiencia === "INTERNO") {', a: "if (true) {", pruebas: [XT] },
  { id: "P10", desc: "la fórmula del total no abarca la última fila", archivo: XE, de: "formula: `SUM(${LETRA(c)}${primera}:${LETRA(c)}${ultima})`, result: Number(resumen.total)", a: "formula: `SUM(${LETRA(c)}${primera}:${LETRA(c)}${ultima - 1})`, result: Number(resumen.total)", pruebas: [XT] },
  { id: "P11", desc: "se exporta el monto calculado en vez del final", archivo: XS, de: "montoCalculado: nul(x.monto_calculado), montoFinal: monto,", a: "montoCalculado: nul(x.monto_calculado), montoFinal: nul(x.monto_calculado),", pruebas: [XD] },
  { id: "P12", desc: "se asume moneda determinada (se incluye aunque no lo esté)", archivo: XS, de: 'const sinMoneda = estado === "MONEDA_NO_DETERMINADA" && monedaConfirmada === null;', a: "const sinMoneda = false;", pruebas: [XD] },
  { id: "P13", desc: "un viaje sin importe entra al total", archivo: XS, de: 'const incluida = monto !== null && !sinMoneda && String(x.moneda) === "GTQ";', a: "const incluida = !sinMoneda;", pruebas: [XD] },
  { id: "P14", desc: "un reporte anulado entre la lectura y el registro se exporta igual", archivo: XS, de: 'if (String(v[0].estado) === "ANULADO") return fallo("ESTADO_NO_EXPORTABLE", "Un reporte anulado no se exporta.");', a: "", pruebas: [XD] },
  { id: "P15", desc: "no se reconfirma la versión antes de registrar", archivo: XS, de: "if (Number(v[0].version_fila) !== lect.datos.versionReporte) return", a: "if (false) return", pruebas: [XD] },
  { id: "P16", desc: "la traza guarda una huella distinta a la del archivo", archivo: XS, de: "huellaDatos, huellaArchivo, JSON.stringify(lect.config)", a: "huellaDatos, huellaDatos, JSON.stringify(lect.config)", pruebas: [XD] },
  { id: "P17", desc: "el historial de exportaciones sin validar el cliente completo", archivo: XS, de: "|| !(await clienteAutorizado(c, a, Number(rep[0].cliente_tms_id)))) return NO_ENC_REP();\n    const [r] = await c.query<RowDataPacket[]>(`SELECT codigo", a: ") return NO_ENC_REP();\n    const [r] = await c.query<RowDataPacket[]>(`SELECT codigo", pruebas: [XD] },
  { id: "P18", desc: "configurar una plantilla sin validar el cliente", archivo: XS, de: "|| !(await clienteAutorizado(c, a, Number(p[0].cliente_tms_id)))) return NO_ENC_PLT();", a: ") return NO_ENC_PLT();", pruebas: [XD] },
  { id: "P19", desc: "configurar sin comprobar la huella (pisa cambios ajenos)", archivo: XS, de: "if (actual.huella !== e.huellaEsperada)", a: "if (false)", pruebas: [XD] },
  { id: "P20", desc: "la configuración cambia sin dejar historial", archivo: XS, de: "await c.query(`INSERT INTO rep_plantilla_exportacion_historial(", a: "await c.query(`SELECT 1 /* INSERT INTO rep_plantilla_exportacion_historial(", pruebas: [XD] },
  { id: "P21", desc: "exportar para el cliente sin el permiso exportar_reportes", archivo: HX, de: 'ACCIONES_EXPORTAR_CLIENTE: AccionRepSem[] = ["ver_reportes", "exportar_reportes", "ver_tarifas"]', a: 'ACCIONES_EXPORTAR_CLIENTE: AccionRepSem[] = ["ver_reportes", "ver_tarifas"]', pruebas: [HXT] },
  { id: "P22", desc: "el archivo interno se concede con los permisos de cliente", archivo: HX, de: 'cuerpo.audiencia === "INTERNO" ? ACCIONES_EXPORTAR_INTERNO : ACCIONES_EXPORTAR_CLIENTE', a: "ACCIONES_EXPORTAR_CLIENTE", pruebas: [HXT] },
  { id: "P23", desc: "la descarga se puede almacenar en caché", archivo: HX, de: '...NO_STORE, "Content-Type": XLSX', a: '"Content-Type": XLSX', pruebas: [HXT] },
  { id: "P24", desc: "la descarga no es un adjunto", archivo: HX, de: '`attachment; filename="${x.nombreArchivo}"`', a: '`inline; filename="${x.nombreArchivo}"`', pruebas: [HXT] },
  { id: "P25", desc: "configurar plantillas sin permiso propio (solo ver_tarifas)", archivo: HX, de: 'ACCIONES_CONFIGURAR: AccionRepSem[] = ["configurar_plantillas", "ver_tarifas"]', a: 'ACCIONES_CONFIGURAR: AccionRepSem[] = ["ver_tarifas"]', pruebas: [HXT] },
  { id: "P26", desc: "exportar_reportes se concede sin ver tarifas", archivo: AU, de: 'if (c.exportaciones !== true || (c.nivelTarifas ?? 0) < 1)', a: "if (c.exportaciones !== true)", pruebas: [AUT] },
  { id: "P27", desc: "configurar_plantillas se concede a una concesión de solo lectura", archivo: AU, de: 'if (s.accion === "configurar_plantillas") {\n        if (c.soloLectura) return { permitido: false, motivo: "SOLO_LECTURA" };', a: 'if (s.accion === "configurar_plantillas") {', pruebas: [AUT] },
  { id: "P28", desc: "el reporte es «sin restricciones» aunque falten importes", archivo: BO, de: "noCerrados === 0 && sinImporte === 0,", a: "noCerrados === 0,", pruebas: [B] },
  { id: "Q01", desc: "F6: viaje no cerrado ya no impide aprobar", archivo: AH, de: "if (tiene(\"NO_CERRADO\")) out.push(imp(\"VIAJE_NO_CERRADO\", l));", a: "", pruebas: [AHT] },
  { id: "Q02", desc: "F6: viaje bloqueado ya no impide aprobar", archivo: AH, de: "if (l.inconsistencias.some((i) => i.severidad === \"BLOQUEO\")) out.push(imp(\"VIAJE_BLOQUEADO\", l));", a: "", pruebas: [AHT] },
  { id: "Q03", desc: "F6: cambio de fecha ya no impide aprobar", archivo: AH, de: "if (tiene(\"CAMBIO_FECHA\")) out.push(imp(\"VIAJE_CAMBIO_FECHA\", l));", a: "", pruebas: [AHT] },
  { id: "Q04", desc: "F6: moneda no soportada deja de ser desconocida", archivo: AH, de: " || l.estadoCalculo === \"MONEDA_NO_SOPORTADA\"", a: "", pruebas: [AHT] },
  { id: "Q05", desc: "F6: importe pendiente ya no impide aprobar", archivo: AH, de: "else if (l.montoFinal === null) out.push(imp(\"IMPORTE_PENDIENTE\", l));", a: "", pruebas: [AHT] },
  { id: "Q06", desc: "F6: información desfasada ya no impide aprobar", archivo: AH, de: "if (l.desfasada) out.push(imp(\"INFORMACION_DESFASADA\", l));", a: "", pruebas: [AHT] },
  { id: "Q07", desc: "F6: ajuste sin autorización independiente ya no impide aprobar", archivo: AH, de: "(e.politica.ajustesAutorizacionIndependiente && !l.ajustesAutorizados)", a: "false", pruebas: [AHT] },
  { id: "Q08", desc: "F6: viaje sin atribución fiscal ya no impide aprobar", archivo: AH, de: "if (l.entidadFiscalId === null) out.push(imp(\"ATRIBUCION_PENDIENTE\", l));", a: "if (false as boolean) out.push(imp(\"ATRIBUCION_PENDIENTE\", l));", pruebas: [AHT] },
  { id: "Q09", desc: "F6: viaje de otra entidad fiscal ya no impide aprobar", archivo: AH, de: "else if (l.entidadFiscalId !== e.entidadId)", a: "else if (false as boolean)", pruebas: [AHT] },
  { id: "Q10", desc: "F6: entidad no acreditada ya no impide aprobar", archivo: AH, de: "if (!e.entidadAcreditada) out.push(imp(\"ENTIDAD_NO_ACREDITADA\"));", a: "", pruebas: [AHT] },
  { id: "Q11", desc: "F6: reporte sin líneas ya no impide aprobar", archivo: AH, de: "if (e.lineas.length === 0) out.push(imp(\"SIN_LINEAS\"));", a: "", pruebas: [AHT] },
  { id: "Q12", desc: "F6: la política desactivada y activa dan lo mismo (segregación ignorada)", archivo: AH, de: "if (!e.politica.segregarPreparadorAprobador) return { permitido: true };", a: "", pruebas: [AHT] },
  { id: "Q13", desc: "F6: el preparador puede aprobar su propio reporte", archivo: AH, de: "roles && roles.size > 0 ? {", a: "false ? {", pruebas: [AHT] },
  { id: "Q14", desc: "F6: la huella canónica depende del orden de las claves", archivo: AH, de: "Object.keys(o).filter((k) => o[k] !== undefined).sort()", a: "Object.keys(o).filter((k) => o[k] !== undefined)", pruebas: [AHT] },
  { id: "Q15", desc: "F6: la política propuesta deja de segregar", archivo: AH, de: "segregarPreparadorAprobador: true, ajustesAutorizacionIndependiente: true, ratificada: false", a: "segregarPreparadorAprobador: false, ajustesAutorizacionIndependiente: true, ratificada: false", pruebas: [AHT] },
  { id: "Q16", desc: "F6: la política propuesta aparece ratificada", archivo: AH, de: "ajustesAutorizacionIndependiente: true, ratificada: false, version: 0", a: "ajustesAutorizacionIndependiente: true, ratificada: true, version: 0", pruebas: [AHT] },
  { id: "Q20", desc: "F6: producción (NO_INTEGRADO) deja de denegar", archivo: AP, de: "if (!fiscal.integrado) return { fallo:", a: "if (false as boolean) return { fallo:", pruebas: [APD] },
  { id: "Q21", desc: "F6: la autorización fiscal transaccional se ignora al operar", archivo: AP, de: "if (!(await fiscal.autorizadoTx(c, a.empresaId, entidadCand, a.usuarioId, accionFiscal))) return", a: "if (false as boolean) return", pruebas: [APD] },
  { id: "Q22", desc: "F6: los permisos expresos se ignoran al operar", archivo: AP, de: "if (permisosDe(estadoCand).some((p) => !a.permisos.has(p))) return", a: "if (false as boolean) return", pruebas: [APD] },
  { id: "Q23", desc: "F6: la versión esperada deja de exigirse", archivo: AP, de: "if (cab.version !== e.versionEsperada) return fallo(\"CONFLICTO_VERSION\"", a: "if (false as boolean) return fallo(\"CONFLICTO_VERSION\"", pruebas: [APD] },
  { id: "Q24", desc: "F6: se admiten transiciones de estado inválidas", archivo: AP, de: "if (!ORIGEN[op].includes(cab.estado)) return", a: "if (false as boolean) return", pruebas: [APD] },
  { id: "Q25", desc: "F6: la segregación de funciones no se aplica al aprobar", archivo: AP, de: "if (!seg.permitido) return fallo(\"SEGREGACION_FUNCIONES\"", a: "if (false as boolean) return fallo(\"SEGREGACION_FUNCIONES\"", pruebas: [APD] },
  { id: "Q26", desc: "F6: aprobar ya no compara la huella enviada a revisión", archivo: AP, de: "if (v.huella !== String(ult[0].huella_contenido)) return fallo(\"CONTENIDO_CAMBIADO\"", a: "if (false as boolean) return fallo(\"CONTENIDO_CAMBIADO\"", pruebas: [APD] },
  { id: "Q27", desc: "F6: se aprueba con impedimentos", archivo: AP, de: "if (v.impedimentos.length > 0) return fallo(\"NO_APROBABLE\", \"No se puede aprobar", a: "if (false as boolean) return fallo(\"NO_APROBABLE\", \"No se puede aprobar", pruebas: [APD] },
  { id: "Q28", desc: "F6: se envía a revisión con impedimentos", archivo: AP, de: "if (v.impedimentos.length > 0) return fallo(\"NO_APROBABLE\", \"No se puede enviar", a: "if (false as boolean) return fallo(\"NO_APROBABLE\", \"No se puede enviar", pruebas: [APD] },
  { id: "Q29", desc: "F6: el autor de un ajuste puede autorizarlo", archivo: AP, de: "if (ev.some((x) => Number(x.usuario_id) === a.usuarioId)) return fallo(\"SEGREGACION_FUNCIONES\"", a: "if (false as boolean) return fallo(\"SEGREGACION_FUNCIONES\"", pruebas: [APD] },
  { id: "Q30", desc: "F6: una clave reutilizada con otro contenido se acepta", archivo: AP, de: "String(prev[0].huella_solicitud) !== hSol ||", a: "false ||", pruebas: [APD] },
  { id: "Q31", desc: "F6: el reintento idempotente no se marca como repetido", archivo: AP, de: "resumen: { ...r, repetido: true } };", a: "resumen: { ...r, repetido: false } };", pruebas: [APD] },
  { id: "Q32", desc: "F6: se anula un aprobado con viajes facturados", archivo: AP, de: "if (viajes.some((v) => v.facturacion === \"Facturado\" || v.facturacion === \"En borrador de factura\")) return fallo(\"REPORTE_FACTURADO\"", a: "if (false as boolean) return fallo(\"REPORTE_FACTURADO\"", pruebas: [APD] },
  { id: "Q33", desc: "F6: anular no libera los viajes", archivo: AP, de: "UPDATE rep_reporte_lineas SET vigente = 0, retirada_motivo = ?", a: "UPDATE rep_reporte_lineas SET vigente = 1, retirada_motivo = ?", pruebas: [APD] },
  { id: "Q34", desc: "F6: aprobar exige el permiso de revisar y no el de aprobar", archivo: AP, de: "if (op === \"APROBAR\") return [\"aprobar_reportes\", \"ver_tarifas\"];", a: "if (op === \"APROBAR\") return [\"revisar_reportes\", \"ver_tarifas\"];", pruebas: [APD] },
  { id: "Q35", desc: "F6: anular aprobados no exige su permiso expreso", archivo: AP, de: "return [\"anular_aprobados\", \"ver_tarifas\"];", a: "return [\"revisar_reportes\", \"ver_tarifas\"];", pruebas: [APD] },
  { id: "Q36", desc: "F6: cambiar una regla no anula la ratificación", archivo: AP, de: "reglasIguales ? actual!.ratificada : false;", a: "actual?.ratificada ?? false;", pruebas: [APD] },
  { id: "Q37", desc: "F6: la política admite versiones desfasadas", archivo: AP, de: "if ((actual?.version ?? 0) !== e.versionEsperada) return fallo(\"CONFLICTO_VERSION\"", a: "if (false as boolean) return fallo(\"CONFLICTO_VERSION\"", pruebas: [APD] },
  { id: "Q38", desc: "F6: configurar la política no exige su permiso expreso", archivo: AP, de: "|| !a.permisos.has(\"configurar_politica\")) return", a: "|| false) return", pruebas: [APD] },
  { id: "Q39", desc: "F6: se reemplaza un reporte que no está anulado", archivo: AP, de: "if (String(r[0].estado) !== \"ANULADO\") return fallo(\"TRANSICION_INVALIDA\", \"Solo se reemplaza", a: "if (false as boolean) return fallo(\"TRANSICION_INVALIDA\", \"Solo se reemplaza", pruebas: [APD] },
  { id: "Q50", desc: "F6 SQL: un reporte ANULADO se puede modificar", archivo: SQL8, de: "IF OLD.estado = 'ANULADO' THEN", a: "IF FALSE THEN", pruebas: [APD] },
  { id: "Q51", desc: "F6 SQL: la identidad de un reporte en revisión se puede cambiar", archivo: SQL8, de: "IF OLD.estado IN ('EN_REVISION','APROBADO') THEN", a: "IF FALSE THEN", pruebas: [APD] },
  { id: "Q52", desc: "F6 SQL: un aprobado admite cualquier transición", archivo: SQL8, de: "IF NEW.estado <> 'ANULADO' THEN", a: "IF FALSE THEN", pruebas: [APD] },
  { id: "Q53", desc: "F6 SQL: se puede borrar un reporte que no es borrador", archivo: SQL8, de: "IF OLD.estado <> 'BORRADOR' THEN", a: "IF FALSE THEN", pruebas: [APD] },
  { id: "Q54", desc: "F6 SQL: las líneas de un reporte en revisión/aprobado se modifican", archivo: SQL8, de: "IF v IN ('EN_REVISION','APROBADO') THEN", a: "IF FALSE THEN", pruebas: [APD] },
  { id: "Q55", desc: "F6 SQL: se agregan líneas a un reporte que no es borrador", archivo: SQL8, de: "IF v IS NOT NULL AND v <> 'BORRADOR' THEN", a: "IF FALSE THEN", pruebas: [APD] },
  { id: "Q56", desc: "F6 SQL: se puede autorizar el propio ajuste (CHECK)", archivo: SQL8A, de: "CHECK (autorizado_por <> autor_id)", a: "CHECK (1=1)", pruebas: [APD] },
  { id: "Q57", desc: "F6 SQL: el historial de operaciones deja de ser solo-anexar", archivo: SQL8, de: "'REP_APPEND_ONLY: rep_aprobaciones no se modifica'", a: "'x: rep_aprobaciones no se modifica'", pruebas: [APD] },
  { id: "Q40", desc: "F6 protocolo: la aprobación no bloquea los viajes antes que la cabecera", archivo: AP, de: "await bloquearViajes(c, a.empresaId, candidatos);", a: "", pruebas: [APD] },
  { id: "Q43", desc: "protocolo: retirar viajes no bloquea los viajes antes que la cabecera", archivo: BO, de: "await bloquearViajes(c, a.empresaId, candidatos);                                   // viajes antes que la cabecera", a: "", pruebas: [APD] },
  { id: "Q44", desc: "protocolo: la economía no bloquea los viajes antes que la cabecera", archivo: EC, de: "await bloquearViajes(c, a.empresaId, candidatos);", a: "", pruebas: [APD] },
  { id: "Q45", desc: "protocolo: incorporar no bloquea los viajes antes que la cabecera", archivo: BO, de: "await bloquearViajes(c, a.empresaId, ids);   // protocolo común: los viajes (ids del cliente) se bloquean ANTES que la cabecera", a: "", pruebas: [APD] },
  { id: "Q47", desc: "protocolo: un viaje sin atribución fiscal es elegible", archivo: PV, de: "if (x === null) out.push", a: "if (false as boolean) out.push", pruebas: [APD] },
  { id: "Q48", desc: "protocolo: un viaje de otra entidad fiscal es elegible", archivo: PV, de: "else if (x !== e.entidadId)", a: "else if (false as boolean)", pruebas: [APD] },
  { id: "Q49", desc: "protocolo: crear no valida la atribución fiscal", archivo: BO, de: ", ...(await rechazosDeAtribucion(c, a.fiscal, { empresaId: a.empresaId, entidadId: e.entidadId, planIds: ids }))", a: "", pruebas: [APD] },
  { id: "Q58", desc: "protocolo: incorporar no valida la atribución fiscal", archivo: BO, de: ", ...(cab.entidadId === null ? [{ planId: ids[0], codigo: \"ATRIBUCION_PENDIENTE\", mensaje: \"El reporte no tiene entidad fiscal.\" }] : await rechazosDeAtribucion(c, a.fiscal, { empresaId: a.empresaId, entidadId: cab.entidadId, planIds: ids }))", a: "", pruebas: [APD] },
  // --- REP-SEM-09: estado del módulo, proveedor fiscal fail-closed, PRELIMINAR, triggers concurrentes, helper compartido ---
  { id: "R01", desc: "protocolo: sin proveedor fiscal se OMITE la atribución", archivo: `${L}/protocolo-viajes.ts`, de: "  if (!fiscal) return ids.map(", a: "  if (!fiscal) return []; ids.map(", pruebas: [APD] },
  { id: "R02", desc: "protocolo: sin proveedor fiscal se opera igual (estado del módulo)", archivo: `${L}/protocolo-viajes.ts`, de: 'if (!fiscal) return "No hay proveedor fiscal', a: 'if (!fiscal) return null; if (false) return "No hay proveedor fiscal', pruebas: [APD] },
  { id: "R03", desc: "protocolo: el estado del módulo no se exige HABILITADO", archivo: `${L}/protocolo-viajes.ts`, de: 'if (estado === "HABILITADO") return null;', a: "return null;", pruebas: [JM1] },
  { id: "R04", desc: "protocolo: la operación no corre dentro del helper compartido", archivo: `${L}/protocolo-viajes.ts`, de: "if (!conTx) return local(cuerpo);", a: "return local(cuerpo);", pruebas: [JM] },
  { id: "R05", desc: "aprobación: «verificada» sin comprobar la integridad", archivo: `${L}/aprobacion.ts`, de: 'return r.ok && r.revision.estado === "APROBADO" && r.revision.aprobacion?.integridad === "COINCIDE";', a: "return r.ok;", pruebas: [APD] },
  { id: "R06", desc: "Excel: un aprobado sin verificar deja de ser PRELIMINAR", archivo: `${L}/exportacion-excel.ts`, de: '  else if (d.aprobacionVerificada !== true) motivos.push("La huella o la integridad de la aprobación no pudo verificarse.");', a: "", pruebas: [`${L}/exportacion.test.ts`] },
  { id: "R07", desc: "SQL: el trigger de líneas lee el estado sin bloqueo", archivo: SQL8, de: "WHERE empresa_id = OLD.empresa_id AND id = OLD.reporte_id LOCK IN SHARE MODE;\n  IF v IN ('EN_REVISION','APROBADO') THEN", a: "WHERE empresa_id = OLD.empresa_id AND id = OLD.reporte_id;\n  IF v IN ('EN_REVISION','APROBADO') THEN", pruebas: [APD] },
  { id: "R08", desc: "SQL: el trigger de economía lee el estado sin bloqueo", archivo: SQL8, de: "AND l.id = OLD.linea_id LOCK IN SHARE MODE;\n  IF v IS NOT NULL AND v <> 'BORRADOR' THEN\n    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: la economia de un reporte que no es borrador no se modifica'", a: "AND l.id = OLD.linea_id;\n  IF v IS NOT NULL AND v <> 'BORRADOR' THEN\n    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: la economia de un reporte que no es borrador no se modifica'", pruebas: [APD] },
  { id: "R09", desc: "borradores: crear sin autorización fiscal viva sobre la entidad", archivo: BO, de: 'if (a.fiscal && !(await a.fiscal.autorizadoTx(c, a.empresaId, e.entidadId, a.usuarioId, "gestion")))', a: "if (false)", pruebas: [JM1] },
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
console.log(`\nMutaciones F2/F3/F4: ${informe.length - malas.length} correctas, ${malas.length} fallas`);
process.exitCode = malas.length ? 1 : 0;
