/**
 * MIL-ACEL-CIERRE-09 P0-A/P0-B — Agregaciones COMPLETAS (sin LIMIT de pantalla) para las conciliaciones del cierre acreditable (SOLO LECTURA).
 * Los lectores paginados (`listarDocumentos` 100, `listarFdlLab` 200, `listarRetLab` 500) siguen existiendo para las pantallas; el cierre NO depende de ellos.
 * Todas las sumas son SQL exacto (centavos enteros) sobre los registros canónicos, con empresa, entidad y fecha de corte.
 * Fecha de corte: un movimiento posterior no altera una conciliación histórica cuando el saldo a la fecha es reconstruible por fechas de asiento
 * (retenciones, canecas, Mayor por rol). Cuando el registro canónico solo guarda el estado ACTUAL (fondos) y existe actividad posterior al corte,
 * el saldo histórico NO es reconstruible de forma fiable: se reporta `posterior` > 0 y el cierre acreditable de ese alcance se bloquea (no se inventa información).
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

const cents = (v: unknown): string => { const n = BigInt(String(v ?? "0").split(".")[0] || "0"); const neg = n < BigInt(0); const a = neg ? -n : n; return `${neg ? "-" : ""}${a / BigInt(100)}.${String(a % BigInt(100)).padStart(2, "0")}`; };
const dec = (v: unknown): string => { const s = String(v ?? "0"); const neg = s.startsWith("-"); const [i, f = ""] = s.replace("-", "").split("."); const c = BigInt(i || "0") * BigInt(100) + BigInt((f + "00").slice(0, 2)); return cents(neg ? -c : c); };

/** Saldo del Mayor (debe−haber o haber−debe) de la cuenta única del rol, a la fecha de corte inclusive. */
export async function mayorRolHastaTx(c: PoolConnection, empresaId: number, entidadId: number, rol: string, hasta: string, ladoHaber = false) {
  const [cta] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol=? AND activa=1", [empresaId, entidadId, rol]);
  if (cta.length !== 1) return { configurada: false as const, cuentas: cta.length, neto: "0.00", movimientos: 0, posterior: 0 };
  const expr = ladoHaber ? "d.haber-d.debe" : "d.debe-d.haber";
  const [s] = await c.query<RowDataPacket[]>(`SELECT CAST(COALESCE(SUM(CASE WHEN a.fecha<=? THEN ${expr} ELSE 0 END),0) AS CHAR) s, SUM(a.fecha<=?) n, SUM(a.fecha>?) p
      FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id AND a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.estado='Registrado' WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=?`, [hasta, hasta, hasta, empresaId, entidadId, Number(cta[0].cuenta_id)]);
  return { configurada: true as const, cuentas: 1, neto: dec(s[0].s), movimientos: Number(s[0].n ?? 0), posterior: Number(s[0].p ?? 0) };
}

/** Documentos de canecas contabilizados y vigentes a la fecha de corte: recepciones (costo de sus capas) y salidas (costo FIFO), sin límite de filas. */
export async function canecasContabilizadasTx(c: PoolConnection, empresaId: number, entidadId: number, hasta: string) {
  // «Vigente a la fecha»: atribuido a ESTA entidad, evento con asiento fechado ≤ corte y sin reverso fechado ≤ corte.
  const vigente = (tipo: string, origen: string) => `FROM cont_op_atribuciones at
      JOIN cont_eventos ev ON ev.empresa_id=at.empresa_id AND ev.id=at.evento_id AND ev.entidad_id=at.entidad_id
      JOIN cont_asientos a ON a.empresa_id=ev.empresa_id AND a.entidad_id=ev.entidad_id AND a.id=ev.asiento_id AND a.estado='Registrado' AND a.fecha<=?
     WHERE at.empresa_id=? AND at.entidad_id=? AND at.tipo_evento='${tipo}' AND at.origen_tipo='${origen}'
       AND NOT EXISTS (SELECT 1 FROM cont_eventos rv JOIN cont_asientos ra ON ra.empresa_id=rv.empresa_id AND ra.entidad_id=rv.entidad_id AND ra.id=rv.asiento_id AND ra.estado='Registrado' AND ra.fecha<=? WHERE rv.empresa_id=ev.empresa_id AND rv.entidad_id=ev.entidad_id AND rv.reverso_de_id=ev.id)`;
  // Ausencia ACREDITADA por consulta (no por error de esquema): sin atribuciones de canecas en esta entidad no hay nada que valorar y el módulo de canecas puede no estar instalado.
  // Si existen atribuciones, las tablas de capas/salidas son OBLIGATORIAS: su ausencia lanza el error de esquema y bloquea la acreditación.
  const [hay] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_op_atribuciones WHERE empresa_id=? AND entidad_id=? AND origen_tipo IN ('CANECA_RECEPCION','CANECA_SALIDA')", [empresaId, entidadId]);
  if (Number(hay[0].n) === 0) return { recepciones: "0.00", documentosRecepcion: 0, costo: "0.00", documentosSalida: 0 };
  const p = [hasta, empresaId, entidadId, hasta];
  const [r] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) n, CAST(COALESCE(SUM((SELECT SUM(k.costo_unitario_centavos*k.cantidad_inicial) FROM canecas_capas_costo k WHERE k.empresa_id=at.empresa_id AND k.recepcion_id=at.origen_id)),0) AS CHAR) cent ${vigente("OP_CANECA_RECEPCION", "CANECA_RECEPCION")}`, p);
  const [s] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) n, CAST(COALESCE(SUM((SELECT f.costo_centavos FROM canecas_salidas_fifo f WHERE f.empresa_id=at.empresa_id AND f.id=at.origen_id)),0) AS CHAR) cent ${vigente("OP_CANECA_VENTA_COSTO", "CANECA_SALIDA")}`, p);
  return { recepciones: cents(r[0].cent), documentosRecepcion: Number(r[0].n), costo: cents(s[0].cent), documentosSalida: Number(s[0].n) };
}

