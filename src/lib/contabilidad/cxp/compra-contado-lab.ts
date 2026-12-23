/**
 * MIL-ACEL-CIERRE-01 P0-D (C05, SOLO laboratorio): COMPRA AL CONTADO configurable.
 * NO hay escritor paralelo: se encadenan los escritores EXISTENTES — obligación (motor), desembolso/autorización/emisión (Tesorería) y pago vinculado (CxP) — en la conexión del llamador.
 *  1. PREPARAR (gestión B1): reserva el desembolso por transferencia con la cuenta autorizada de la configuración vigente y lo SOLICITA.            No mueve dinero ni asienta.
 *  2. AUTORIZAR: otra persona (regla de Tesorería: quien solicita no autoriza).                                                                    No mueve dinero ni asienta.
 *  3. EJECUTAR (una sola transacción): emitir la transferencia (asiento de Tesorería) + aplicar el pago a la factura (liquidación).                  Todo o nada.
 *  4. REVERTIR (otra persona con B1 de aprobación): anula el desembolso; Tesorería reversa el asiento y el pago vinculado.
 * La configuración (método + cuenta bancaria + tope opcional) es SINTÉTICA, la propone una persona y la activa OTRA; no hay cuentas ni políticas definitivas.
 * Protocolo de bloqueos: factura (id) → empresa → entidad → B1 → desembolso → obligación, igual que el pago a proveedores.
 */
import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { obligacionDeFacturaTx } from "@/lib/contabilidad/operaciones/vinculos-compra";
import { anularDesembolso, autorizarDesembolso, crearDesembolso, emitirTransferencia, solicitarDesembolso } from "@/lib/tesoreria/desembolsos";
import { obtenerAplicado } from "./aplicaciones";
import { pagarFacturasConDesembolsoCxpTx } from "./pago-tesoreria";
import { previsualizarFacturaTx, registrarFacturaNucleoTx, type EntradaFactura } from "./facturas";
import { contabilizarObligacionCxpTx } from "./obligacion";

export class ErrorContado extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorContado(m, c, s);
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const clave = (v: unknown) => { const t = String(v ?? "").trim(); if (!/^[A-Za-z0-9_-]{8,60}$/.test(t)) throw err("Clave de operación inválida (8 a 60 caracteres A-Z a-z 0-9 _ -).", "CLAVE_INVALIDA", 400); return t; };
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const A = (e: number, a: AmbitoContable) => ({ empresaId: e, entidadId: a.entidadId });
const U = (a: AmbitoContable) => ({ id: a.usuarioId });
const hist = (c: PoolConnection, e: number, ent: number, objeto: "CONFIG" | "OP", id: number, accion: string, u: number, detalle: string | null) => c.execute("INSERT INTO cxp_contado_hist_lab (empresa_id, entidad_id, objeto, objeto_id, accion, usuario_id, detalle) VALUES (?,?,?,?,?,?,?)", [e, ent, objeto, id, accion, u, detalle]);
const aud = (c: PoolConnection, e: number, a: AmbitoContable, accion: string, d: object) => registrarAuditoriaTx(c, { empresaId: e, usuario: String(a.usuarioId), modulo: "contabilidad", accion, detalle: JSON.stringify({ entidadId: a.entidadId, ...d }) });
const dosDec = (v: unknown) => new Decimal(String(v)).toFixed(2);

