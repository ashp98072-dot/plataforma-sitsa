import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { bloquearAmbito, type AmbitoContable } from "./ambito";
import { ROLES_CONTABLES, resolverCuentaPorRol } from "./cuentas-rol";
import { ORIGEN_TIPO, ROLES_MOTOR, TIPO_GENERAL, claveEventoGeneral, type RolSnapshot } from "./evento-snapshot";
import { registrarEventoGeneralTx } from "./eventos";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { autorizarFiscalB1Tx, type AccionFiscalB1 } from "./autorizacion-fiscal-b1";

/**
 * Motor de contabilización automática (MIL-ACEL-04). Reutiliza el núcleo existente: roles (`resolverCuentaPorRol`), asiento (`registrarAsientoTx`: período abierto, cuentas
 * activas del ámbito, cuadre) y evento (`registrarEventoGeneralTx` sobre `cont_eventos`). NO abre transacciones: el módulo dueño de la operación económica abre UNA y llama aquí,
 * de modo que operación + evento + asiento + auditoría se confirman o se deshacen juntos (sin transacciones anidadas).
 * Reglas: versionadas por (entidad, tipo de evento). Una regla SINTETICA solo se usa con `laboratorio: true`; en producción exige una APROBADA por Contabilidad.
 * El libro mayor es de una sola moneda (GTQ): cualquier otra moneda se rechaza en lugar de contabilizarse mal.
 */
export class MotorContableError extends Error {
  constructor(message: string, readonly codigo: string, readonly status = 409) { super(message); }
}
export const MONEDA_LIBRO = "GTQ";
/**
 * ORDEN GLOBAL DE BLOQUEOS (todo escritor que use el motor debe respetarlo; invertirlo permite interbloqueos):
 *   1. filas del documento propio del módulo (desembolso, cuenta bancaria, chequera, política…)
 *   2. empresa y entidad (bloquearAmbito)
 *   3. autorización fiscal del actor (autorizarFiscalB1Tx bloquea usuarios, usuario_empresa, cont_entidades y cont_fiscal_asignaciones: va DESPUÉS de empresa→entidad;
 *      hacerlo antes invierte el orden de bloquearAmbito y produce interbloqueos reales, demostrados en motor-endurecimiento.db.test.ts)
 *   4. reglas y roles del motor
 *   5. control del libro y período (comprobarPeriodoAsiento)
 *   6. cuentas del asiento (por id ascendente) y escritura de asiento/evento
 */
export const ORDEN_BLOQUEOS = ["documento", "empresa_entidad", "autorizacion_fiscal", "reglas_roles", "control_periodo", "cuentas_asiento_evento"] as const;
export type EventoEconomico = { tipo: string; origen: { tipo: string; id: number }; fecha: string; moneda: string; importes: Record<string, string> };
export type ResultadoContabilizacion = { eventoId: number; asientoId: number; reutilizado: boolean; reglaId: number | null };
export type LineaRegla = { rol: string; lado: "DEBE" | "HABER"; concepto: string };
export type EstadoRegla = "SINTETICA" | "PROPUESTA" | "APROBADA" | "RETIRADA";

