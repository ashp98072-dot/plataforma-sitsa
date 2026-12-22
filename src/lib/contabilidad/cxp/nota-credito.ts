/**
 * Nota de crédito del proveedor (MIL-ACEL-11 §4; decisión de negocio #6 alternativa A, SOLO laboratorio): REDUCE la factura vinculada. No mueve dinero ni es un anticipo.
 *  - Un hecho económico = un evento (CXP_NOTA_CREDITO_DIRECTA: Dr Proveedores / Cr Gastos, espejo del gasto de la obligación directa).
 *  - BLOQUEADO sin política: obligación por recepción (contrapartida: ¿gasto, inventario o recepciones por facturar?), factura con retención (la retención cambia), moneda ≠ GTQ,
 *    nota posterior al pago (saldo a favor, decisión #6 B) y monto mayor al saldo.
 *  - Orden de bloqueos: factura → empresa → entidad → B1 → atribución de la obligación → atribución de la nota → reglas/período → cuentas/asiento/evento → centro.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { ErrorOperaciones, postearHechoTx } from "@/lib/contabilidad/operaciones/operaciones";
import { obligacionDeFacturaTx, ORIGEN_NOTA_CREDITO_CXP } from "@/lib/contabilidad/operaciones/vinculos-compra";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { desglosarNotaTx } from "@/lib/contabilidad/notas-reglas-fiscales-lab";
import { ErrorReglaFiscal } from "@/lib/contabilidad/reglas-fiscales-lab";
import { obtenerAplicado } from "./aplicaciones";
import { anticiposAplicadosLab } from "./anticipos-saldo-lab";
import { calcularSaldo } from "./saldo";

export const TIPO_NOTA_CREDITO = "CXP_NOTA_CREDITO_DIRECTA";
const idv = (v: unknown, n: string) => { const x = Number(v); if (!Number.isSafeInteger(x) || x < 1) throw new ErrorOperaciones(`${n} inválido.`, "CAMPO_INVALIDO", 400); return x; };
const monto2 = (v: unknown) => { const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : ""; if (!/^\d{1,12}(\.\d{1,2})?$/.test(s) || new Decimal(s).lte(0)) throw new ErrorOperaciones("Monto inválido (positivo, máximo 2 decimales).", "CAMPO_INVALIDO", 400); return new Decimal(s).toFixed(2); };
const norm = (v: string) => v.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
const txt = (v: unknown, n: string, min: number, max: number) => { const s = typeof v === "string" ? v.trim() : ""; if (s.length < min || s.length > max) throw new ErrorOperaciones(`${n} inválido (${min}-${max} caracteres).`, "CAMPO_INVALIDO", 400); return s; };

export async function registrarNotaCreditoCxp(empresaId: number, ambito: AmbitoContable, d: { facturaId: unknown; fecha: unknown; monto: unknown; serie?: unknown; numero: unknown; motivo: unknown; claveIdempotencia: unknown; centroId?: unknown }) {
  const facturaId = idv(d.facturaId, "Factura"), centroId = d.centroId == null || d.centroId === "" ? null : idv(d.centroId, "Centro de costo");
  const fecha = typeof d.fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.fecha) ? d.fecha : (() => { throw new ErrorOperaciones("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); })();
  const monto = monto2(d.monto), serie = typeof d.serie === "string" ? d.serie.trim().slice(0, 40) : "", numero = txt(d.numero, "Número de la nota", 1, 60), motivo = txt(d.motivo, "Motivo", 3, 500);
  const clave = txt(d.claveIdempotencia, "Clave de operación", 8, 64); if (!/^[A-Za-z0-9_-]{8,64}$/.test(clave)) throw new ErrorOperaciones("Clave de operación inválida.", "CAMPO_INVALIDO", 400);
  const huella = createHash("sha256").update(JSON.stringify([facturaId, fecha, monto, norm(serie), norm(numero), motivo, centroId])).digest("hex");
  return conTx(async c => {
    const [fs] = await c.query<RowDataPacket[]>("SELECT id, proveedor_id, estado_admin, total_neto_pagar, isr_monto, iva_monto, total_documento, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    await exigirGestionTx(c, empresaId, ambito, "gestion");   // sin autorización no se revela el estado de la factura
    // Ninguna lectura consistente antes del bloqueo de la factura: la instantánea REPEATABLE READ nace en la primera lectura no bloqueante y los créditos previos deben verse frescos.
    if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);   // lo decide la BASE, no una bandera
    const f = fs[0];
    if (!f) throw new ErrorOperaciones("Factura no encontrada en esta entidad.", "DOCUMENTO_NO_ENCONTRADO", 404);
    const [previa] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cxp_nota_credito_lab WHERE empresa_id=? AND entidad_id=? AND clave=?", [empresaId, ambito.entidadId, clave]);
    if (previa.length) {
      if (previa[0].huella !== huella) throw new ErrorOperaciones("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA");
      return { notaId: Number(previa[0].id), repetido: true };
    }
    if (f.estado_admin !== "REGISTRADA") throw new ErrorOperaciones("La factura está anulada.", "FACTURA_ANULADA");
    const [mo] = await c.query<RowDataPacket[]>("SELECT moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [empresaId, ambito.entidadId, facturaId]);
    if (!mo.length) throw new ErrorOperaciones("La moneda original de la factura no está registrada.", "MONEDA_DESCONOCIDA");
    if (mo[0].moneda !== "GTQ") throw new ErrorOperaciones(`La factura está en ${mo[0].moneda}: sin tasa ni política de conversión.`, "MONEDA_NO_SOPORTADA");
    if (Number(f.isr_monto) > 0) throw new ErrorOperaciones("La factura tiene retención: una nota de crédito cambiaría la retención y no hay política aprobada.", "NC_FACTURA_CON_RETENCION");
    const ob = await obligacionDeFacturaTx(c, empresaId, facturaId, true);
    if (!ob?.vigente || ob.entidadId !== ambito.entidadId) throw new ErrorOperaciones("La obligación de la factura no está contabilizada: contabilízala antes de acreditarla.", "OBLIGACION_NO_CONTABILIZADA");
    if (ob.tipoEvento !== "CXP_OBLIGACION_DIRECTA") throw new ErrorOperaciones("Nota de crédito sobre una obligación por recepción: la contrapartida (gasto, inventario o recepciones por facturar) no tiene política aprobada (pregunta #13).", "NC_CONTRAPARTIDA_SIN_POLITICA");
    if (fecha < String(f.fecha)) throw new ErrorOperaciones("La nota no puede ser anterior a la factura.", "NC_FECHA_ANTERIOR_FACTURA");
    const pagado = (await obtenerAplicado(empresaId, ambito.entidadId, [facturaId], c)).get(facturaId) ?? "0.00";
    const creditos = (await anticiposAplicadosLab(c, empresaId, ambito.entidadId, [facturaId])).get(facturaId) ?? new Decimal(0);
    const saldo = calcularSaldo({ totalNetoPagar: String(f.total_neto_pagar) }, new Decimal(pagado).plus(creditos).toFixed(2));
    if (new Decimal(monto).gt(saldo)) throw new ErrorOperaciones(`La nota (Q${monto}) supera el saldo de la factura (Q${saldo}): acreditar más de lo pendiente genera saldo a favor, sin política aprobada (decisión #6 B).`, "NC_EXCEDE_SALDO");
    let notaId: number;
    try {
      const [r] = await c.execute<ResultSetHeader>("INSERT INTO cxp_nota_credito_lab (empresa_id, entidad_id, proveedor_id, factura_id, fecha, monto, moneda, serie, numero, serie_norm, numero_norm, motivo, clave, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [empresaId, ambito.entidadId, f.proveedor_id, facturaId, fecha, monto, "GTQ", serie, numero, norm(serie), norm(numero), motivo, clave, huella, ambito.usuarioId]);
      notaId = Number(r.insertId);
    } catch (e) { if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new ErrorOperaciones("Ya existe una nota de crédito con ese documento del proveedor.", "NC_DUPLICADA"); throw e; }
    // MIL-CONSOL-14 P0-B (A10/D13): con IVA de compras OBLIGATORIO la nota hereda la regla/versión de la factura original (desglose base/IVA con topes); sin regla de origen se bloquea y se revierte todo.
    try {
      await desglosarNotaTx(c, empresaId, ambito.entidadId, { tipoRegla: "IVA_COMPRAS", origenTipo: "CXP_FACTURA", origenId: facturaId, documentoTipo: "CXP_NOTA_CREDITO", documentoId: notaId, naturaleza: "ACREDITA", total: monto, totalOrigen: new Decimal(String(f.total_documento)).toFixed(2), ivaOrigen: new Decimal(String(f.iva_monto)).toFixed(2), usuarioId: ambito.usuarioId });
    } catch (x) { if (x instanceof ErrorReglaFiscal) throw new ErrorOperaciones(x.message, x.codigo, x.status); throw x; }
    const ev = await postearHechoTx(c, empresaId, ambito, { tipoEvento: TIPO_NOTA_CREDITO, origenTipo: ORIGEN_NOTA_CREDITO_CXP, origenId: notaId, centroId, confirmarEntidad: false,
      hecho: { fecha, importes: { MONTO: monto }, entidadFuente: ambito.entidadId, referencia: `nota de crédito CxP ${notaId} (factura ${facturaId})` } });
    const [u] = await c.query<RowDataPacket[]>("SELECT username FROM usuarios WHERE id=?", [ambito.usuarioId]);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(u[0]?.username ?? ambito.usuarioId), modulo: "contabilidad", accion: "cxp_nota_credito", detalle: JSON.stringify({ entidadId: ambito.entidadId, notaId, facturaId, monto, fecha, eventoId: ev.eventoId }) });
    return { notaId, repetido: false, eventoId: ev.eventoId, asientoId: ev.asientoId };
  });
}

export async function listarNotasCreditoCxp(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [r] = await c.query<RowDataPacket[]>("SELECT n.id, n.factura_id, n.proveedor_id, DATE_FORMAT(n.fecha,'%Y-%m-%d') fecha, n.monto, n.moneda, n.serie, n.numero, n.motivo, n.reversado_en IS NOT NULL reversada, f.serie fserie, f.numero fnumero FROM cxp_nota_credito_lab n JOIN cxp_facturas f ON f.empresa_id=n.empresa_id AND f.entidad_id=n.entidad_id AND f.id=n.factura_id WHERE n.empresa_id=? AND n.entidad_id=? ORDER BY n.id DESC LIMIT 200", [empresaId, ambito.entidadId]);
    return r.map(x => ({ id: Number(x.id), facturaId: Number(x.factura_id), factura: `${x.fserie ? `${x.fserie}-` : ""}${x.fnumero}`, proveedorId: Number(x.proveedor_id), fecha: String(x.fecha), monto: new Decimal(String(x.monto)).toFixed(2), moneda: String(x.moneda), documento: `${x.serie ? `${x.serie}-` : ""}${x.numero}`, motivo: String(x.motivo), reversada: Number(x.reversada) === 1 }));
  });
}