/** Retenciones asentadas vigentes a la fecha de corte (asiento ≤ corte y sin reverso ≤ corte), sin límite de filas. */
export async function retencionesAsentadasTx(c: PoolConnection, empresaId: number, entidadId: number, hasta: string) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) n, CAST(COALESCE(SUM(t.monto_retenido),0) AS CHAR) s
      FROM cont_retc_lab t JOIN cont_eventos ev ON ev.empresa_id=t.empresa_id AND ev.entidad_id=t.entidad_id AND ev.id=t.evento_id
      JOIN cont_asientos a ON a.empresa_id=ev.empresa_id AND a.entidad_id=ev.entidad_id AND a.id=ev.asiento_id AND a.estado='Registrado' AND a.fecha<=?
     WHERE t.empresa_id=? AND t.entidad_id=? AND t.asentada=1
       AND NOT EXISTS (SELECT 1 FROM cont_eventos rv JOIN cont_asientos ra ON ra.empresa_id=rv.empresa_id AND ra.entidad_id=rv.entidad_id AND ra.id=rv.asiento_id AND ra.estado='Registrado' AND ra.fecha<=? WHERE rv.empresa_id=ev.empresa_id AND rv.entidad_id=ev.entidad_id AND rv.reverso_de_id=ev.id)`, [hasta, empresaId, entidadId, hasta]);
  return { asentadasVigentes: dec(r[0].s), cantidad: Number(r[0].n) };
}

/** Fondos ANTICIPO: pendiente por liquidar (estado actual, sin límite de filas) y actividad POSTERIOR al corte (si existe, el saldo histórico no es reconstruible). */
export async function fondosPendientesTx(c: PoolConnection, empresaId: number, entidadId: number, hasta: string) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) total,
      CAST(COALESCE(SUM(CASE WHEN alternativa='ANTICIPO' AND estado IN ('ENTREGADO','LIQUIDACION_REVERSADA') THEN monto_entregado
                              WHEN alternativa='ANTICIPO' AND estado IN ('LIQUIDADO','LIQUIDADO_PENDIENTE_REINTEGRO') THEN GREATEST(monto_entregado-COALESCE(comprobado,0)-COALESCE(devuelto,0),0) ELSE 0 END),0) AS CHAR) pend
      FROM cont_fdl_lab WHERE empresa_id=? AND entidad_id=?`, [empresaId, entidadId]);
  // Actividad posterior: asientos registrados del fondo con fecha > corte O movimientos ADMINISTRATIVOS sin asiento (historial insert-only del fondo: respaldos, solicitudes, autorizaciones) registrados después del corte.
  const [p] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM cont_fdl_lab f
     WHERE f.empresa_id=? AND f.entidad_id=? AND (
       EXISTS (SELECT 1 FROM cont_asientos a WHERE a.empresa_id=f.empresa_id AND a.entidad_id=f.entidad_id AND a.estado='Registrado' AND a.fecha>? AND (a.id=f.entrega_asiento_id OR a.id=f.reint_pago_asiento_id
         OR a.id IN (SELECT e.asiento_id FROM cont_eventos e WHERE e.empresa_id=f.empresa_id AND e.entidad_id=f.entidad_id AND e.id IN (f.liq_evento_id, f.dev_evento_id, f.reint_evento_id))))
       OR EXISTS (SELECT 1 FROM cont_fdl_hist_lab h WHERE h.empresa_id=f.empresa_id AND h.entidad_id=f.entidad_id AND h.ref_tipo='FONDO' AND h.ref_id=f.id AND DATE(h.creado_en)>?))`, [empresaId, entidadId, hasta, hasta]);
  return { fondos: Number(r[0].total), pendientePorLiquidar: dec(r[0].pend), fondosConActividadPosterior: Number(p[0].n) };
}

/**
 * CIERRE-10 P0-B: movimientos ADMINISTRATIVOS (sin asiento) posteriores al corte que alteran el auxiliar actual de Cartera / Proveedores.
 * Los lectores de Cartera y Proveedores solo conservan el estado ACTUAL: si el auxiliar tuvo documentos o pagos fechados después del corte, el saldo a la fecha no se puede reconstruir
 * aunque el Mayor no tenga movimientos posteriores (p. ej. factura emitida o pago registrado sin asiento). Se cuentan además de los del Mayor.
 */
export async function movimientosAdministrativosPosterioresTx(c: PoolConnection, empresaId: number, entidadId: number, hasta: string, area: "CARTERA" | "PROVEEDORES") {
  const consultas = area === "CARTERA"
    ? ["SELECT COUNT(*) n FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND estado_admin='Emitida' AND fecha_emision>?", "SELECT COUNT(*) n FROM fact_cobros WHERE empresa_id=? AND entidad_id=? AND estado<>'ANULADO' AND fecha_cobro>?"]
    : ["SELECT COUNT(*) n FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND estado_admin<>'Anulada' AND fecha_documento>?", "SELECT COUNT(*) n FROM cxp_pagos WHERE empresa_id=? AND entidad_id=? AND estado='REGISTRADO' AND fecha_pago>?"];
  let n = 0;
  for (const q of consultas) { const [r] = await c.query<RowDataPacket[]>(q, [empresaId, entidadId, hasta]); n += Number(r[0].n); }
  return n;
}