// ───────────── configuración sintética ─────────────
export async function proponerConfigContadoLab(empresaId: number, ambito: AmbitoContable, x: { metodo: unknown; cuentaBancariaId: unknown; montoMaximo?: unknown; motivo?: unknown }) {
  if (x.metodo !== "TRANSFERENCIA") throw err("Solo TRANSFERENCIA: el cheque requiere un flujo propio sin política definida.", "METODO_NO_SOPORTADO", 400);
  const cuenta = entero(x.cuentaBancariaId, "cuentaBancariaId");
  const max = x.montoMaximo == null || x.montoMaximo === "" ? null : dosDec(x.montoMaximo); if (max !== null && new Decimal(max).lte(0)) throw err("El tope debe ser positivo.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [b] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, cuenta]);
    if (!b[0] || Number(b[0].activa) !== 1) throw err("La cuenta bancaria no existe, está inactiva o es de otra entidad.", "CUENTA_NO_AUTORIZABLE", 404);
    const [r] = await c.execute("INSERT INTO cxp_contado_config_lab (empresa_id, entidad_id, metodo, cuenta_bancaria_id, monto_maximo, motivo, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, "TRANSFERENCIA", cuenta, max, String(x.motivo ?? "").slice(0, 300) || null, ambito.usuarioId]) as unknown as [{ insertId: number }];
    await hist(c, empresaId, ambito.entidadId, "CONFIG", Number(r.insertId), "PROPONER", ambito.usuarioId, JSON.stringify({ cuenta, max }));
    return { configId: Number(r.insertId), estado: "PROPUESTA" as const };
  });
}
export async function activarConfigContadoLab(empresaId: number, ambito: AmbitoContable, x: { configId: unknown }) {
  const id = entero(x.configId, "configId");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT estado, creado_por, cuenta_bancaria_id FROM cxp_contado_config_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw err("Configuración no encontrada en esta entidad.", "CONFIG_NO_ENCONTRADA", 404);
    if (r[0].estado === "VIGENTE") return { configId: id, estado: "VIGENTE" as const, repetido: true };
    if (r[0].estado !== "PROPUESTA") throw err("Solo una propuesta se activa.", "CONFIG_NO_ACTIVABLE");
    if (Number(r[0].creado_por) === ambito.usuarioId) throw err("La configuración la activa otra persona distinta de quien la propuso.", "AUTORIZACION_INDEPENDIENTE_REQUERIDA", 403);
    const [b] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, r[0].cuenta_bancaria_id]);
    if (!b[0] || Number(b[0].activa) !== 1) throw err("La cuenta bancaria ya no está activa.", "CUENTA_NO_AUTORIZABLE");
    const [prev] = await c.query<RowDataPacket[]>("SELECT id FROM cxp_contado_config_lab WHERE empresa_id=? AND entidad_id=? AND estado='VIGENTE' FOR UPDATE", [empresaId, ambito.entidadId]);
    for (const p of prev) { await c.execute("UPDATE cxp_contado_config_lab SET estado='REVOCADA', version=version+1 WHERE id=?", [p.id]); await hist(c, empresaId, ambito.entidadId, "CONFIG", Number(p.id), "REEMPLAZAR", ambito.usuarioId, `por ${id}`); }
    await c.execute("UPDATE cxp_contado_config_lab SET estado='VIGENTE', autorizado_por=?, activado_en=CURRENT_TIMESTAMP(3), version=version+1 WHERE id=?", [ambito.usuarioId, id]);
    await hist(c, empresaId, ambito.entidadId, "CONFIG", id, "ACTIVAR", ambito.usuarioId, null); await aud(c, empresaId, ambito, "contado_config_activar", { configId: id });
    return { configId: id, estado: "VIGENTE" as const, repetido: false };
  });
}
export async function revocarConfigContadoLab(empresaId: number, ambito: AmbitoContable, x: { configId: unknown; motivo: unknown }) {
  const id = entero(x.configId, "configId"), motivo = String(x.motivo ?? "").trim(); if (!motivo || motivo.length > 300) throw err("Indica el motivo (1 a 300 caracteres).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT estado FROM cxp_contado_config_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw err("Configuración no encontrada en esta entidad.", "CONFIG_NO_ENCONTRADA", 404);
    if (r[0].estado === "REVOCADA") return { configId: id, estado: "REVOCADA" as const, repetido: true };
    await c.execute("UPDATE cxp_contado_config_lab SET estado='REVOCADA', motivo=?, version=version+1 WHERE id=?", [motivo, id]);
    await hist(c, empresaId, ambito.entidadId, "CONFIG", id, "REVOCAR", ambito.usuarioId, motivo);
    return { configId: id, estado: "REVOCADA" as const, repetido: false };
  });
}
export async function listarContadoLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" }); if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    await labTx(c);
    const [cf] = await c.query<RowDataPacket[]>("SELECT id, estado, metodo, cuenta_bancaria_id, monto_maximo, creado_por, autorizado_por FROM cxp_contado_config_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 50", [empresaId, ambito.entidadId]);
    const [op] = await c.query<RowDataPacket[]>("SELECT id, factura_id, modo, desembolso_id, pago_id, monto, estado, version FROM cxp_contado_op_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200", [empresaId, ambito.entidadId]);
    return { configuraciones: cf.map(x => ({ id: Number(x.id), estado: String(x.estado), metodo: String(x.metodo), cuentaBancariaId: Number(x.cuenta_bancaria_id), montoMaximo: x.monto_maximo == null ? null : String(x.monto_maximo), creadoPor: Number(x.creado_por), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por) })),
      operaciones: op.map(x => ({ id: Number(x.id), facturaId: x.factura_id == null ? null : Number(x.factura_id), modo: String(x.modo), desembolsoId: Number(x.desembolso_id), pagoId: x.pago_id == null ? null : Number(x.pago_id), monto: String(x.monto), estado: String(x.estado), version: Number(x.version) })) };
  });
}

