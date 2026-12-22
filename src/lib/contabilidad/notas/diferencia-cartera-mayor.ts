/**
 * MIL-CONSOL-02 P4 — Diferencia EXPLÍCITA entre el auxiliar de cartera (facturas emitidas con los efectos de NC/ND) y el Mayor de CLIENTES.
 * SOLO LECTURA: no ajusta, no asienta y no oculta nada. Mientras no exista una política aprobada (contrato-contabilizacion.ts), los efectos de las
 * notas afectan únicamente la cartera, por lo que la diferencia esperada es EXACTAMENTE el efecto neto de las notas activas. Cualquier otra
 * diferencia se reporta como RESIDUO_NO_EXPLICADO. Aislada por empresa y entidad; exige consulta B1 (mismo `lector` de la migración).
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "@/lib/contabilidad/migracion/importador";
import { ORIGEN_EFECTO_NOTA } from "@/lib/contabilidad/cxc/efectos-notas-lab";
import { SQL_COBRADO } from "@/lib/facturacion/cobrado";

export type EfectoNeto = { notaId: number; facturaId: number; efecto: string; monto: string; signoCartera: 1 | -1; conAsiento?: boolean };
export type DiferenciaCarteraMayor = {
  moneda: "GTQ"; auxiliarCartera: string; mayorClientes: string | null; diferencia: string | null; efectoNetoNotas: string; residuoNoExplicado: string | null;
  estado: "CONCILIADO" | "DIFERENCIA_POR_NOTAS_SIN_ASIENTO" | "RESIDUO_NO_EXPLICADO" | "SIN_CUENTA_CLIENTES";
  porEfecto: EfectoNeto[]; aviso: string;
};
const SIGNO: Record<string, 1 | -1> = { APLICAR_NC_CXC: -1, CARGAR_ND_CXC: 1, REVERTIR_NC_CXC: 1, REVERTIR_ND_CXC: -1 };

export const diferenciaCarteraMayor = (empresaId: number, ambito: AmbitoContable): Promise<DiferenciaCarteraMayor> => lector(empresaId, ambito, async c => {
  const [aux] = await c.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(f.monto_total
        - (SELECT COALESCE(SUM(monto),0) FROM ${SQL_COBRADO} WHERE empresa_id=f.empresa_id AND factura_id=f.id)
        - (SELECT COALESCE(SUM(monto),0) FROM fact_anticipo_aplicacion_lab WHERE empresa_id=f.empresa_id AND entidad_id=f.entidad_id AND factura_id=f.id AND reversado_en IS NULL)
        + (SELECT COALESCE(SUM(CASE efecto WHEN 'APLICAR_NC_CXC' THEN -monto WHEN 'CARGAR_ND_CXC' THEN monto WHEN 'REVERTIR_NC_CXC' THEN monto ELSE -monto END),0) FROM cxc_efectos_nota_lab WHERE empresa_id=f.empresa_id AND entidad_id=f.entidad_id AND factura_id=f.id)),0) saldo
     FROM fact_facturas f WHERE f.empresa_id=? AND f.entidad_id=? AND f.estado_admin='Emitida' AND f.moneda='GTQ'`, [empresaId, ambito.entidadId]);
  const [ef] = await c.query<RowDataPacket[]>("SELECT nota_id, factura_id, efecto, monto, efecto_id FROM cxc_efectos_nota_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id", [empresaId, ambito.entidadId]);
  // MIL-CONSOL-14: un efecto con asiento (perfil de contabilización de notas activo cuando se aplicó) YA está en el Mayor: no explica diferencia.
  // La reversión de un efecto asentado también está asentada (reversa del evento original); la de un efecto sin asiento no tiene asiento.
  const [ev] = await c.query<RowDataPacket[]>("SELECT DISTINCT origen_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND origen_tipo=?", [empresaId, ambito.entidadId, ORIGEN_EFECTO_NOTA]);
  const asentados = new Set(ev.map(r => Number(r.origen_id)));
  const original: Record<string, string> = { REVERTIR_NC_CXC: "APLICAR_NC_CXC", REVERTIR_ND_CXC: "CARGAR_ND_CXC" };
  const asentadoOrig = (e: RowDataPacket) => ef.some(o => Number(o.nota_id) === Number(e.nota_id) && String(o.efecto) === original[String(e.efecto)] && asentados.has(Number(o.efecto_id)));
  const porEfecto: EfectoNeto[] = ef.map(e => ({ notaId: Number(e.nota_id), facturaId: Number(e.factura_id), efecto: String(e.efecto), monto: new Decimal(String(e.monto)).toFixed(2), signoCartera: SIGNO[String(e.efecto)] ?? 1,
    conAsiento: original[String(e.efecto)] ? asentadoOrig(e) : asentados.has(Number(e.efecto_id)) }));
  const neto = porEfecto.filter(e => !e.conAsiento).reduce((t, e) => t.plus(new Decimal(e.monto).mul(e.signoCartera)), new Decimal(0));
  const auxiliar = new Decimal(String(aux[0].saldo));
  const [cta] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol='CLIENTES' AND activa=1", [empresaId, ambito.entidadId]);
  const aviso = "Los efectos de notas NO generan asiento (política contable sin aprobar): la diferencia con el Mayor es esperada y NO se ajusta. Ver contrato-contabilizacion.ts.";
  if (cta.length !== 1) return { moneda: "GTQ", auxiliarCartera: auxiliar.toFixed(2), mayorClientes: null, diferencia: null, efectoNetoNotas: neto.toFixed(2), residuoNoExplicado: null, estado: "SIN_CUENTA_CLIENTES", porEfecto, aviso };
  const [m] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(debe-haber),0) s FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND cuenta_id=?", [empresaId, ambito.entidadId, Number(cta[0].cuenta_id)]);
  const mayor = new Decimal(String(m[0].s)), dif = auxiliar.minus(mayor), residuo = dif.minus(neto);
  const estado = !residuo.isZero() ? "RESIDUO_NO_EXPLICADO" : neto.isZero() ? "CONCILIADO" : "DIFERENCIA_POR_NOTAS_SIN_ASIENTO";
  return { moneda: "GTQ", auxiliarCartera: auxiliar.toFixed(2), mayorClientes: mayor.toFixed(2), diferencia: dif.toFixed(2), efectoNetoNotas: neto.toFixed(2), residuoNoExplicado: residuo.toFixed(2), estado, porEfecto, aviso };
});
