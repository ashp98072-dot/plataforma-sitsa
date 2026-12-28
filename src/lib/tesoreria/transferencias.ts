import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { nombresUsuarios } from "@/lib/usuarios-nombres";
import { registrarAsientoTx } from "@/lib/contabilidad/asientos";
import { ErrorTes, ErroresTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";
import { ambitoC, usuario } from "./contabilizacion";
import { centavos } from "./desembolsos";

/**
 * MIL-CONSOL-03 G07 — TRANSFERENCIAS ENTRE CUENTAS PROPIAS (laboratorio; GTQ; misma empresa y entidad; sin multimoneda ni interempresa).
 * Flujo: SOLICITADA → AUTORIZADA (otra persona; CHECK en BD) → EJECUTADA (una sola partida Dr cuenta contable del banco destino / Cr cuenta contable del banco origen, en la MISMA transacción
 * que el cambio de estado: o todo o nada) → conciliación de AMBOS extremos (débito en el extracto del origen, crédito en el del destino) → REVERTIDA (partida espejo vinculada; no se revierte mientras
 * algún extremo siga conciliado). NO es ingreso ni egreso: el total contable de las cuentas bancarias involucradas no cambia, y no se tocan cuentas de resultados.
 * La partida usa el escritor de asientos existente (período abierto, cuentas activas, cuadre). La política contable definitiva sigue PENDIENTE de Contabilidad: el vínculo cuenta bancaria ↔ cuenta contable es el ya registrado en cont_cuentas_bancarias.
 * Bloqueos: empresa → entidad → cuentas bancarias (en orden de id) → líneas (en orden de id) → transferencia → asiento → bitácora. Idempotencia por clave + huella.
 */
export type EstadoTransferencia = "SOLICITADA" | "AUTORIZADA" | "EJECUTADA" | "REVERTIDA";
export type Transferencia = { id: number; cuentaOrigenId: number; cuentaDestinoId: number; monto: string; moneda: string; fecha: string; referencia: string; estado: EstadoTransferencia; solicitadoPor: number; autorizadoPor: number | null; ejecutadoPor: number | null;
  asientoId: number | null; asientoReversoId: number | null; motivoReverso: string | null; lineaOrigenId: number | null; lineaDestinoId: number | null; conciliacion: "NINGUNA" | "PARCIAL" | "COMPLETA"; version: number };
const SEL = "id, cuenta_origen_id, cuenta_destino_id, monto, moneda, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, referencia, estado, solicitado_por, autorizado_por, ejecutado_por, asiento_id, asiento_reverso_id, motivo_reverso, linea_origen_id, linea_destino_id, version";
const fila = (x: RowDataPacket): Transferencia => ({ id: Number(x.id), cuentaOrigenId: Number(x.cuenta_origen_id), cuentaDestinoId: Number(x.cuenta_destino_id), monto: String(x.monto), moneda: x.moneda, fecha: x.fecha, referencia: x.referencia, estado: x.estado,
  solicitadoPor: Number(x.solicitado_por), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por), ejecutadoPor: x.ejecutado_por == null ? null : Number(x.ejecutado_por), asientoId: x.asiento_id == null ? null : Number(x.asiento_id),
  asientoReversoId: x.asiento_reverso_id == null ? null : Number(x.asiento_reverso_id), motivoReverso: x.motivo_reverso ?? null, lineaOrigenId: x.linea_origen_id == null ? null : Number(x.linea_origen_id), lineaDestinoId: x.linea_destino_id == null ? null : Number(x.linea_destino_id),
  conciliacion: x.linea_origen_id != null && x.linea_destino_id != null ? "COMPLETA" : x.linea_origen_id != null || x.linea_destino_id != null ? "PARCIAL" : "NINGUNA", version: Number(x.version) });
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const fechaOk = (f: string) => /^\d{4}-\d{2}-\d{2}$/.test(f) && new Date(`${f}T00:00:00Z`).toISOString().slice(0, 10) === f;
const invalido = (t: Transferencia, accion: string) => new ErrorTes(`No se puede ${accion} una transferencia en estado ${t.estado}.`, 409, "TRANSFERENCIA_ESTADO_INVALIDO");
const cargar = async (c: PoolConnection, a: AmbitoTes, id: number) => { const [r] = await c.query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_transferencias_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, id]); if (!r.length) throw ErroresTes.noEncontrado("Transferencia"); return fila(r[0]); };
const leer = async (c: PoolConnection, a: AmbitoTes, id: number) => fila((await c.query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_transferencias_lab WHERE empresa_id=? AND entidad_id=? AND id=?`, [a.empresaId, a.entidadId, id]))[0][0]);
/** Cuentas bancarias del par, bloqueadas SIEMPRE en orden de id (dos transferencias cruzadas A→B y B→A no se interbloquean). */
async function bloquearCuentas(c: PoolConnection, a: AmbitoTes, o: number, d: number) {
  const r = await bloquear(c, "SELECT id, cuenta_id, moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id IN (?,?) ORDER BY id FOR UPDATE", [a.empresaId, a.entidadId, o, d]);
  if (r.length !== 2) throw new ErrorTes("Las dos cuentas bancarias deben existir y pertenecer a esta empresa y entidad.", 404, "CUENTA_NO_DISPONIBLE");
  const por = new Map(r.map(x => [Number(x.id), x]));
  for (const x of r) { if (Number(x.activa) !== 1) throw new ErrorTes("Una de las cuentas bancarias está inactiva.", 409, "CUENTA_INACTIVA"); if (x.moneda !== "GTQ") throw new ErrorTes("Solo se transfiere entre cuentas en GTQ (sin multimoneda).", 409, "MONEDA_NO_SOPORTADA"); }
  return { origen: Number(por.get(o)!.cuenta_id), destino: Number(por.get(d)!.cuenta_id) };
}

export async function solicitarTransferencia(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<{ transferencia: Transferencia; reutilizada: boolean }> {
  const o = entero(d.cuentaOrigenId, "Cuenta origen"), t = entero(d.cuentaDestinoId, "Cuenta destino"), fecha = String(d.fecha ?? "");
  if (o === t) throw new ErrorTes("El origen y el destino deben ser cuentas distintas.", 400, "CUENTAS_IGUALES");
  if (!fechaOk(fecha)) throw new ErrorTes("Fecha inválida.", 400, "CAMPO_INVALIDO");
  const monto = String(d.monto ?? ""); if (!/^\d{1,12}\.\d{2}$/.test(monto) || centavos(monto) <= 0) throw new ErrorTes("Monto inválido (dos decimales, mayor que cero).", 400, "CAMPO_INVALIDO");
  if (String(d.moneda ?? "") !== "GTQ") throw new ErrorTes("Solo GTQ: no hay reglas de multimoneda.", 400, "MONEDA_NO_SOPORTADA");
  const referencia = norm(texto(d.referencia, "Referencia", 120)!); if (referencia.length < 3) throw new ErrorTes("La referencia debe tener al menos 3 caracteres.", 400, "CAMPO_INVALIDO");
  const clave = texto(d.claveIdempotencia, "Clave de idempotencia", 64)!; if (!/^[A-Za-z0-9._:-]{8,64}$/.test(clave)) throw new ErrorTes("Clave de idempotencia inválida.", 400, "CAMPO_INVALIDO");
  const huella = hash([a.empresaId, a.entidadId, o, t, fecha, monto, referencia]);
  return conTxTes(a, actor, async c => {
    await bloquearCuentas(c, a, o, t);
    const [prev] = await c.query<RowDataPacket[]>("SELECT id, huella FROM tes_transferencias_lab WHERE empresa_id=? AND entidad_id=? AND clave_idempotencia=? FOR UPDATE", [a.empresaId, a.entidadId, clave]);
    if (prev.length) { if (prev[0].huella !== huella) throw new ErrorTes("La clave de idempotencia ya se usó con otro contenido.", 409, "CLAVE_REUTILIZADA"); return { transferencia: await leer(c, a, Number(prev[0].id)), reutilizada: true }; }
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO tes_transferencias_lab (empresa_id,entidad_id,cuenta_origen_id,cuenta_destino_id,monto,moneda,fecha,referencia,clave_idempotencia,huella,solicitado_por) VALUES (?,?,?,?,?,'GTQ',?,?,?,?,?)",
      [a.empresaId, a.entidadId, o, t, monto, fecha, referencia, clave, huella, actor.id]);
    const id = Number(r.insertId);
    await registrarEvento(c, a, actor, { objeto: "TRANSFERENCIA", objetoId: id, accion: "SOLICITAR", anterior: null, nuevo: "SOLICITADA", detalle: { origen: o, destino: t, monto, referencia } });
    return { transferencia: await leer(c, a, id), reutilizada: false };
  });
}

export async function autorizarTransferencia(a: AmbitoTes, actor: ActorTes, id: number): Promise<Transferencia> {
  const tid = entero(id, "Transferencia");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, tid).catch(() => null); if (!p) throw ErroresTes.noEncontrado("Transferencia");
    await bloquearCuentas(c, a, p.cuentaOrigenId, p.cuentaDestinoId);
    const t = await cargar(c, a, tid);
    if (t.estado !== "SOLICITADA") throw invalido(t, "autorizar");
    if (t.solicitadoPor === actor.id) throw new ErrorTes("Quien solicita la transferencia no puede autorizarla.", 403, "SEGREGACION");
    await c.execute("UPDATE tes_transferencias_lab SET estado='AUTORIZADA', autorizado_por=?, autorizado_en=NOW(), version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, a.empresaId, a.entidadId, tid]);
    await registrarEvento(c, a, actor, { objeto: "TRANSFERENCIA", objetoId: tid, accion: "AUTORIZAR", anterior: "SOLICITADA", nuevo: "AUTORIZADA", detalle: {} });
    return leer(c, a, tid);
  });
}

/** Ejecuta: UNA partida (Dr destino / Cr origen) + cambio de estado en la misma transacción. Cualquier fallo (período cerrado, cuenta inactiva…) deshace todo. */
export async function ejecutarTransferencia(a: AmbitoTes, actor: ActorTes, id: number): Promise<{ transferencia: Transferencia; reutilizada: boolean }> {
  const tid = entero(id, "Transferencia");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, tid).catch(() => null); if (!p) throw ErroresTes.noEncontrado("Transferencia");
    const cu = await bloquearCuentas(c, a, p.cuentaOrigenId, p.cuentaDestinoId);
    const t = await cargar(c, a, tid);
    if (t.estado === "EJECUTADA") return { transferencia: t, reutilizada: true };
    if (t.estado !== "AUTORIZADA") throw invalido(t, "ejecutar");
    if (cu.origen === cu.destino) throw new ErrorTes("Las dos cuentas bancarias apuntan a la misma cuenta contable: no hay movimiento que registrar (configuración a corregir por Contabilidad).", 409, "MISMA_CUENTA_CONTABLE");
    const importe = Number(t.monto);
    const asientoId = await registrarAsientoTx(c, a.empresaId, await usuario(c, actor), { numero: `TRF-LAB-${tid}`, fecha: t.fecha, glosa: `Transferencia entre cuentas propias #${tid}: ${t.referencia}`.slice(0, 500),
      lineas: [{ cuentaId: cu.destino, debe: importe, haber: 0 }, { cuentaId: cu.origen, debe: 0, haber: importe }] }, ambitoC(a, actor));
    await c.execute("UPDATE tes_transferencias_lab SET estado='EJECUTADA', ejecutado_por=?, ejecutado_en=NOW(), asiento_id=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, asientoId, a.empresaId, a.entidadId, tid]);
    await registrarEvento(c, a, actor, { objeto: "TRANSFERENCIA", objetoId: tid, accion: "EJECUTAR", anterior: "AUTORIZADA", nuevo: "EJECUTADA", detalle: { asientoId, monto: t.monto } });
    return { transferencia: await leer(c, a, tid), reutilizada: false };
  });
}

