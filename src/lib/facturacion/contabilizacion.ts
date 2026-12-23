import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { bloquearAmbito, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { ConfiguracionContableInvalida, resolverCuentaPorRol, type RolContable } from "@/lib/contabilidad/cuentas-rol";
import { evaluarContabilizacionFactura, construirSnapshotFacturaEmitida, type CodigoBloqueoFactura, type FacturaContabilizable } from "@/lib/contabilidad/factura-emitida";
import { registrarEventoContableTx } from "@/lib/contabilidad/eventos";
import { esLaboratorioTx, reversarEventoTx, MotorContableError } from "@/lib/contabilidad/motor";
import { getPool, query } from "@/lib/db";
import type { ClasificacionLinea, CondicionPago } from "./lineas-factura";

/**
 * Facturación → motor contable (MIL-ACEL-06 §3). Adaptador de LABORATORIO: corre DENTRO de la transacción del llamador
 * (no abre transacciones, no llama proveedores, no certifica ni emite) y reutiliza el evaluador puro y la infraestructura
 * de eventos de factura existentes; no crea otro motor.
 *
 * UNA SOLA CONTABILIZACIÓN POR FACTURA: el evento FACTURA_EMITIDA tiene clave (tipo, factura). El hito contable es que la
 * factura esté Emitida Y con certificación FEL vigente (simulada en laboratorio); sea cual sea el paso que lo invoque
 * (emisión o certificación, en cualquier orden o con reintentos), el segundo intento devuelve el mismo evento
 * (`reutilizado: true`) y nunca genera otro asiento. La anulación se contabiliza con un único reverso vinculado.
 *
 * Orden de bloqueos: (documento sin bloqueo para conocer la entidad) → empresa → entidad → autorización fiscal → factura
 * → reglas/roles → período → cuentas/asiento/evento. Solo con la marca de laboratorio de la base; las cuentas y reglas
 * definitivas las aprueba Contabilidad.
 */
export type ActorContFactura = { empresaId: number; usuarioId: number; usuario: string };
export type CodigoBloqueoContFactura = CodigoBloqueoFactura | "SOLO_LABORATORIO" | "FACTURA_INEXISTENTE" | "SIN_EVENTO" | "FACTURA_NO_ANULADA";
export type ResultadoContFactura =
  | { estado: "CONTABILIZADA"; eventoId: number; asientoId: number; reutilizado: boolean }
  | { estado: "BLOQUEADA"; codigo: CodigoBloqueoContFactura; mensaje: string };
const bloqueada = (codigo: CodigoBloqueoContFactura, mensaje: string): ResultadoContFactura => ({ estado: "BLOQUEADA", codigo, mensaje });
const ROLES_VENTA: RolContable[] = ["CLIENTES", "VENTAS_SERVICIOS", "VENTAS_BIENES", "IVA_POR_PAGAR"];
const num = (v: unknown) => (v == null ? null : Number(v));

async function entidadDeFactura(conn: PoolConnection, empresaId: number, facturaId: number): Promise<number | null> {
  const [f] = await conn.query<RowDataPacket[]>("SELECT entidad_id FROM fact_facturas WHERE empresa_id=? AND id=?", [empresaId, facturaId]);
  return f[0]?.entidad_id == null ? null : Number(f[0].entidad_id);
}
async function entrar(conn: PoolConnection, actor: ActorContFactura, entidadId: number): Promise<AmbitoContable> {
  const ambito: AmbitoContable = { entidadId, usuarioId: actor.usuarioId, admin: false };
  await bloquearAmbito(conn, actor.empresaId, ambito, true);
  const permiso = await autorizarFiscalB1Tx(conn, { usuarioId: actor.usuarioId, empresaId: actor.empresaId, entidadId, accion: "gestion" });
  if (!permiso.permitido) throw new MotorContableError("El usuario no tiene autorización fiscal vigente para contabilizar en esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
  return ambito;
}

export async function contabilizarFacturaTx(conn: PoolConnection, actor: ActorContFactura, facturaId: number): Promise<ResultadoContFactura> {
  const entidadId = await entidadDeFactura(conn, actor.empresaId, facturaId);
  if (entidadId == null) return bloqueada(entidadId === null && (await existe(conn, actor.empresaId, facturaId)) ? "ENTIDAD_NO_ASIGNADA" : "FACTURA_INEXISTENTE", "Factura sin entidad contable o inexistente en esta empresa.");
  const ambito = await entrar(conn, actor, entidadId);
  return contabilizarFacturaBloqueadaTx(conn, actor, facturaId, entidadId, ambito);
}

/** ¿Opera el motor en laboratorio para esta factura? Devuelve su entidad contable (solo lectura, sin bloqueos) o null. Lo usan emisión y anulación para integrar la contabilización en SU transacción. */
export async function entidadContableDeLaboratorio(empresaId: number, facturaId: number): Promise<number | null> {
  try {
    const [m] = await query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM cont_motor_laboratorio");
    if (!Number(m?.n ?? 0)) return null;
  } catch (e) { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return null; throw e; }
  const f = await query<RowDataPacket[]>("SELECT entidad_id FROM fact_facturas WHERE empresa_id=? AND id=?", [empresaId, facturaId]);
  return f[0]?.entidad_id == null ? null : Number(f[0].entidad_id);
}
/** Bloqueos de empresa y entidad (primer eslabón del orden global); la autorización fiscal ya la toma el protocolo fiscal DESPUÉS. */
export async function bloquearAmbitoFactura(conn: PoolConnection, empresaId: number, usuarioId: number, entidadId: number): Promise<void> {
  await bloquearAmbito(conn, empresaId, { entidadId, usuarioId, admin: false }, true);
}
export const ambitoFactura = (usuarioId: number, entidadId: number): AmbitoContable => ({ entidadId, usuarioId, admin: false });

/** Núcleo: el llamador YA tiene los bloqueos de empresa/entidad y la autorización fiscal vigente (contabilizarFacturaTx o el protocolo fiscal de emisión). */
export async function contabilizarFacturaBloqueadaTx(conn: PoolConnection, actor: ActorContFactura, facturaId: number, entidadId: number, ambito: AmbitoContable): Promise<ResultadoContFactura> {
  if (!(await esLaboratorioTx(conn))) return bloqueada("SOLO_LABORATORIO", "La contabilización de facturas solo opera en laboratorio hasta que Contabilidad apruebe las reglas.");
  const [f] = await conn.query<RowDataPacket[]>(
    `SELECT estado_admin, entidad_id, moneda, condicion_pago, retencion_iva_pct, DATE_FORMAT(fecha_emision,'%Y-%m-%d') AS fecha, monto_total
       FROM fact_facturas WHERE empresa_id=? AND id=? FOR UPDATE`, [actor.empresaId, facturaId]);
  if (!f.length || Number(f[0].entidad_id) !== entidadId) return bloqueada("FACTURA_INEXISTENTE", "La factura cambió de entidad durante la operación.");
  const [lin] = await conn.query<RowDataPacket[]>("SELECT clasificacion, base_monto, iva_monto, total_linea FROM fact_factura_lineas WHERE factura_id=? ORDER BY orden", [facturaId]);
  const [cert] = await conn.query<RowDataPacket[]>(
    `SELECT autorizacion, DATE_FORMAT(fecha_certificacion,'%Y-%m-%dT%H:%i:%sZ') AS cuando FROM fel_documentos
      WHERE empresa_id=? AND factura_id=? AND tipo_documento='FACTURA' AND estado='CERTIFICADO' AND ambiente<>'PROD' ORDER BY id DESC LIMIT 1`, [actor.empresaId, facturaId]);
  const factura: FacturaContabilizable = {
    facturaId, empresaId: actor.empresaId, entidadId, estadoAdmin: String(f[0].estado_admin) as FacturaContabilizable["estadoAdmin"],
    certificacion: cert[0] ? { certificadaEn: String(cert[0].cuando), referencia: String(cert[0].autorizacion) } : null,
    moneda: String(f[0].moneda), condicionPago: (f[0].condicion_pago as CondicionPago | null) ?? null, retencionIvaPct: Number(f[0].retencion_iva_pct ?? 0),
    fechaEmision: f[0].fecha == null ? null : String(f[0].fecha), montoTotal: Number(f[0].monto_total),
    lineas: lin.map(l => ({ clasificacion: (l.clasificacion as ClasificacionLinea | null) ?? null, base: num(l.base_monto), iva: num(l.iva_monto), total: num(l.total_linea) })),
  };
  const configurados = new Set<RolContable>();
  const cuentas = new Map<RolContable, number>();
  for (const rol of ROLES_VENTA) {
    try { const c = await resolverCuentaPorRol({ empresaId: actor.empresaId, entidadId, rol }, conn); configurados.add(rol); cuentas.set(rol, c.id); }
    catch (e) { if (!(e instanceof ConfiguracionContableInvalida)) throw e; }
  }
  const ev = evaluarContabilizacionFactura(factura, configurados);
  if (ev.estado === "BLOQUEADA") return bloqueada(ev.codigo, ev.mensaje);
  const lineas = ev.renglones.map(r => ({ cuentaId: cuentas.get(r.rol)!, debe: r.lado === "DEBE" ? Number(r.monto) : 0, haber: r.lado === "HABER" ? Number(r.monto) : 0 }));
  const r = await registrarEventoContableTx(conn, actor.empresaId, actor.usuario, ambito, {
    facturaId, tipo: "FACTURA_EMITIDA",
    snapshot: construirSnapshotFacturaEmitida(facturaId, ev, ev.rolesRequeridos.map(rol => ({ rol, cuentaId: cuentas.get(rol)! }))),
    asiento: { numero: `FE-${facturaId}`, fecha: ev.fechaContable, glosa: `Factura emitida #${facturaId} (laboratorio, regla pendiente de Contabilidad)`, lineas },
  });
  return { estado: "CONTABILIZADA", ...r };
}
async function existe(conn: PoolConnection, empresaId: number, facturaId: number) {
  const [r] = await conn.query<RowDataPacket[]>("SELECT 1 FROM fact_facturas WHERE empresa_id=? AND id=?", [empresaId, facturaId]);
  return r.length > 0;
}

/** Anulación contable: UN reverso vinculado del evento de la factura (nunca borra ni edita el asiento original). Idempotente. */
export async function reversarFacturaTx(conn: PoolConnection, actor: ActorContFactura, facturaId: number, d: { fecha: string; motivo: string }): Promise<ResultadoContFactura> {
  const entidadId = await entidadDeFactura(conn, actor.empresaId, facturaId);
  if (entidadId == null) return bloqueada("FACTURA_INEXISTENTE", "Factura sin entidad contable o inexistente en esta empresa.");
  const ambito = await entrar(conn, actor, entidadId);
  return reversarFacturaBloqueadaTx(conn, actor, facturaId, entidadId, ambito, d);
}
export async function reversarFacturaBloqueadaTx(conn: PoolConnection, actor: ActorContFactura, facturaId: number, entidadId: number, ambito: AmbitoContable, d: { fecha: string; motivo: string }): Promise<ResultadoContFactura> {
  if (!(await esLaboratorioTx(conn))) return bloqueada("SOLO_LABORATORIO", "El reverso de facturas solo opera en laboratorio.");
  const [f] = await conn.query<RowDataPacket[]>("SELECT estado_admin FROM fact_facturas WHERE empresa_id=? AND id=? FOR UPDATE", [actor.empresaId, facturaId]);
  if (String(f[0]?.estado_admin) !== "Anulada") return bloqueada("FACTURA_NO_ANULADA", "Solo una factura anulada se revierte contablemente.");
  const [ev] = await conn.query<RowDataPacket[]>("SELECT id, asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND factura_id=? AND tipo_evento='FACTURA_EMITIDA' FOR UPDATE", [actor.empresaId, entidadId, facturaId]);
  if (!ev.length) return bloqueada("SIN_EVENTO", "La factura nunca se contabilizó: no hay nada que revertir.");
  const [ya] = await conn.query<RowDataPacket[]>("SELECT id, asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND tipo_evento='REVERSO' AND reverso_de_id=?", [actor.empresaId, entidadId, Number(ev[0].id)]);
  if (ya.length) return { estado: "CONTABILIZADA", eventoId: Number(ya[0].id), asientoId: Number(ya[0].asiento_id), reutilizado: true };
  // El reverso nunca puede ser anterior al asiento original: se usa la fecha pedida, o la del asiento si ésta es posterior.
  const [as] = await conn.query<RowDataPacket[]>("SELECT DATE_FORMAT(fecha,'%Y-%m-%d') AS f FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.empresaId, entidadId, Number(ev[0].asiento_id)]);
  const fechaOriginal = as[0]?.f == null ? d.fecha : String(as[0].f);
  const r = await reversarEventoTx(conn, actor.empresaId, actor.usuario, ambito, { eventoId: Number(ev[0].id), fecha: d.fecha < fechaOriginal ? fechaOriginal : d.fecha, motivo: d.motivo });
  return { estado: "CONTABILIZADA", eventoId: r.eventoId, asientoId: r.asientoId, reutilizado: r.reutilizado };
}

/**
 * Integración con la EMISIÓN (laboratorio): corre en la MISMA transacción que confirma el hecho local, sin llamadas externas.
 *  - factura certificada + reglas completas → un único evento/asiento (reintentos: el mismo);
 *  - factura sin certificar → NO_APLICA (la emisión continúa; no hay hecho fiscal que contabilizar);
 *  - cualquier otro bloqueo → la emisión se deshace por completo (nunca queda Emitida sin su partida en laboratorio).
 */
export type ResultadoEmisionContable = { ok: true; contabilizacion: { estado: "CONTABILIZADA" | "NO_APLICA"; eventoId?: number; asientoId?: number; motivo?: string } } | { ok: false; error: string; status: number };
export async function contabilizarAlEmitirTx(conn: PoolConnection, actor: ActorContFactura, facturaId: number, entidadId: number): Promise<ResultadoEmisionContable> {
  const r = await contabilizarFacturaBloqueadaTx(conn, actor, facturaId, entidadId, ambitoFactura(actor.usuarioId, entidadId));
  if (r.estado === "CONTABILIZADA") return { ok: true, contabilizacion: { estado: "CONTABILIZADA", eventoId: r.eventoId, asientoId: r.asientoId } };
  if (r.codigo === "FACTURA_NO_CERTIFICADA") return { ok: true, contabilizacion: { estado: "NO_APLICA", motivo: r.mensaje } };
  return { ok: false, error: `No se emitió: la partida contable de laboratorio no pudo generarse (${r.mensaje})`, status: 409 };
}
/** Integración con la ANULACIÓN: tras confirmarse la anulación fiscal, un único reverso vinculado en la misma transacción. Sin evento previo no hay nada que revertir. */
export async function revertirAlAnularTx(conn: PoolConnection, actor: ActorContFactura, facturaId: number, entidadId: number, d: { fecha: string; motivo: string }): Promise<{ ok: true; contabilizacion: { estado: "REVERTIDA" | "NO_APLICA"; eventoId?: number; asientoId?: number; motivo?: string } } | { ok: false; error: string; status: number }> {
  const r = await reversarFacturaBloqueadaTx(conn, actor, facturaId, entidadId, ambitoFactura(actor.usuarioId, entidadId), d);
  if (r.estado === "CONTABILIZADA") return { ok: true, contabilizacion: { estado: "REVERTIDA", eventoId: r.eventoId, asientoId: r.asientoId } };
  if (r.codigo === "SIN_EVENTO") return { ok: true, contabilizacion: { estado: "NO_APLICA", motivo: r.mensaje } };
  return { ok: false, error: `No se anuló: el reverso contable de laboratorio no pudo generarse (${r.mensaje})`, status: 409 };
}


/**
 * MIL-CONSOL-20 P0-A — REGULARIZACIÓN EXPLÍCITA (laboratorio): contabiliza una factura Emitida que se certificó DESPUÉS de emitirse (o cuya contabilización
 * quedó pendiente). Es una acción deliberada de un usuario con autorización fiscal vigente, nunca automática ni retroactiva por lote: reutiliza el mismo
 * adaptador (una sola contabilización por factura, el reintento devuelve el mismo evento). Sin certificación vigente queda BLOQUEADA y no escribe nada.
 */
export async function regularizarContabilizacionFactura(actor: ActorContFactura, facturaId: number): Promise<ResultadoContFactura> {
  for (let intento = 0; ; intento++) {
    const conn = await getPool().getConnection();
    let activo = false, limpio = false;
    try {
      await conn.beginTransaction(); activo = true;
      const r = await contabilizarFacturaTx(conn, actor, facturaId);
      if (r.estado === "CONTABILIZADA") { await conn.commit(); } else { await conn.rollback(); }
      activo = false; limpio = true;
      return r;
    } catch (e) {
      if (activo) { try { await conn.rollback(); limpio = true; } catch { /* descartar conexión */ } }
      const errno = (e as { errno?: number }).errno;
      if (limpio && intento < 7 && (errno === 1213 || errno === 1205 || errno === 1020)) { await new Promise(r => setTimeout(r, 10 + Math.floor(Math.random() * 40))); continue; }
      throw e;
    } finally { if (limpio) conn.release(); else conn.destroy(); }
  }
}
