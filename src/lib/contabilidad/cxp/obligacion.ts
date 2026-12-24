/**
 * Escritor REAL de la obligación CxP (MIL-ACEL-11 §3; contrato docs/MIL-ACEL/MIL-ACEL-10-06). REUTILIZA el motor consolidado vía `postearHechoTx`.
 *  - Un hecho económico = un evento: la factura se contabiliza UNA vez; la recepción ya contabilizó el gasto, la obligación solo lo traslada de «recepciones por facturar» a proveedores.
 *  - Importes, fecha y moneda se LEEN de la factura en el servidor; nada viene del cliente salvo el id, el centro y la confirmación «sin recepción».
 *  - BLOQUEADO sin política aprobada: diferencia recepción↔factura (IVA, descuentos, parciales), varias líneas, retenciones ISR, moneda distinta de GTQ o desconocida.
 * Orden de bloqueos: factura → líneas de compra → empresa → entidad → B1 → atribución de la recepción → atribución de la obligación → reglas/roles → período → cuentas/asiento/evento → centro.
 */
import type { RowDataPacket } from "mysql2/promise";
import { type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { ErrorOperaciones, postearHechoTx } from "@/lib/contabilidad/operaciones/operaciones";
import { exigirSinGastoOperativoTx } from "@/lib/contabilidad/gastos-operativos/gastos-op-lab";
import { lineasDeFacturaTx, obligacionDeFacturaTx, ORIGEN_FACTURA_CXP, SQL_TIPOS_OBLIGACION } from "@/lib/contabilidad/operaciones/vinculos-compra";

const idv = (v: unknown, n: string) => { const x = Number(v); if (!Number.isSafeInteger(x) || x < 1) throw new ErrorOperaciones(`${n} inválido.`, "CAMPO_INVALIDO", 400); return x; };
const dec2 = (v: unknown) => { const s = String(v); if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new ErrorOperaciones("Importe no representable en 2 decimales.", "REDONDEO_NO_DEFINIDO"); const [a, b = ""] = s.split("."); return `${BigInt(a)}.${b.padEnd(2, "0")}`; };

const sumaCent = (a: unknown, b: unknown) => { const c = (v: unknown) => { const [e, f = ""] = dec2(v).split("."); return BigInt(e) * BigInt(100) + BigInt(f); }; const t = c(a) + c(b); return `${t / BigInt(100)}.${String(t % BigInt(100)).padStart(2, "0")}`; };

export async function contabilizarObligacionCxp(empresaId: number, ambito: AmbitoContable, d: { facturaId: unknown; centroId?: unknown; sinRecepcion?: unknown }) {
  return conTx(c => contabilizarObligacionCxpTx(c, empresaId, ambito, d));
}

/** Mismo escritor dentro de la transacción del llamador (compra al contado atómica, C05). */
export async function contabilizarObligacionCxpTx(c: import("mysql2/promise").PoolConnection, empresaId: number, ambito: AmbitoContable, d: { facturaId: unknown; centroId?: unknown; sinRecepcion?: unknown }) {
  const facturaId = idv(d.facturaId, "Factura"), centroId = d.centroId == null || d.centroId === "" ? null : idv(d.centroId, "Centro de costo");
  return (async () => {
    const [fs] = await c.query<RowDataPacket[]>("SELECT id, proveedor_id, serie_norm, numero_norm, estado_admin, total_documento, total_neto_pagar, iva_monto, isr_monto, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    const f = fs[0];
    const lineas = f ? await lineasDeFacturaTx(c, empresaId, { proveedorId: Number(f.proveedor_id), serieNorm: String(f.serie_norm), numeroNorm: String(f.numero_norm) }, true) : [];
    await exigirGestionTx(c, empresaId, ambito, "gestion");   // sin autorización no se revela el estado de la factura
    if (!f) throw new ErrorOperaciones("Factura no encontrada en esta entidad.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (f.estado_admin !== "REGISTRADA") throw new ErrorOperaciones("La factura está anulada: no genera obligación.", "FACTURA_ANULADA");
    await exigirSinGastoOperativoTx(c, empresaId, ambito.entidadId, facturaId);   // CIERRE-04: un solo reconocimiento económico frente a gastos operativos (bidireccional)
    // Moneda original controlada: sin moneda registrada o distinta de GTQ no se contabiliza ni se convierte.
    const [mo] = await c.query<RowDataPacket[]>("SELECT moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [empresaId, ambito.entidadId, facturaId]).catch(e => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[]] as unknown as [RowDataPacket[]]; throw e; });
    if (!mo.length) throw new ErrorOperaciones("La moneda original de la factura no está registrada: no se contabiliza.", "MONEDA_DESCONOCIDA");
    if (mo[0].moneda !== "GTQ") throw new ErrorOperaciones(`La factura está en ${mo[0].moneda}: no se convierten monedas sin tasa ni política aprobadas.`, "MONEDA_NO_SOPORTADA");
    const conRetencion = Number(f.isr_monto) > 0;   // el reconocimiento de la retención usa una regla SINTÉTICA (…_RET) que Contabilidad debe habilitar por entidad (decisión #7)
    if (conRetencion && dec2(f.total_documento) !== sumaCent(f.total_neto_pagar, f.isr_monto)) throw new ErrorOperaciones("El neto a pagar más la retención no iguala el total del documento.", "RETENCION_INCONSISTENTE");
    if (lineas.length > 1) throw new ErrorOperaciones("La factura referencia varias líneas de compra: el prorrateo no tiene política aprobada.", "MULTIPLES_LINEAS");
    const otra = await obligacionDeFacturaTx(c, empresaId, facturaId, false);
    let tipoEvento: string;
    if (lineas.length === 1) {
      const l = lineas[0];
      if (l.ent != null && Number(l.ent) !== ambito.entidadId) throw new ErrorOperaciones("La línea de compra pertenece a otra entidad.", "ENTIDAD_DISTINTA");
      // Protege contra un reverso concurrente de la recepción (misma fila que bloquea el reverso).
      const [rc] = await c.query<RowDataPacket[]>("SELECT entidad_id, evento_id FROM cont_op_atribuciones WHERE empresa_id=? AND tipo_evento='OP_COMPRA_RECEPCION' AND origen_tipo='COMPRA_LINEA' AND origen_id=? FOR UPDATE", [empresaId, l.id]);
      if (!rc.length || Number(rc[0].entidad_id) !== ambito.entidadId) throw new ErrorOperaciones("La recepción de la línea no está contabilizada en esta entidad: contabilízala antes que la obligación.", "RECEPCION_NO_CONTABILIZADA");
      const [rv] = await c.query<RowDataPacket[]>("SELECT id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND reverso_de_id=?", [empresaId, ambito.entidadId, rc[0].evento_id]);
      if (rv.length) throw new ErrorOperaciones("La recepción fue reversada: no hay gasto reconocido que trasladar.", "RECEPCION_REVERSADA");
      if (dec2(l.total) !== dec2(f.total_documento)) throw new ErrorOperaciones(`El total de la factura (${dec2(f.total_documento)}) difiere de la recepción (${dec2(l.total)}): IVA, descuentos o facturación parcial sin política aprobada.`, "DIFERENCIA_RECEPCION_FACTURA");
      tipoEvento = conRetencion ? "CXP_OBLIGACION_RET" : "CXP_OBLIGACION";
    } else {
      if (d.sinRecepcion !== true) throw new ErrorOperaciones("La factura no corresponde a ninguna recepción: confirma explícitamente que es un gasto o servicio sin recepción.", "SIN_RECEPCION_CONFIRMACION");
      tipoEvento = conRetencion ? "CXP_OBLIGACION_DIRECTA_RET" : "CXP_OBLIGACION_DIRECTA";
    }
    if (otra && otra.tipoEvento !== tipoEvento) throw new ErrorOperaciones("La factura ya tiene una obligación contabilizada con otra regla.", "OBLIGACION_OTRA_REGLA");
    return postearHechoTx(c, empresaId, ambito, { tipoEvento, origenTipo: ORIGEN_FACTURA_CXP, origenId: facturaId, centroId, confirmarEntidad: false,
      hecho: { fecha: String(f.fecha), importes: conRetencion ? { BRUTO: dec2(f.total_documento), NETO: dec2(f.total_neto_pagar), RETENCION: dec2(f.isr_monto) } : { MONTO: dec2(f.total_documento) }, entidadFuente: ambito.entidadId, referencia: `factura CxP ${facturaId}` } });
  })();
}

/** Facturas de la entidad con su situación contable (PENDIENTE / CONTABILIZADO / REVERSADO). Solo lectura, B1 de consulta. */
export async function listarObligacionesCxp(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [r] = await c.query<RowDataPacket[]>(`SELECT f.id, f.serie, f.numero, f.proveedor_id, f.estado_admin, f.total_documento, DATE_FORMAT(f.fecha_documento,'%Y-%m-%d') fecha, a.tipo_evento, a.evento_id,
        (SELECT COUNT(*) FROM cont_eventos r WHERE r.empresa_id=a.empresa_id AND r.entidad_id=a.entidad_id AND r.reverso_de_id=a.evento_id) rev
      FROM cxp_facturas f LEFT JOIN cont_op_atribuciones a ON a.empresa_id=f.empresa_id AND a.origen_tipo='CXP_FACTURA' AND a.origen_id=f.id AND a.tipo_evento IN (${SQL_TIPOS_OBLIGACION})
      WHERE f.empresa_id=? AND f.entidad_id=? ORDER BY f.id DESC LIMIT 200`, [empresaId, ambito.entidadId]);
    return r.map(x => ({ id: Number(x.id), documento: `${x.serie ? `${x.serie}-` : ""}${x.numero}`, proveedorId: Number(x.proveedor_id), estado: String(x.estado_admin), total: dec2(x.total_documento), fecha: String(x.fecha),
      situacion: !x.evento_id ? "PENDIENTE" : Number(x.rev) > 0 ? "REVERSADO" : "CONTABILIZADO", tipoEvento: x.tipo_evento == null ? null : String(x.tipo_evento), eventoId: x.evento_id == null ? null : Number(x.evento_id) }));
  });
}
