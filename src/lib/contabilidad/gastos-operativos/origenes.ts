/**
 * MIL-ACEL-CIERRE-04 P0-B — Adaptadores de ORIGEN para gastos operativos (SOLO laboratorio). Validan contra las tablas operativas EXISTENTES (no contra una referencia escrita a mano):
 * el documento debe existir en la empresa, estar en un estado utilizable y su importe sale del propio documento. No crean módulos paralelos ni definen costeo.
 *   TMS      → tms_gastos_operativos (gasto activo) · tms_solicitudes_fondo (fondo Autorizada o Liquidada)
 *   FLOTA    → flota_servicios (servicio con costo)
 *   COMPRAS  → compras_requerimientos (requerimiento Autorizada)
 *   RECICLAJE / TARIMAS → mod_reciclaje_lotes y mod_tarimas_ordenes son esqueletos sin importe: CIERRE-05 P1-B agrega SOLO un documento económico mínimo (cont_gop_doc_modulo_lab) propuesto por una
 *   persona y AUTORIZADO por otra, del que sale el importe acreditado. Sin documento autorizado no hay origen; no se inventa costeo ni se acepta un monto escrito a mano.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

export type OrigenResuelto = { monto: string; fecha: string; descripcion: string; referencia: string };
export const ORIGENES_POR_MODULO: Record<string, readonly string[]> = { TMS: ["TMS_GASTO", "TMS_FONDO"], FLOTA: ["FLOTA_SERVICIO"], COMPRAS: ["COMPRAS_REQ"], RECICLAJE: ["RECICLAJE_LOTE"], TARIMAS: ["TARIMAS_ORDEN"], SINTETICO: ["SINTETICO"] };
export class ErrorOrigen extends Error { constructor(message: string, readonly codigo: string, readonly status = 409) { super(message); } }
const d2 = (v: unknown) => { const [a, b = ""] = String(v).split("."); return `${a}.${b.padEnd(2, "0").slice(0, 2)}`; };

export async function resolverOrigenTx(c: PoolConnection, empresaId: number, modulo: string, origenTipo: string, origenId: number | null): Promise<OrigenResuelto | null> {
  const permitidos = ORIGENES_POR_MODULO[modulo];
  if (!permitidos) throw new ErrorOrigen("Módulo desconocido.", "CAMPO_INVALIDO", 400);
  if (origenTipo === "SINTETICO") { if (modulo !== "SINTETICO") throw new ErrorOrigen(`El módulo ${modulo} exige un origen real (${permitidos.join(" | ") || "sin estructura operativa"}): el origen sintético solo se acepta en la configuración SINTETICO.`, "ORIGEN_REAL_REQUERIDO"); return null; }
  if (!permitidos.length) throw new ErrorOrigen(`El módulo ${modulo} no tiene estructura operativa con importe (limitación documentada): no se acepta un monto escrito a mano.`, "ORIGEN_SIN_ESTRUCTURA", 422);
  if (!permitidos.includes(origenTipo)) throw new ErrorOrigen(`El origen ${origenTipo} no corresponde al módulo ${modulo} (${permitidos.join(" | ")}).`, "ORIGEN_NO_PERMITIDO", 400);
  if (origenId == null) throw new ErrorOrigen("El identificador del documento de origen es obligatorio.", "CAMPO_INVALIDO", 400);
  const q = async (sql: string) => { const [r] = await c.query<RowDataPacket[]>(sql, [empresaId, origenId]); return r[0]; };
  const noExiste = () => new ErrorOrigen("El documento de origen no existe en esta empresa.", "ORIGEN_NO_ENCONTRADO", 404);
  switch (origenTipo) {
    case "TMS_GASTO": {
      const r = await q("SELECT CAST(monto AS CHAR) monto, DATE_FORMAT(COALESCE(fecha_viaje, fecha_solicitud),'%Y-%m-%d') fecha, categoria, descripcion, activo FROM tms_gastos_operativos WHERE empresa_id=? AND id=? LOCK IN SHARE MODE");
      if (!r) throw noExiste(); if (Number(r.activo) !== 1) throw new ErrorOrigen("El gasto de TMS está inactivo.", "ORIGEN_NO_VIGENTE");
      return { monto: d2(r.monto), fecha: String(r.fecha), descripcion: `TMS ${r.categoria}${r.descripcion ? ` — ${r.descripcion}` : ""}`.slice(0, 200), referencia: `TMS_GASTO ${origenId}` };
    }
    case "TMS_FONDO": {
      const r = await q("SELECT CAST(total AS CHAR) monto, DATE_FORMAT(fecha_requerimiento,'%Y-%m-%d') fecha, codigo, estado FROM tms_solicitudes_fondo WHERE empresa_id=? AND id=? LOCK IN SHARE MODE");
      if (!r) throw noExiste(); if (!["Autorizada", "Liquidada"].includes(String(r.estado))) throw new ErrorOrigen(`El fondo está ${r.estado}: solo uno autorizado o liquidado puede originar un gasto.`, "ORIGEN_NO_VIGENTE");
      return { monto: d2(r.monto), fecha: String(r.fecha), descripcion: `Fondo TMS ${r.codigo}`, referencia: `TMS_FONDO ${r.codigo}` };
    }
    case "FLOTA_SERVICIO": {
      const r = await q("SELECT CAST(costo AS CHAR) monto, DATE_FORMAT(fecha_servicio,'%Y-%m-%d') fecha, tipo FROM flota_servicios WHERE empresa_id=? AND id=? LOCK IN SHARE MODE");
      if (!r) throw noExiste(); if (Number(r.monto) <= 0) throw new ErrorOrigen("El servicio de flota no tiene costo registrado.", "ORIGEN_NO_VIGENTE");
      return { monto: d2(r.monto), fecha: String(r.fecha), descripcion: `Servicio de flota ${r.tipo}`.slice(0, 200), referencia: `FLOTA_SERVICIO ${origenId}` };
    }
    case "RECICLAJE_LOTE": case "TARIMAS_ORDEN": {
      const mod = origenTipo === "RECICLAJE_LOTE" ? "RECICLAJE" : "TARIMAS", tabla = origenTipo === "RECICLAJE_LOTE" ? "mod_reciclaje_lotes" : "mod_tarimas_ordenes";
      const o = await q(`SELECT codigo, DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM ${tabla} WHERE empresa_id=? AND id=? LOCK IN SHARE MODE`);
      if (!o) throw noExiste();
      const [dd] = await c.query<RowDataPacket[]>("SELECT CAST(monto AS CHAR) monto, concepto FROM cont_gop_doc_modulo_lab WHERE empresa_id=? AND modulo=? AND origen_id=? AND estado='AUTORIZADO' LOCK IN SHARE MODE", [empresaId, mod, origenId]);
      if (!dd[0]) throw new ErrorOrigen(`El ${origenTipo === "RECICLAJE_LOTE" ? "lote" : "la orden"} no tiene documento económico AUTORIZADO: el importe debe estar acreditado.`, "ORIGEN_NO_VIGENTE");
      return { monto: d2(dd[0].monto), fecha: String(o.fecha), descripcion: `${mod === "RECICLAJE" ? "Lote de reciclaje" : "Orden de tarimas"} ${o.codigo} — ${dd[0].concepto}`.slice(0, 200), referencia: `${origenTipo} ${o.codigo}` };
    }
    case "COMPRAS_REQ": {
      const r = await q("SELECT CAST(total AS CHAR) monto, DATE_FORMAT(fecha_requerimiento,'%Y-%m-%d') fecha, codigo, estado FROM compras_requerimientos WHERE empresa_id=? AND id=? LOCK IN SHARE MODE");
      if (!r) throw noExiste(); if (String(r.estado) !== "Autorizada") throw new ErrorOrigen(`El requerimiento está ${r.estado}: solo uno autorizado puede originar un gasto.`, "ORIGEN_NO_VIGENTE");
      if (Number(r.monto) <= 0) throw new ErrorOrigen("El requerimiento no tiene total.", "ORIGEN_NO_VIGENTE");
      return { monto: d2(r.monto), fecha: String(r.fecha), descripcion: `Requerimiento de compras ${r.codigo}`, referencia: `COMPRAS_REQ ${r.codigo}` };
    }
  }
  throw new ErrorOrigen("Origen no soportado.", "ORIGEN_NO_PERMITIDO", 400);
}