// ───────────── flujo ─────────────
/** Bloqueo canónico: la factura ANTES de empresa/entidad. */
const bloquearFactura = async (c: PoolConnection, e: number, ent: number, id: number) => {
  const [f] = await c.query<RowDataPacket[]>("SELECT id, proveedor_id, estado_admin, total_neto_pagar, serie, numero, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ent, id]);
  if (!f[0]) throw err("Factura no encontrada en esta entidad.", "FACTURA_NO_ENCONTRADA", 404); return f[0];
};
const cargarOp = async (c: PoolConnection, e: number, ent: number, id: number) => {
  const [o] = await c.query<RowDataPacket[]>("SELECT * FROM cxp_contado_op_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ent, id]);
  if (!o[0]) throw err("Operación de contado no encontrada en esta entidad.", "OPERACION_NO_ENCONTRADA", 404); return o[0];
};
const versionDesembolso = async (c: PoolConnection, e: number, ent: number, id: number) => { const [d] = await c.query<RowDataPacket[]>("SELECT version, estado FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ent, id]); return { version: Number(d[0].version), estado: String(d[0].estado) }; };

export async function prepararCompraContadoLab(empresaId: number, ambito: AmbitoContable, x: { facturaId: unknown; clave: unknown }) {
  const facturaId = entero(x.facturaId, "facturaId"), k = clave(x.clave);
  return conTx(async c => {
    const f = await bloquearFactura(c, empresaId, ambito.entidadId, facturaId);
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [prev] = await c.query<RowDataPacket[]>("SELECT id, clave, desembolso_id, estado FROM cxp_contado_op_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    if (prev[0]) { if (prev[0].clave === k) return { operacionId: Number(prev[0].id), desembolsoId: Number(prev[0].desembolso_id), estado: String(prev[0].estado), repetido: true }; throw err("La factura ya tiene una operación de contado.", "CONTADO_YA_PREPARADO"); }
    const [cf] = await c.query<RowDataPacket[]>("SELECT id, version, cuenta_bancaria_id, monto_maximo FROM cxp_contado_config_lab WHERE empresa_id=? AND entidad_id=? AND estado='VIGENTE' FOR UPDATE", [empresaId, ambito.entidadId]);
    if (!cf[0]) throw err("No hay configuración de contado vigente: sin ella no se prepara ninguna compra al contado.", "SIN_CONFIG_CONTADO");
    if (f.estado_admin !== "REGISTRADA") throw err("La factura está anulada.", "FACTURA_ANULADA");
    const [mo] = await c.query<RowDataPacket[]>("SELECT moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [empresaId, ambito.entidadId, facturaId]);
    if (!mo[0] || mo[0].moneda !== "GTQ") throw err("Solo GTQ con moneda original registrada: no hay política de conversión.", "MONEDA_NO_SOPORTADA");
    const ob = await obligacionDeFacturaTx(c, empresaId, facturaId, true); if (!ob?.vigente || ob.entidadId !== ambito.entidadId) throw err("La obligación no está contabilizada: contabilízala antes.", "OBLIGACION_NO_CONTABILIZADA");
    const monto = dosDec(f.total_neto_pagar), aplicado = (await obtenerAplicado(empresaId, ambito.entidadId, [facturaId], c)).get(facturaId) ?? "0.00";
    if (!new Decimal(aplicado).eq(0)) throw err("La factura ya tiene pagos aplicados: no es una compra al contado.", "FACTURA_CON_PAGOS");
    if (cf[0].monto_maximo != null && new Decimal(monto).gt(String(cf[0].monto_maximo))) throw err(`El importe (${monto}) excede el tope de la configuración (${cf[0].monto_maximo}).`, "CONTADO_EXCEDE_TOPE");
    const [pv] = await c.query<RowDataPacket[]>("SELECT nombre_comercial FROM compras_proveedores WHERE empresa_id=? AND id=?", [empresaId, f.proveedor_id]);
    const creado = await crearDesembolso(A(empresaId, ambito), U(ambito), { cuentaBancariaId: Number(cf[0].cuenta_bancaria_id), instrumento: "TRANSFERENCIA", moneda: "GTQ", monto, fechaDocumento: f.fecha, beneficiarioTipo: "PROVEEDOR", beneficiarioRef: Number(f.proveedor_id), beneficiarioNombre: String(pv[0]?.nombre_comercial ?? `Proveedor ${f.proveedor_id}`), concepto: `Compra al contado ${f.serie ? `${f.serie}-` : ""}${f.numero}`, claveIdempotencia: `contado-${k}` }, c);
    const d = await solicitarDesembolso(A(empresaId, ambito), U(ambito), creado.id, { version: creado.version }, c);
    const [r] = await c.execute("INSERT INTO cxp_contado_op_lab (empresa_id, entidad_id, factura_id, config_id, config_version, desembolso_id, monto, clave, preparado_por) VALUES (?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, facturaId, cf[0].id, cf[0].version, d.id, monto, k, ambito.usuarioId]) as unknown as [{ insertId: number }];
    await hist(c, empresaId, ambito.entidadId, "OP", Number(r.insertId), "PREPARAR", ambito.usuarioId, JSON.stringify({ desembolsoId: d.id, monto })); await aud(c, empresaId, ambito, "contado_preparar", { operacionId: Number(r.insertId), facturaId });
    return { operacionId: Number(r.insertId), desembolsoId: d.id, estado: "PREPARADA", monto, repetido: false };
  });
}

/**
 * PREPARAR con FACTURA NUEVA (criterio original de C05, factura + pago atómicos): la factura de proveedor AÚN NO existe. Se valida el documento con el cálculo del proveedor (IVA/ISR del escritor existente),
 * se reserva y solicita el desembolso por el neto a pagar y se guarda el documento propuesto. Nada se registra ni se asienta hasta la EJECUCIÓN, que crea factura, moneda, obligación, transferencia y pago en UNA transacción.
 */
export async function prepararCompraContadoNuevaLab(empresaId: number, ambito: AmbitoContable, x: { factura: unknown; centroId?: unknown; clave: unknown }) {
  const k = clave(x.clave), entrada = (x.factura && typeof x.factura === "object" ? x.factura : null) as EntradaFactura | null; if (!entrada) throw err("Faltan los datos de la factura.", "CAMPO_INVALIDO", 400);
  const centroId = x.centroId == null || x.centroId === "" ? null : entero(x.centroId, "centroId");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [prev] = await c.query<RowDataPacket[]>("SELECT id, desembolso_id, estado FROM cxp_contado_op_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, ambito.entidadId, k]);
    if (prev[0]) return { operacionId: Number(prev[0].id), desembolsoId: Number(prev[0].desembolso_id), estado: String(prev[0].estado), repetido: true };
    const [cf] = await c.query<RowDataPacket[]>("SELECT id, version, cuenta_bancaria_id, monto_maximo FROM cxp_contado_config_lab WHERE empresa_id=? AND entidad_id=? AND estado='VIGENTE' FOR UPDATE", [empresaId, ambito.entidadId]);
    if (!cf[0]) throw err("No hay configuración de contado vigente: sin ella no se prepara ninguna compra al contado.", "SIN_CONFIG_CONTADO");
    let calc; try { calc = await previsualizarFacturaTx(c, empresaId, ambito.entidadId, { ...entrada, ivaMonto: entrada.ivaMonto }); } catch (e) { throw err((e as Error).message, (e as { codigo?: string }).codigo ?? "FACTURA_INVALIDA", 400); }
    const monto = dosDec(calc.totalNetoPagar); if (new Decimal(monto).lte(0)) throw err("El neto a pagar debe ser positivo.", "CAMPO_INVALIDO", 400);
    if (cf[0].monto_maximo != null && new Decimal(monto).gt(String(cf[0].monto_maximo))) throw err(`El importe (${monto}) excede el tope de la configuración (${cf[0].monto_maximo}).`, "CONTADO_EXCEDE_TOPE");
    const proveedorId = entero(entrada.proveedorId, "proveedorId"), fecha = String(entrada.fechaDocumento ?? "");
    const creado = await crearDesembolso(A(empresaId, ambito), U(ambito), { cuentaBancariaId: Number(cf[0].cuenta_bancaria_id), instrumento: "TRANSFERENCIA", moneda: "GTQ", monto, fechaDocumento: fecha, beneficiarioTipo: "PROVEEDOR", beneficiarioRef: proveedorId, beneficiarioNombre: calc.proveedorNombre, concepto: `Compra al contado ${entrada.serie ? `${String(entrada.serie)}-` : ""}${String(entrada.numero ?? "")}`.slice(0, 200), claveIdempotencia: `cnu-${k}` } as never, c);
    const d = await solicitarDesembolso(A(empresaId, ambito), U(ambito), creado.id, { version: creado.version }, c);
    const datos = JSON.stringify({ entrada, centroId, sinRecepcion: true });
    const [r] = await c.execute("INSERT INTO cxp_contado_op_lab (empresa_id, entidad_id, factura_id, modo, datos_factura, config_id, config_version, desembolso_id, monto, clave, preparado_por) VALUES (?,?,NULL,'FACTURA_NUEVA',?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, datos, cf[0].id, cf[0].version, d.id, monto, k, ambito.usuarioId]) as unknown as [{ insertId: number }];
    await hist(c, empresaId, ambito.entidadId, "OP", Number(r.insertId), "PREPARAR", ambito.usuarioId, JSON.stringify({ desembolsoId: d.id, monto, modo: "FACTURA_NUEVA" })); await aud(c, empresaId, ambito, "contado_preparar_nueva", { operacionId: Number(r.insertId) });
    return { operacionId: Number(r.insertId), desembolsoId: d.id, estado: "PREPARADA", monto, repetido: false };
  });
}

export async function autorizarCompraContadoLab(empresaId: number, ambito: AmbitoContable, x: { operacionId: unknown }) {
  const id = entero(x.operacionId, "operacionId");
  return conTx(async c => {
    const o0 = await cargarOp(c, empresaId, ambito.entidadId, id); if (o0.factura_id != null) await bloquearFactura(c, empresaId, ambito.entidadId, Number(o0.factura_id));
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [lk] = await c.query<RowDataPacket[]>("SELECT estado, desembolso_id FROM cxp_contado_op_lab WHERE id=? FOR UPDATE", [id]);
    if (lk[0].estado === "AUTORIZADA") return { operacionId: id, estado: "AUTORIZADA" as const, repetido: true };
    if (lk[0].estado !== "PREPARADA") throw err(`La operación está ${lk[0].estado}.`, "ESTADO_INVALIDO");
    const d = await versionDesembolso(c, empresaId, ambito.entidadId, Number(lk[0].desembolso_id));
    await autorizarDesembolso(A(empresaId, ambito), U(ambito), Number(lk[0].desembolso_id), { version: d.version }, c);   // la regla de Tesorería impide que quien solicitó autorice
    await c.execute("UPDATE cxp_contado_op_lab SET estado='AUTORIZADA', autorizado_por=?, version=version+1 WHERE id=?", [ambito.usuarioId, id]);
    await hist(c, empresaId, ambito.entidadId, "OP", id, "AUTORIZAR", ambito.usuarioId, null);
    return { operacionId: id, estado: "AUTORIZADA" as const, repetido: false };
  });
}

/**
 * EJECUCIÓN ATÓMICA. FACTURA_EXISTENTE: emitir la transferencia y liquidar la factura. FACTURA_NUEVA: además REGISTRAR la factura, su moneda y su obligación contable — todo en UNA transacción (todo o nada).
 * Un reintento con la operación ya ejecutada devuelve la referencia PERSISTIDA; si el reintento trae OTRA referencia se rechaza (REFERENCIA_DISTINTA): nunca aparenta haberla actualizado.
 */
export async function ejecutarCompraContadoLab(empresaId: number, ambito: AmbitoContable, x: { operacionId: unknown; referenciaPago: unknown }) {
  const id = entero(x.operacionId, "operacionId"), ref = String(x.referenciaPago ?? "").trim(); if (!ref || ref.length > 120) throw err("Indica la referencia de la transferencia (1 a 120 caracteres).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    const o0 = await cargarOp(c, empresaId, ambito.entidadId, id); if (o0.factura_id != null) await bloquearFactura(c, empresaId, ambito.entidadId, Number(o0.factura_id));
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [lk] = await c.query<RowDataPacket[]>("SELECT * FROM cxp_contado_op_lab WHERE id=? FOR UPDATE", [id]); const o = lk[0];
    if (o.estado === "EJECUTADA") {
      const [dr] = await c.query<RowDataPacket[]>("SELECT referencia_pago FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, o.desembolso_id]); const persistida = String(dr[0]?.referencia_pago ?? "");
      if (persistida !== ref) throw err(`La operación ya fue ejecutada con la referencia «${persistida}»; la referencia enviada («${ref}») es distinta y NO se actualiza.`, "REFERENCIA_DISTINTA");
      return { operacionId: id, estado: "EJECUTADA" as const, pagoId: Number(o.pago_id), desembolsoId: Number(o.desembolso_id), facturaId: Number(o.factura_id), referenciaPago: persistida, repetido: true };
    }
    if (o.estado !== "AUTORIZADA") throw err(`La operación está ${o.estado}: solo una operación AUTORIZADA se ejecuta (preparar y autorizar no mueven dinero).`, "NO_AUTORIZADA");
    const [cf] = await c.query<RowDataPacket[]>("SELECT estado FROM cxp_contado_config_lab WHERE id=? FOR UPDATE", [o.config_id]);
    if (cf[0].estado !== "VIGENTE") throw err("La configuración con la que se preparó ya no está vigente.", "CONFIG_NO_VIGENTE");
    let facturaId = o.factura_id == null ? null : Number(o.factura_id);
    if (o.modo === "FACTURA_NUEVA") {
      const datos = typeof o.datos_factura === "string" ? JSON.parse(o.datos_factura) : o.datos_factura;
      const reg = await registrarFacturaNucleoTx(c, empresaId, ambito.entidadId, { id: ambito.usuarioId, username: String(ambito.usuarioId) }, datos.entrada as EntradaFactura); facturaId = reg.id;
      await c.execute("INSERT INTO cxp_factura_moneda_lab(empresa_id,entidad_id,factura_id,moneda,creado_por) VALUES(?,?,?,'GTQ',?)", [empresaId, ambito.entidadId, facturaId, ambito.usuarioId]);
      const [fn] = await c.query<RowDataPacket[]>("SELECT total_neto_pagar FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
      if (!new Decimal(String(fn[0].total_neto_pagar)).eq(String(o.monto))) throw err("El neto a pagar cambió desde la preparación (configuración fiscal del proveedor): se aborta todo.", "NETO_CAMBIO");
      await contabilizarObligacionCxpTx(c, empresaId, ambito, { facturaId, centroId: datos.centroId ?? undefined, sinRecepcion: true });
    }
    const d = await versionDesembolso(c, empresaId, ambito.entidadId, Number(o.desembolso_id));
    await emitirTransferencia(A(empresaId, ambito), U(ambito), Number(o.desembolso_id), { version: d.version, referenciaPago: ref }, c);
    const p = await pagarFacturasConDesembolsoCxpTx(c, empresaId, ambito, { desembolsoId: Number(o.desembolso_id), aplicaciones: [{ facturaId: Number(facturaId), monto: dosDec(o.monto) }], claveIdempotencia: `cpg-${id}-${String(o.clave).slice(0, 40)}` });
    await c.execute("UPDATE cxp_contado_op_lab SET estado='EJECUTADA', factura_id=?, pago_id=?, ejecutado_por=?, version=version+1 WHERE id=?", [facturaId, p.pagoId, ambito.usuarioId, id]);
    await hist(c, empresaId, ambito.entidadId, "OP", id, "EJECUTAR", ambito.usuarioId, JSON.stringify({ pagoId: p.pagoId, facturaId, ref })); await aud(c, empresaId, ambito, "contado_ejecutar", { operacionId: id, pagoId: p.pagoId, facturaId });
    return { operacionId: id, estado: "EJECUTADA" as const, pagoId: p.pagoId, desembolsoId: Number(o.desembolso_id), facturaId: Number(facturaId), referenciaPago: ref, repetido: false };
  });
}

/** Reverso AUTORIZADO: B1 de aprobación y una persona distinta de quien ejecutó. Tesorería reversa el asiento y el pago vinculado en el mismo acto. */
export async function revertirCompraContadoLab(empresaId: number, ambito: AmbitoContable, x: { operacionId: unknown; motivo: unknown }) {
  const id = entero(x.operacionId, "operacionId"), motivo = String(x.motivo ?? "").trim(); if (!motivo || motivo.length > 300) throw err("Indica el motivo (1 a 300 caracteres).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    const o0 = await cargarOp(c, empresaId, ambito.entidadId, id); if (o0.factura_id != null) await bloquearFactura(c, empresaId, ambito.entidadId, Number(o0.factura_id));
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [lk] = await c.query<RowDataPacket[]>("SELECT * FROM cxp_contado_op_lab WHERE id=? FOR UPDATE", [id]); const o = lk[0];
    if (o.estado === "REVERTIDA") return { operacionId: id, estado: "REVERTIDA" as const, repetido: true };
    if (o.estado !== "EJECUTADA") throw err(`La operación está ${o.estado}: solo una ejecutada se revierte.`, "ESTADO_INVALIDO");
    if (Number(o.ejecutado_por) === ambito.usuarioId) throw err("El reverso lo autoriza otra persona distinta de quien ejecutó.", "AUTORIZACION_INDEPENDIENTE_REQUERIDA", 403);
    const d = await versionDesembolso(c, empresaId, ambito.entidadId, Number(o.desembolso_id));
    await anularDesembolso(A(empresaId, ambito), U(ambito), Number(o.desembolso_id), { version: d.version, motivo }, c);
    await c.execute("UPDATE cxp_contado_op_lab SET estado='REVERTIDA', revertido_por=?, motivo_reverso=?, version=version+1 WHERE id=?", [ambito.usuarioId, motivo, id]);
    await hist(c, empresaId, ambito.entidadId, "OP", id, "REVERTIR", ambito.usuarioId, motivo); await aud(c, empresaId, ambito, "contado_revertir", { operacionId: id });
    return { operacionId: id, estado: "REVERTIDA" as const, repetido: false };
  });
}

/** Conciliación de solo lectura contra los auxiliares (factura, pago, desembolso) y el Mayor (asientos del evento de Tesorería). */
export async function conciliarCompraContadoLab(empresaId: number, ambito: AmbitoContable, operacionId: number) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" }); if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    await labTx(c);
    const o = await cargarOp(c, empresaId, ambito.entidadId, entero(operacionId, "operacionId"));
    const [f] = o.factura_id == null ? [[{ total_neto_pagar: o.monto }] as RowDataPacket[]] : await c.query<RowDataPacket[]>("SELECT total_neto_pagar FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, o.factura_id]);
    const [d] = await c.query<RowDataPacket[]>("SELECT estado, monto, cxp_pago_id FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, o.desembolso_id]);
    const [p] = o.pago_id == null ? [[] as RowDataPacket[]] : await c.query<RowDataPacket[]>("SELECT estado, monto_total FROM cxp_pagos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, o.pago_id]);
    const [ev] = await c.query<RowDataPacket[]>("SELECT e.id, e.tipo_evento, e.asiento_id, (SELECT ROUND(SUM(l.debe),2) FROM cont_asiento_detalle l WHERE l.asiento_id=e.asiento_id) debe, (SELECT ROUND(SUM(l.haber),2) FROM cont_asiento_detalle l WHERE l.asiento_id=e.asiento_id) haber FROM cont_eventos e WHERE e.empresa_id=? AND e.entidad_id=? AND e.origen_tipo='TES_DESEMBOLSO' AND e.origen_id=? ORDER BY e.id", [empresaId, ambito.entidadId, o.desembolso_id]);
    const aplicado = o.factura_id == null ? new Decimal(0) : new Decimal((await obtenerAplicado(empresaId, ambito.entidadId, [Number(o.factura_id)], c)).get(Number(o.factura_id)) ?? "0"), total = new Decimal(String(f[0].total_neto_pagar)), monto = new Decimal(String(o.monto));
    const asientosOk = ev.every(e => new Decimal(String(e.debe ?? 0)).eq(String(e.haber ?? 0)));
    const ejecutada = o.estado === "EJECUTADA", revertida = o.estado === "REVERTIDA";
    const conciliado = ejecutada
      ? d[0]?.estado === "EMITIDO" && Number(d[0].cxp_pago_id) === Number(o.pago_id) && p[0]?.estado !== "REVERSADO" && new Decimal(String(p[0].monto_total)).eq(monto) && aplicado.eq(monto) && total.minus(aplicado).eq(0) && ev.length >= 1 && ev.some(e => new Decimal(String(e.debe)).eq(monto)) && asientosOk
      : revertida ? d[0]?.estado === "ANULADO" && aplicado.eq(0) && asientosOk : aplicado.eq(0) && ev.length === 0;
    return { operacionId: Number(o.id), estado: String(o.estado), factura: { total: total.toFixed(2), aplicado: aplicado.toFixed(2), saldo: total.minus(aplicado).toFixed(2) }, desembolso: { estado: String(d[0]?.estado), monto: dosDec(d[0]?.monto ?? 0) }, pago: p[0] ? { estado: String(p[0].estado), monto: dosDec(p[0].monto_total) } : null,
      asientosTesoreria: ev.map(e => ({ evento: String(e.tipo_evento), asientoId: Number(e.asiento_id), debe: dosDec(e.debe ?? 0), haber: dosDec(e.haber ?? 0) })), conciliado };
  });
}