/** Concilia UN extremo con una línea del extracto de esa cuenta: el origen exige un débito (−monto); el destino, un crédito (+monto). */
export async function conciliarExtremo(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Transferencia> {
  const tid = entero(id, "Transferencia"), lineaId = entero(d.lineaId, "Línea del extracto"), extremo = String(d.extremo ?? "");
  if (extremo !== "ORIGEN" && extremo !== "DESTINO") throw new ErrorTes("Extremo inválido (ORIGEN o DESTINO).", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, tid).catch(() => null); if (!p) throw ErroresTes.noEncontrado("Transferencia");
    await bloquearCuentas(c, a, p.cuentaOrigenId, p.cuentaDestinoId);
    const lin = await bloquear(c, "SELECT id, cuenta_bancaria_id, monto, estado FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, lineaId]);
    const t = await cargar(c, a, tid);
    if (t.estado !== "EJECUTADA") throw invalido(t, "conciliar");
    const cuenta = extremo === "ORIGEN" ? t.cuentaOrigenId : t.cuentaDestinoId, actual = extremo === "ORIGEN" ? t.lineaOrigenId : t.lineaDestinoId;
    if (actual === lineaId) return t;
    if (actual != null) throw new ErrorTes("Ese extremo ya está conciliado con otra línea.", 409, "EXTREMO_YA_CONCILIADO");
    if (!lin.length || Number(lin[0].cuenta_bancaria_id) !== cuenta) throw new ErrorTes("La línea no pertenece a la cuenta bancaria de ese extremo.", 404, "LINEA_NO_DISPONIBLE");
    if (lin[0].estado !== "PENDIENTE") throw new ErrorTes("La línea del extracto ya está conciliada.", 409, "LINEA_CONCILIADA");
    const esperado = extremo === "ORIGEN" ? -centavos(t.monto) : centavos(t.monto);
    if (centavos(String(lin[0].monto)) !== esperado) throw new ErrorTes(`La línea debe ser ${extremo === "ORIGEN" ? "un débito" : "un crédito"} exactamente igual al monto de la transferencia.`, 409, "MONTO_DISTINTO");
    await c.execute("UPDATE tes_extracto_lineas SET estado='CONCILIADA' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, lineaId]);
    await c.execute(`UPDATE tes_transferencias_lab SET ${extremo === "ORIGEN" ? "linea_origen_id" : "linea_destino_id"}=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?`, [lineaId, a.empresaId, a.entidadId, tid]);
    await registrarEvento(c, a, actor, { objeto: "TRANSFERENCIA", objetoId: tid, accion: extremo === "ORIGEN" ? "CONCILIAR_ORIGEN" : "CONCILIAR_DESTINO", anterior: "EJECUTADA", nuevo: "EJECUTADA", detalle: { lineaId } });
    return leer(c, a, tid);
  });
}
export async function desconciliarExtremo(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Transferencia> {
  const tid = entero(id, "Transferencia"), extremo = String(d.extremo ?? ""), motivo = norm(texto(d.motivo, "Motivo", 300)!);
  if (extremo !== "ORIGEN" && extremo !== "DESTINO") throw new ErrorTes("Extremo inválido (ORIGEN o DESTINO).", 400, "CAMPO_INVALIDO");
  if (motivo.length < 5) throw new ErrorTes("El motivo debe tener al menos 5 caracteres.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, tid).catch(() => null); if (!p) throw ErroresTes.noEncontrado("Transferencia");
    await bloquearCuentas(c, a, p.cuentaOrigenId, p.cuentaDestinoId);
    const prev = extremo === "ORIGEN" ? p.lineaOrigenId : p.lineaDestinoId;
    if (prev) await bloquear(c, "SELECT id FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, prev]);
    const t = await cargar(c, a, tid), lineaId = extremo === "ORIGEN" ? t.lineaOrigenId : t.lineaDestinoId;
    if (lineaId == null) throw new ErrorTes("Ese extremo no está conciliado.", 409, "EXTREMO_SIN_CONCILIAR");
    await c.execute("UPDATE tes_transferencias_lab SET " + (extremo === "ORIGEN" ? "linea_origen_id" : "linea_destino_id") + "=NULL, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, tid]);
    await c.execute("UPDATE tes_extracto_lineas SET estado='PENDIENTE' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, lineaId]);
    await registrarEvento(c, a, actor, { objeto: "TRANSFERENCIA", objetoId: tid, accion: extremo === "ORIGEN" ? "DESCONCILIAR_ORIGEN" : "DESCONCILIAR_DESTINO", anterior: "EJECUTADA", nuevo: "EJECUTADA", detalle: { lineaId }, motivo });
    return leer(c, a, tid);
  });
}

/** Reversión vinculada: partida espejo (Dr origen / Cr destino). Rechazada si algún extremo sigue conciliado o si la transferencia no está ejecutada. */
export async function revertirTransferencia(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Transferencia> {
  const tid = entero(id, "Transferencia"), motivo = norm(texto(d.motivo, "Motivo", 300)!); if (motivo.length < 5) throw new ErrorTes("El motivo debe tener al menos 5 caracteres.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, tid).catch(() => null); if (!p) throw ErroresTes.noEncontrado("Transferencia");
    const cu = await bloquearCuentas(c, a, p.cuentaOrigenId, p.cuentaDestinoId);
    const t = await cargar(c, a, tid);
    if (t.estado !== "EJECUTADA") throw invalido(t, "revertir");
    if (t.lineaOrigenId != null || t.lineaDestinoId != null) throw new ErrorTes("Hay un extremo conciliado: desconcilia primero ambos extremos.", 409, "TRANSFERENCIA_CONCILIADA");
    const hoy = new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10), fecha = hoy > t.fecha ? hoy : t.fecha, importe = Number(t.monto);
    const rev = await registrarAsientoTx(c, a.empresaId, await usuario(c, actor), { numero: `TRF-LAB-${tid}-R`, fecha, glosa: `Reversión de la transferencia #${tid}: ${motivo}`.slice(0, 500),
      lineas: [{ cuentaId: cu.origen, debe: importe, haber: 0 }, { cuentaId: cu.destino, debe: 0, haber: importe }] }, ambitoC(a, actor));
    await c.execute("UPDATE tes_transferencias_lab SET estado='REVERTIDA', asiento_reverso_id=?, motivo_reverso=?, revertido_por=?, revertido_en=NOW(), version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [rev, motivo, actor.id, a.empresaId, a.entidadId, tid]);
    await registrarEvento(c, a, actor, { objeto: "TRANSFERENCIA", objetoId: tid, accion: "REVERTIR", anterior: "EJECUTADA", nuevo: "REVERTIDA", detalle: { asientoReversoId: rev }, motivo });
    return leer(c, a, tid);
  });
}

export async function listarTransferencias(a: AmbitoTes, f: { estado?: string; cuentaId?: number } = {}): Promise<Transferencia[]> {
  if (f.estado && !["SOLICITADA", "AUTORIZADA", "EJECUTADA", "REVERTIDA"].includes(f.estado)) throw new ErrorTes("Estado inválido.", 400, "CAMPO_INVALIDO");
  const w = ["empresa_id=?", "entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.estado) { w.push("estado=?"); p.push(f.estado); } if (f.cuentaId) { w.push("(cuenta_origen_id=? OR cuenta_destino_id=?)"); p.push(f.cuentaId, f.cuentaId); }
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_transferencias_lab WHERE ${w.join(" AND ")} ORDER BY id DESC LIMIT 500`, p);
  return r.map(fila);
}
export async function historialTransferencia(a: AmbitoTes, id: number) {
  const tid = entero(id, "Transferencia");
  const [r] = await getPool().query<RowDataPacket[]>("SELECT id, accion, estado_anterior anterior, estado_nuevo nuevo, usuario_id, motivo, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') en FROM tes_eventos WHERE empresa_id=? AND entidad_id=? AND objeto='TRANSFERENCIA' AND objeto_id=? ORDER BY id", [a.empresaId, a.entidadId, tid]);
  const nombres = await nombresUsuarios(getPool(), r.map(z => Number(z.usuario_id)));
  return r.map(x => ({ id: Number(x.id), accion: String(x.accion), anterior: x.anterior ?? null, nuevo: x.nuevo ?? null, usuarioId: Number(x.usuario_id), usuario: nombres.get(Number(x.usuario_id)) ?? null, motivo: x.motivo ?? null, en: String(x.en) }));
}
/** Saldo contable por cuenta bancaria (suma de su cuenta contable) + total del conjunto: una transferencia ejecutada NO cambia el total. */
export async function saldosCuentasPropias(a: AmbitoTes) {
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT b.id, b.banco, b.alias, b.moneda, COALESCE(SUM(d.debe-d.haber),0) saldo FROM cont_cuentas_bancarias b
       LEFT JOIN cont_asiento_detalle d ON d.empresa_id=b.empresa_id AND d.entidad_id=b.entidad_id AND d.cuenta_id=b.cuenta_id
      WHERE b.empresa_id=? AND b.entidad_id=? AND b.activa=1 GROUP BY b.id, b.banco, b.alias, b.moneda ORDER BY b.id`, [a.empresaId, a.entidadId]);
  const cuentas = r.map(x => ({ cuentaBancariaId: Number(x.id), banco: String(x.banco), alias: String(x.alias), moneda: String(x.moneda), saldoContable: Number(x.saldo).toFixed(2) }));
  return { cuentas, total: cuentas.filter(x => x.moneda === "GTQ").reduce((t, x) => t + Math.round(Number(x.saldoContable) * 100), 0) / 100 };
}
const celda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvTransferencias = (f: Transferencia[]) => ["# Transferencias entre cuentas propias (laboratorio)", "id,fecha,origen,destino,monto,moneda,referencia,estado,asiento,asiento_reverso,conciliacion",
  ...f.map(x => [x.id, x.fecha, x.cuentaOrigenId, x.cuentaDestinoId, x.monto, x.moneda, x.referencia, x.estado, x.asientoId ?? "", x.asientoReversoId ?? "", x.conciliacion].map(v => celda(String(v))).join(","))].join("\n");