/** Autorización fiscal VIGENTE del actor, leída y bloqueada dentro de la transacción del llamador (sin caché, sin bypass de Admin). Falla cerrada. */
async function exigirAutorizacionTx(conn: PoolConnection, empresaId: number, ambito: AmbitoContable, accion: AccionFiscalB1) {
  const r = await autorizarFiscalB1Tx(conn, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion });
  if (!r.permitido) throw new MotorContableError("El usuario no tiene autorización fiscal vigente para contabilizar en esta entidad.", `SIN_AUTORIZACION_FISCAL`, 403);
}
/** El modo laboratorio lo decide la BASE (tabla cont_motor_laboratorio con su fila), nunca un parámetro, variable de entorno o bandera del llamador. */
export async function esLaboratorioTx(conn: PoolConnection): Promise<boolean> {
  try { const [r] = await conn.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM cont_motor_laboratorio"); return Number(r[0].n) > 0; }
  catch (e) { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return false; throw e; }
}

const importe = z.string().regex(/^\d{1,12}\.\d{2}$/);
const c100 = (m: string) => { const [e, f] = m.split("."); return BigInt(e) * BigInt(100) + BigInt(f); };
const nombre = (u: string) => u.trim().slice(0, 100) || "motor";

/** Alta de una versión NUEVA de regla (las versiones nunca se editan: triggers). Devuelve su id y número de versión. */
export async function definirReglaTx(conn: PoolConnection, empresaId: number, ambito: AmbitoContable, d: { tipo: string; moneda: string; estado: EstadoRegla; lineas: LineaRegla[] }) {
  const tipo = TIPO_GENERAL.parse(d.tipo); const moneda = z.string().regex(/^[A-Z]{3}$/).parse(d.moneda);
  if (!["SINTETICA", "PROPUESTA", "APROBADA"].includes(d.estado)) throw new MotorContableError("Estado de regla inválido para el alta.", "REGLA_INVALIDA", 400);
  if (d.lineas.length < 2 || d.lineas.length > 50) throw new MotorContableError("Una regla necesita entre 2 y 50 líneas.", "REGLA_INVALIDA", 400);
  if (!d.lineas.some(l => l.lado === "DEBE") || !d.lineas.some(l => l.lado === "HABER")) throw new MotorContableError("Una regla necesita al menos una línea al DEBE y una al HABER.", "REGLA_INVALIDA", 400);
  await bloquearAmbito(conn, empresaId, ambito, true);
  await exigirAutorizacionTx(conn, empresaId, ambito, "gestion");
  const [v] = await conn.query<RowDataPacket[]>("SELECT COALESCE(MAX(version),0) AS v FROM cont_reglas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? FOR UPDATE", [empresaId, ambito.entidadId, tipo]);
  const version = Number(v[0].v) + 1;
  const [r] = await conn.execute<ResultSetHeader>("INSERT INTO cont_reglas (empresa_id, entidad_id, tipo_evento, version, estado, moneda, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, tipo, version, d.estado, moneda, ambito.usuarioId]);
  let orden = 0;
  for (const l of d.lineas) await conn.execute("INSERT INTO cont_regla_lineas (empresa_id, entidad_id, regla_id, orden, rol, lado, concepto) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, r.insertId, ++orden, l.rol, l.lado, l.concepto]);
  return { reglaId: Number(r.insertId), version };
}
/** Transición de estado de una regla (p. ej. SINTETICA→APROBADA al aprobarla Contabilidad, o RETIRADA). Las líneas no cambian. */
export async function cambiarEstadoReglaTx(conn: PoolConnection, empresaId: number, ambito: AmbitoContable, reglaId: number, estado: EstadoRegla) {
  await bloquearAmbito(conn, empresaId, ambito, true);
  await exigirAutorizacionTx(conn, empresaId, ambito, estado === "APROBADA" ? "aprobacion" : "gestion");   // aprobar una regla exige la capacidad de aprobación, no solo la de gestión
  const [r] = await conn.execute<ResultSetHeader>("UPDATE cont_reglas SET estado=? WHERE empresa_id=? AND entidad_id=? AND id=?", [estado, empresaId, ambito.entidadId, reglaId]);
  if (r.affectedRows !== 1) throw new MotorContableError("Regla no encontrada en este ámbito.", "REGLA_INEXISTENTE", 404);
}
/** Configura un rol del motor en la ÚNICA fuente de roles (cont_cuentas_rol). La cuenta debe ser activa y del mismo ámbito (FK compuesta). */
export async function asignarRolMotorTx(conn: PoolConnection, empresaId: number, ambito: AmbitoContable, rol: (typeof ROLES_MOTOR)[number], cuentaId: number) {
  if (!(ROLES_MOTOR as readonly string[]).includes(rol)) throw new MotorContableError(`Rol contable desconocido: ${rol}.`, "ROL_DESCONOCIDO", 400);
  await bloquearAmbito(conn, empresaId, ambito, true);
  await exigirAutorizacionTx(conn, empresaId, ambito, "gestion");
  await conn.execute("INSERT INTO cont_cuentas_rol (empresa_id, entidad_id, rol, cuenta_id) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE cuenta_id=VALUES(cuenta_id), activa=1", [empresaId, ambito.entidadId, rol, cuentaId]);
}

async function resolverRol(conn: PoolConnection, empresaId: number, entidadId: number, rol: string) {
  if ((ROLES_CONTABLES as readonly string[]).includes(rol)) return (await resolverCuentaPorRol({ empresaId, entidadId, rol: rol as (typeof ROLES_CONTABLES)[number] }, conn)).id;
  if (!(ROLES_MOTOR as readonly string[]).includes(rol)) throw new MotorContableError(`Rol contable desconocido: ${rol}.`, "ROL_DESCONOCIDO");
  const [r] = await conn.query<RowDataPacket[]>(
    `SELECT c.id, c.activa, ro.activa AS rol_activo, e.activa AS entidad_activa FROM cont_cuentas_rol ro
     INNER JOIN cont_cuentas c ON c.empresa_id=ro.empresa_id AND c.entidad_id=ro.entidad_id AND c.id=ro.cuenta_id
     INNER JOIN cont_entidades e ON e.empresa_id=ro.empresa_id AND e.id=ro.entidad_id
     WHERE ro.empresa_id=? AND ro.entidad_id=? AND ro.rol=? FOR UPDATE`, [empresaId, entidadId, rol]);
  if (r.length !== 1 || Number(r[0].activa) !== 1 || Number(r[0].rol_activo) !== 1 || Number(r[0].entidad_activa) !== 1) throw new MotorContableError(`No hay una cuenta activa configurada para el rol ${rol} en esta entidad.`, "ROL_SIN_CUENTA");
  return Number(r[0].id);
}

/** Regla vigente = la versión más alta cuyo estado sea utilizable (APROBADA; SINTETICA solo en laboratorio). */
export async function reglaVigenteTx(conn: PoolConnection, empresaId: number, entidadId: number, tipo: string, laboratorio: boolean) {
  const estados = laboratorio ? ["APROBADA", "SINTETICA"] : ["APROBADA"];
  const [r] = await conn.query<RowDataPacket[]>(
    `SELECT id, version, estado, moneda FROM cont_reglas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND estado IN (${estados.map(() => "?").join(",")}) ORDER BY version DESC LIMIT 1 FOR UPDATE`, [empresaId, entidadId, tipo, ...estados]);
  if (!r.length) throw new MotorContableError(`No existe una regla ${laboratorio ? "aprobada ni sintética" : "APROBADA"} para ${tipo} en esta entidad.`, "REGLA_INEXISTENTE");
  const [l] = await conn.query<RowDataPacket[]>("SELECT rol, lado, concepto FROM cont_regla_lineas WHERE empresa_id=? AND entidad_id=? AND regla_id=? ORDER BY orden", [empresaId, entidadId, r[0].id]);
  return { id: Number(r[0].id), version: Number(r[0].version), estado: String(r[0].estado), moneda: String(r[0].moneda), lineas: l.map(x => ({ rol: String(x.rol), lado: x.lado as "DEBE" | "HABER", concepto: String(x.concepto) })) };
}

/** Contabiliza UN hecho económico exactamente una vez: reintentos con el mismo contenido devuelven el evento existente; con contenido distinto fallan. */
export async function contabilizarTx(conn: PoolConnection, empresaId: number, usuario: string, ambito: AmbitoContable, ev: EventoEconomico, opciones: { laboratorio?: boolean } = {}): Promise<ResultadoContabilizacion> {
  TIPO_GENERAL.parse(ev.tipo); ORIGEN_TIPO.parse(ev.origen.tipo);
  if (ev.moneda !== MONEDA_LIBRO) throw new MotorContableError(`El libro contable es de una sola moneda (${MONEDA_LIBRO}); no se contabiliza ${ev.moneda}.`, "MONEDA_NO_SOPORTADA");
  await bloquearAmbito(conn, empresaId, ambito, true);
  await exigirAutorizacionTx(conn, empresaId, ambito, "gestion");
  // Reintento: el hecho ya contabilizado se reconoce por su CONTENIDO ECONÓMICO (fecha, moneda, importes), no por la versión de regla: aprobar o retirar reglas después no rompe un reintento legítimo.
  const claveEv = claveEventoGeneral(ev.tipo, ev.origen.tipo, ev.origen.id);
  const [ya] = await conn.query<RowDataPacket[]>("SELECT id, asiento_id, regla_id, moneda, DATE_FORMAT(fecha_contable,'%Y-%m-%d') AS f, datos_snapshot FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND clave_evento=? FOR UPDATE", [empresaId, ambito.entidadId, claveEv]);
  if (ya.length) {
    const snap = typeof ya[0].datos_snapshot === "string" ? JSON.parse(ya[0].datos_snapshot) : ya[0].datos_snapshot;
    const guardados = new Map<string, string>((snap.importes as { concepto: string; monto: string }[]).map(x => [x.concepto, x.monto]));
    const mismos = ya[0].f === ev.fecha && ya[0].moneda === ev.moneda && guardados.size === Object.keys(ev.importes).length
      && Object.entries(ev.importes).every(([k, v]) => guardados.get(k) !== undefined && c100(guardados.get(k)!) === c100(importe.parse(v)));
    if (!mismos) throw new MotorContableError("Este hecho económico ya se contabilizó con contenido diferente.", "EVENTO_DISTINTO");
    return { eventoId: Number(ya[0].id), asientoId: Number(ya[0].asiento_id), reutilizado: true, reglaId: ya[0].regla_id == null ? null : Number(ya[0].regla_id) };
  }
  const laboratorio = !!opciones.laboratorio && await esLaboratorioTx(conn);   // la bandera solo SOLICITA laboratorio; la base decide
  const regla = await reglaVigenteTx(conn, empresaId, ambito.entidadId, ev.tipo, laboratorio);
  if (regla.moneda !== ev.moneda) throw new MotorContableError("La moneda del evento no coincide con la de la regla.", "MONEDA_DISTINTA");
  const montos = new Map<string, bigint>();
  for (const [k, v] of Object.entries(ev.importes)) montos.set(k, c100(importe.parse(v)));
  const lineas: { cuentaId: number; debe: number; haber: number }[] = [];
  const cuentas = new Map<string, number>();
  let debe = BigInt(0), haber = BigInt(0);
  for (const l of regla.lineas) {
    const m = montos.get(l.concepto);
    if (m === undefined || m <= BigInt(0)) throw new MotorContableError(`El evento no trae un importe positivo para ${l.concepto}.`, "IMPORTE_FALTANTE", 400);
    const cuentaId = cuentas.get(l.rol) ?? await resolverRol(conn, empresaId, ambito.entidadId, l.rol);
    cuentas.set(l.rol, cuentaId);
    const dec = Number(`${m / BigInt(100)}.${String(m % BigInt(100)).padStart(2, "0")}`);
    lineas.push(l.lado === "DEBE" ? { cuentaId, debe: dec, haber: 0 } : { cuentaId, debe: 0, haber: dec });
    if (l.lado === "DEBE") debe += m; else haber += m;
  }
  if (debe !== haber) throw new MotorContableError(`La regla v${regla.version} no cuadra para este evento (debe ${debe}, haber ${haber} en centavos).`, "PARTIDA_DESCUADRADA");
  const clave = claveEventoGeneral(ev.tipo, ev.origen.tipo, ev.origen.id);
  const numero = `MC-${createHash("sha256").update(`${empresaId}:${ambito.entidadId}:${clave}`).digest("hex").slice(0, 20).toUpperCase()}`;
  const r = await registrarEventoGeneralTx(conn, empresaId, nombre(usuario), ambito, {
    tipo: ev.tipo, origen: ev.origen, moneda: ev.moneda, reglaId: regla.id,
    snapshot: { version: 1, versionCalculo: `${ev.tipo}_V${regla.version}`.slice(0, 40), origen: ev.origen,
      cuentas: [...cuentas].map(([rol, cuentaId]) => ({ cuentaId, rol: rol as RolSnapshot })), importes: [...montos].sort(([a], [b]) => a.localeCompare(b)).map(([concepto, m]) => ({ concepto, monto: `${m / BigInt(100)}.${String(m % BigInt(100)).padStart(2, "0")}` })), impuestos: [] },
    asiento: { numero, fecha: ev.fecha, glosa: `${ev.tipo} ${ev.origen.tipo}#${ev.origen.id} (regla v${regla.version}, ${regla.estado})`, lineas },
  });
  return { ...r, reglaId: regla.id };
}

/** Contra-asiento vinculado: copia exacta de las líneas del asiento original con Debe/Haber invertidos, fechado en un período abierto. No toca el evento ni el asiento originales. Uno por evento. */
export async function reversarEventoTx(conn: PoolConnection, empresaId: number, usuario: string, ambito: AmbitoContable, d: { eventoId: number; fecha: string; motivo: string }): Promise<ResultadoContabilizacion> {
  const motivo = z.string().trim().min(3).max(300).safeParse(d.motivo);
  if (!motivo.success) throw new MotorContableError("El reverso exige un motivo (3 a 300 caracteres).", "MOTIVO_REQUERIDO", 400);
  await bloquearAmbito(conn, empresaId, ambito, true);
  await exigirAutorizacionTx(conn, empresaId, ambito, "gestion");
  const [o] = await conn.query<RowDataPacket[]>(
    "SELECT id, tipo_evento, asiento_id, factura_id, origen_tipo, origen_id, moneda, DATE_FORMAT(fecha_contable,'%Y-%m-%d') AS f FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, d.eventoId]);
  if (o.length !== 1) throw new MotorContableError("Evento no encontrado en este ámbito.", "EVENTO_INEXISTENTE", 404);
  const orig = o[0];
  if (orig.tipo_evento === "REVERSO") throw new MotorContableError("Un reverso no se revierte.", "REVERSO_INVALIDO");
  if (d.fecha < orig.f) throw new MotorContableError("La fecha del reverso no puede ser anterior a la del evento original.", "FECHA_INVALIDA", 400);
  const [det] = await conn.query<RowDataPacket[]>("SELECT cuenta_id, debe, haber FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id", [empresaId, ambito.entidadId, orig.asiento_id]);
  if (det.length < 2) throw new MotorContableError("El asiento original no tiene líneas.", "REVERSO_INVALIDO");
  const lineas = det.map(x => ({ cuentaId: Number(x.cuenta_id), debe: Number(x.haber), haber: Number(x.debe) }));
  const origenTipo = orig.origen_tipo ?? "FACTURA", origenId = Number(orig.origen_id ?? orig.factura_id);
  const total = det.reduce((s, x) => s + c100(String(x.debe)), BigInt(0));
  const numero = `MC-R-${createHash("sha256").update(`${empresaId}:${ambito.entidadId}:REVERSO:${orig.id}`).digest("hex").slice(0, 18).toUpperCase()}`;
  const r = await registrarEventoGeneralTx(conn, empresaId, nombre(usuario), ambito, {
    tipo: "REVERSO", origen: { tipo: origenTipo, id: origenId }, moneda: orig.moneda ?? MONEDA_LIBRO, reversoDeId: Number(orig.id),
    snapshot: { version: 1, versionCalculo: "REVERSO_V1", origen: { tipo: origenTipo, id: origenId }, cuentas: [], importes: [{ concepto: "TOTAL", monto: `${total / BigInt(100)}.${String(total % BigInt(100)).padStart(2, "0")}` }], impuestos: [] },
    asiento: { numero, fecha: d.fecha, glosa: `REVERSO del evento #${orig.id}: ${motivo.data}`.slice(0, 500), lineas },
  });
  if (!r.reutilizado) await registrarAuditoriaTx(conn, { empresaId, usuario: nombre(usuario), modulo: "contabilidad", accion: "motivo_reverso", detalle: `Evento #${r.eventoId} revierte #${orig.id}: ${motivo.data}`.slice(0, 500) });
  return { ...r, reglaId: null };
}
