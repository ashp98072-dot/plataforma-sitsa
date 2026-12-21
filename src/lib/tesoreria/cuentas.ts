import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes, ErroresTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";

export type CuentaBancaria = { id: number; cuentaContableId: number; banco: string; alias: string; referencia: string | null; moneda: string; activa: boolean };
const fila = (r: RowDataPacket): CuentaBancaria => ({ id: Number(r.id), cuentaContableId: Number(r.cuenta_id), banco: String(r.banco), alias: String(r.alias),
  referencia: r.referencia == null ? null : String(r.referencia), moneda: String(r.moneda), activa: Number(r.activa) === 1 });

export async function listarCuentasBancarias(a: AmbitoTes): Promise<CuentaBancaria[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    "SELECT id, cuenta_id, banco, alias, referencia, moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? ORDER BY alias, id", [a.empresaId, a.entidadId]);
  return rows.map(fila);
}

export async function crearCuentaBancaria(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<CuentaBancaria> {
  const cuentaId = entero(d.cuentaContableId, "Cuenta contable");
  const banco = texto(d.banco, "Banco", 120)!, alias = texto(d.alias, "Alias", 120)!, referencia = texto(d.referencia, "Referencia", 60, false);
  const moneda = typeof d.moneda === "string" ? d.moneda.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(moneda)) throw new ErrorTes("Moneda inválida (código de 3 letras).", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const cuenta = await bloquear(c, "SELECT id, activa FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
    if (!cuenta.length) throw new ErrorTes("La cuenta contable no existe en esta entidad.", 404, "CUENTA_CONTABLE_INEXISTENTE");
    if (Number(cuenta[0].activa) !== 1) throw new ErrorTes("La cuenta contable está inactiva.", 409, "CUENTA_CONTABLE_INACTIVA");
    const dup = await bloquear(c, "SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND cuenta_id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
    if (dup.length) throw new ErrorTes("Esa cuenta contable ya está asociada a una cuenta bancaria.", 409, "CUENTA_BANCARIA_DUPLICADA");
    const [r] = await c.query<import("mysql2").ResultSetHeader[]>(
      "INSERT INTO cont_cuentas_bancarias (empresa_id, entidad_id, cuenta_id, banco, alias, referencia, moneda, activa) VALUES (?,?,?,?,?,?,?,1)",
      [a.empresaId, a.entidadId, cuentaId, banco, alias, referencia, moneda]) as unknown as [import("mysql2").ResultSetHeader];
    await registrarEvento(c, a, actor, { objeto: "CUENTA", objetoId: r.insertId, accion: "CREAR", nuevo: "ACTIVA", detalle: { banco, alias, moneda, cuentaContableId: cuentaId } });
    return { id: r.insertId, cuentaContableId: cuentaId, banco, alias, referencia, moneda, activa: true };
  });
}

/** La moneda y la cuenta contable NO se editan (cambiarlas alteraría movimientos y chequeras ya numeradas). */
export async function actualizarCuentaBancaria(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<CuentaBancaria> {
  const idc = entero(id, "Cuenta bancaria");
  if ("moneda" in d || "cuentaContableId" in d) throw new ErrorTes("La moneda y la cuenta contable no se pueden modificar.", 400, "CAMPO_INMUTABLE");
  return conTxTes(a, actor, async c => {
    const cur = await bloquear(c, "SELECT id, cuenta_id, banco, alias, referencia, moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, idc]);
    if (!cur.length) throw ErroresTes.noEncontrado("Cuenta bancaria");
    const antes = fila(cur[0]);
    const banco = "banco" in d ? texto(d.banco, "Banco", 120)! : antes.banco;
    const alias = "alias" in d ? texto(d.alias, "Alias", 120)! : antes.alias;
    const referencia = "referencia" in d ? texto(d.referencia, "Referencia", 60, false) : antes.referencia;
    let activa = antes.activa;
    if ("activa" in d) { if (typeof d.activa !== "boolean") throw new ErrorTes("Estado inválido.", 400, "CAMPO_INVALIDO"); activa = d.activa; }
    if (antes.activa && !activa) {
      const abiertas = await bloquear(c, "SELECT id FROM tes_chequeras WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado IN ('ACTIVA','SUSPENDIDA') FOR UPDATE", [a.empresaId, a.entidadId, idc]);
      if (abiertas.length) throw new ErrorTes("Cierra las chequeras activas o suspendidas antes de desactivar la cuenta.", 409, "CHEQUERAS_ABIERTAS");
      // MIL-CONSOL-10B (G01): una cuenta con compromisos abiertos no se desactiva (el historial financiero no se toca; solo se impide dejar operaciones a medias).
      const des = await bloquear(c, "SELECT id FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado IN ('BORRADOR','SOLICITADO','AUTORIZADO','EMITIDO') LIMIT 1 FOR UPDATE", [a.empresaId, a.entidadId, idc]);
      if (des.length) throw new ErrorTes("La cuenta tiene desembolsos sin liquidar o anular: termínalos antes de desactivarla.", 409, "DESEMBOLSOS_ABIERTOS");
      try {
        const tr = await bloquear(c, "SELECT id FROM tes_transitos_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado IN ('RECIBIDO','PREPARADO','CONFIRMADO') LIMIT 1 FOR UPDATE", [a.empresaId, a.entidadId, idc]);
        if (tr.length) throw new ErrorTes("La cuenta tiene tránsitos bancarios sin liquidar o revertir: termínalos antes de desactivarla.", 409, "TRANSITOS_ABIERTOS");
      } catch (e) { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e; }
    }
    await c.query("UPDATE cont_cuentas_bancarias SET banco=?, alias=?, referencia=?, activa=? WHERE empresa_id=? AND entidad_id=? AND id=?", [banco, alias, referencia, activa ? 1 : 0, a.empresaId, a.entidadId, idc]);
    await registrarEvento(c, a, actor, { objeto: "CUENTA", objetoId: idc, accion: activa === antes.activa ? "EDITAR" : activa ? "ACTIVAR" : "DESACTIVAR",
      anterior: antes.activa ? "ACTIVA" : "INACTIVA", nuevo: activa ? "ACTIVA" : "INACTIVA", detalle: { antes: { banco: antes.banco, alias: antes.alias, referencia: antes.referencia }, despues: { banco, alias, referencia } } });
    return { ...antes, banco, alias, referencia, activa };
  });
}
