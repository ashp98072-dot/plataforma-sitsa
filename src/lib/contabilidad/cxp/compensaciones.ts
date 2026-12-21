/**
 * CONTRATO PROPIETARIO DE CxP PARA COMPENSACIONES CxC/CxP (MIL-CONSOL-06 B, requisito E08). Laboratorio.
 *
 * CxP es dueño de este escritor; CxC (Codex) lo CONSUME dentro de SU transacción y NO crea otro escritor de compensación ni otro asiento.
 * Una compensación extingue, sin mover dinero ni crear desembolsos bancarios, un monto de facturas del proveedor contra una cuenta por cobrar del MISMO tercero.
 *
 * Contrato transaccional (el llamador ya abrió la transacción en la conexión `c`):
 *  1. ORDEN CANÓNICO DE BLOQUEOS (MIL-CONSOL-07 B; compatible sin cambios con los escritores CxP existentes y con E04 de CxC): (a) facturas CxP por id ascendente, (b) empresa → entidad (bloquearAmbito),
 *     (c) B1 del actor y del autorizador, (d) documentos CxC del llamador, (e) regla y roles del motor, (f) período y cuentas. En términos de recursos: documentos CxP < empresa/entidad < documentos CxC.
 *     El llamador NO debe tomar documentos CxC ni empresa/entidad antes de llamar: pasa `bloquearCxc` (callback) y E08 lo ejecuta en el punto (d), devolviendo el NIT leído bajo ese bloqueo.
 *     Con `clienteNit` directo (sin callback) el llamador debe garantizar que no sostiene documentos CxC. Tomar documentos CxC primero cruza con la emisión de CxC (empresa/entidad → factura) e interbloquea.
 *  2. IDENTIDAD DE LA CONTRAPARTE: el NIT del proveedor (compras_proveedores) debe coincidir con el NIT del cliente informado por el llamador (que lo leyó bajo su bloqueo);
 *     «CF», vacío o distinto → CONTRAPARTE_NO_VERIFICADA.
 *  3. SALDO DISPONIBLE: cada aplicación ≤ saldo de la factura (total − pagos − anticipos/notas − compensaciones vigentes); facturas vigentes, GTQ y con obligación contabilizada.
 *     El saldo del lado CxC lo valida el llamador; CxP solo responde por el suyo.
 *  4. AUTORIZACIÓN INDEPENDIENTE: `autorizadoPor` ≠ actor (también un CHECK en la base), con permiso de edición de CxP y autorización fiscal B1 de aprobación.
 *  5. IDEMPOTENCIA: clave + huella del contenido; el reintento devuelve la misma compensación; otra huella → CLAVE_REUTILIZADA.
 *  6. ASIENTO: lo escribe el MOTOR (evento COMPENSACION_CXC_CXP, origen COMPENSACION_CXP) con la regla vigente: Proveedores al Debe / Clientes al Haber. Sin regla aprobada o sintética
 *     → COMPENSACION_SIN_POLITICA y NO se escribe nada. La política definitiva es de Contabilidad.
 *  7. ROLLBACK CONJUNTO: todo ocurre en la conexión del llamador; si CxC falla después, su rollback deshace compensación, aplicaciones, evento y asiento.
 *  8. REVERSIÓN: `reversarCompensacionCxpTx` en la misma conexión; una sola vez; contra-asiento del motor; devuelve el saldo a las facturas.
 *  9. CONCILIACIÓN: la compensación reduce el saldo del auxiliar (anticiposAplicadosLab) y el Mayor de Proveedores en el mismo importe.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { bloquearAmbito, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { MotorContableError, contabilizarTx, esLaboratorioTx, reglaVigenteTx, reversarEventoTx } from "@/lib/contabilidad/motor";
import { obligacionDeFacturaTx } from "@/lib/contabilidad/operaciones/vinculos-compra";
import { exigirLab } from "@/lib/contabilidad/reportes/estados-lab";
import { obtenerAplicado } from "./aplicaciones";
import { anticiposAplicadosLab } from "./anticipos-saldo-lab";
import { ErrorCxp } from "./errores";
import { fechaIso, idPositivo, importe, textoOpcional } from "./validacion";

export const TIPO_EVENTO_COMPENSACION = "COMPENSACION_CXC_CXP";
export const ORIGEN_COMPENSACION = "COMPENSACION_CXP";
/** Regla que debe configurar Contabilidad (aquí solo se documenta; no se crea sola): PROVEEDORES al Debe, CLIENTES al Haber, concepto MONTO. */
export const REGLA_COMPENSACION_SUGERIDA = [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "CLIENTES", lado: "HABER", concepto: "MONTO" }] as const;

export type ContextoCompensacion = { empresaId: number; ambito: AmbitoContable; actor: { id: number; username: string } };
export type EntradaCompensacion = { proveedorId: unknown; clienteId: unknown; clienteNit?: unknown; /** Preferido: lo ejecuta E08 DESPUÉS de sus bloqueos (facturas CxP → empresa/entidad → B1) para que el llamador bloquee sus documentos CxC en el orden canónico y devuelva el NIT leído bajo ese bloqueo. */ bloquearCxc?: (c: PoolConnection) => Promise<{ clienteNit: unknown }>; referenciaCxc: unknown; fecha: unknown; aplicaciones: unknown; autorizadoPor?: unknown; /** Preferido (MIL-CONSOL-09): resuelve y consume una autorización persistida DESPUÉS de los bloqueos canónicos; el autorizador no viaja en la petición. */ resolverAutorizador?: (c: PoolConnection) => Promise<number>; clave: unknown };
export type ResultadoCompensacion = { id: number; eventoId: number | null; asientoId: number | null; monto: string; repetido: boolean };

const claveValida = (x: unknown) => { if (typeof x !== "string" || !/^[A-Za-z0-9_-]{16,80}$/.test(x)) throw new ErrorCxp("Clave inválida.", 400, "CLAVE_INVALIDA"); return x; };
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const normalizarNit = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
const SIN_NIT = new Set(["", "CF", "C/F", "CONSUMIDORFINAL"]);

function normalizarAplicaciones(v: unknown): { facturaId: number; monto: string }[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > 50) throw new ErrorCxp("Indica entre 1 y 50 facturas.", 400, "APLICACIONES_INVALIDAS");
  const vistos = new Set<number>();
  const r = v.map(a => { const o = a as { facturaId?: unknown; monto?: unknown }; const facturaId = idPositivo(o?.facturaId, "Factura"); if (vistos.has(facturaId)) throw new ErrorCxp("Factura repetida.", 400, "APLICACIONES_INVALIDAS"); vistos.add(facturaId); return { facturaId, monto: importe(o?.monto, "Monto") }; });
  return r.sort((a, b) => a.facturaId - b.facturaId);
}

/** Autorización independiente: otra persona, con permiso de edición de CxP y autorización fiscal B1 de aprobación en la entidad. Se llama DESPUÉS de bloquear empresa y entidad. */
async function exigirAutorizadorTx(c: PoolConnection, ctx: ContextoCompensacion, autorizadoPor: number) {
  if (autorizadoPor === ctx.actor.id) throw new ErrorCxp("La compensación la autoriza otra persona distinta de quien la prepara.", 403, "AUTORIZACION_INDEPENDIENTE");
  await validarAutorizadorTx(c, ctx.empresaId, ctx.ambito.entidadId, autorizadoPor);
}
/** Permiso de edición de CxP + autorización fiscal B1 de aprobación vigentes AHORA (se exige al crear y al ejecutar la autorización). Tras bloquear empresa/entidad. */
export async function validarAutorizadorTx(c: PoolConnection, empresaId: number, entidadId: number, autorizadoPor: number) {
  const [p] = await c.query<RowDataPacket[]>("SELECT puede_ver, puede_editar FROM usuario_modulo WHERE usuario_id=? AND empresa_id IS NULL AND modulo='cxp_pagos' FOR UPDATE", [autorizadoPor]);
  if (p.length !== 1 || Number(p[0].puede_ver) !== 1 || Number(p[0].puede_editar) !== 1) throw new ErrorCxp("Quien autoriza no tiene permiso de edición de CxP.", 403, "AUTORIZADOR_SIN_PERMISO");
  const f = await autorizarFiscalB1Tx(c, { usuarioId: autorizadoPor, empresaId, entidadId, accion: "aprobacion" });
  if (!f.permitido) throw new ErrorCxp("Quien autoriza no tiene autorización fiscal vigente.", 403, "AUTORIZADOR_SIN_B1");
}

export async function aplicarCompensacionCxpTx(c: PoolConnection, ctx: ContextoCompensacion, entrada: EntradaCompensacion): Promise<ResultadoCompensacion> {
  const { empresaId, ambito, actor } = ctx, entidad = ambito.entidadId;
  const proveedorId = idPositivo(entrada.proveedorId, "Proveedor"), clienteId = idPositivo(entrada.clienteId, "Cliente"), fecha = fechaIso(entrada.fecha, "Fecha");
  const referencia = textoOpcional(entrada.referenciaCxc, 120, "Referencia CxC"); if (referencia.length < 3) throw new ErrorCxp("La referencia del documento de CxC es obligatoria.", 400, "REFERENCIA_REQUERIDA");
  const clave = claveValida(entrada.clave);
  if (!entrada.resolverAutorizador) idPositivo(entrada.autorizadoPor, "Autorizador");
  const aplicaciones = normalizarAplicaciones(entrada.aplicaciones), ids = aplicaciones.map(a => a.facturaId);
  const total = aplicaciones.reduce((s, a) => s.plus(a.monto), new Decimal(0)).toFixed(2);
  // (b) facturas por id ascendente
  const [fs] = await c.query<RowDataPacket[]>(`SELECT id, proveedor_id, estado_admin, total_neto_pagar, serie, numero, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`, [empresaId, entidad, ...ids]);
  if (fs.length !== ids.length) throw new ErrorCxp("Alguna factura no existe en esta entidad.", 404, "FACTURA_NO_ENCONTRADA");
  // (c)-(d) empresa → entidad → B1 del actor y del autorizador
  await bloquearAmbito(c, empresaId, ambito, true);
  // MariaDB ≥ 11.6 (innodb_snapshot_isolation=ON): NINGUNA lectura consistente (sin FOR UPDATE) antes de ganar el bloqueo que serializa a los escritores; si no, la instantánea queda anterior al commit del
  // escritor previo y el FOR UPDATE posterior de cont_control_libro falla con errno 1020. Por eso la guarda de laboratorio (lectura simple) va DESPUÉS de empresa/entidad.
  await exigirLab(c);
  const fa = await autorizarFiscalB1Tx(c, { usuarioId: actor.id, empresaId, entidadId: entidad, accion: "gestion" });
  if (!fa.permitido) throw new ErrorCxp("Sin autorización fiscal vigente.", 403, "SIN_AUTORIZACION_FISCAL");
  const autorizadoPor = entrada.resolverAutorizador ? idPositivo(await entrada.resolverAutorizador(c), "Autorizador") : idPositivo(entrada.autorizadoPor, "Autorizador");
  await exigirAutorizadorTx(c, ctx, autorizadoPor);
  const huella = hash([empresaId, entidad, proveedorId, clienteId, referencia, fecha, aplicaciones, autorizadoPor]);
  // Idempotencia (después de bloquear: el ganador de una carrera ya está visible)
  const [previo] = await c.query<RowDataPacket[]>("SELECT id, huella, evento_id, monto FROM cxp_compensacion_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, entidad, clave]);
  if (previo.length) {
    if (previo[0].huella !== huella) throw new ErrorCxp("La clave ya se usó con otro contenido.", 409, "CLAVE_REUTILIZADA");
    const [ev] = await c.query<RowDataPacket[]>("SELECT asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, entidad, previo[0].evento_id]);
    return { id: Number(previo[0].id), eventoId: previo[0].evento_id == null ? null : Number(previo[0].evento_id), asientoId: ev.length ? Number(ev[0].asiento_id) : null, monto: new Decimal(String(previo[0].monto)).toFixed(2), repetido: true };
  }
  // Identidad de la contraparte
  // Documentos CxC del llamador: se bloquean AQUÍ (después de facturas CxP y empresa/entidad), nunca antes de llamar a este contrato
  const nitCliente = normalizarNit(entrada.bloquearCxc ? (await entrada.bloquearCxc(c)).clienteNit : entrada.clienteNit);
  const [pv] = await c.query<RowDataPacket[]>("SELECT p.nit FROM cxp_proveedor_fiscal f JOIN compras_proveedores p ON p.empresa_id=f.empresa_id AND p.id=f.proveedor_id WHERE f.empresa_id=? AND f.entidad_id=? AND f.proveedor_id=? AND f.activo=1", [empresaId, entidad, proveedorId]);
  if (!pv.length) throw new ErrorCxp("Proveedor no disponible en la entidad.", 404, "PROVEEDOR_NO_DISPONIBLE");
  const nitProveedor = normalizarNit(pv[0].nit);
  if (SIN_NIT.has(nitProveedor) || SIN_NIT.has(nitCliente) || nitProveedor !== nitCliente) throw new ErrorCxp("La identidad de la contraparte no se puede verificar: el NIT del proveedor y el del cliente deben existir y coincidir.", 409, "CONTRAPARTE_NO_VERIFICADA");
  if (fs.some(f => Number(f.proveedor_id) !== proveedorId)) throw new ErrorCxp("Las facturas son de otro proveedor.", 409, "PROVEEDOR_DISTINTO");
  const aplicado = await obtenerAplicado(empresaId, entidad, ids, c), creditos = await anticiposAplicadosLab(c, empresaId, entidad, ids);
  for (const f of fs) {
    const doc = `${f.serie ? `${f.serie}-` : ""}${f.numero}`, fid = Number(f.id), monto = aplicaciones.find(a => a.facturaId === fid)!.monto;
    if (f.estado_admin !== "REGISTRADA") throw new ErrorCxp(`La factura ${doc} está anulada.`, 409, "FACTURA_ANULADA");
    if (fecha < String(f.fecha)) throw new ErrorCxp(`La fecha precede a la factura ${doc}.`, 409, "FECHA_INVALIDA");
    const [mo] = await c.query<RowDataPacket[]>("SELECT moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [empresaId, entidad, fid]);
    if (!mo.length || mo[0].moneda !== "GTQ") throw new ErrorCxp(`${doc}: la moneda no está registrada o no es GTQ (sin política de conversión).`, 409, "MONEDA_NO_SOPORTADA");
    const ob = await obligacionDeFacturaTx(c, empresaId, fid, true);
    if (!ob?.vigente || ob.entidadId !== entidad) throw new ErrorCxp(`La obligación de ${doc} no está contabilizada.`, 409, "OBLIGACION_NO_CONTABILIZADA");
    const saldo = new Decimal(String(f.total_neto_pagar)).minus(aplicado.get(fid) ?? "0").minus(creditos.get(fid) ?? 0);
    if (new Decimal(monto).gt(saldo)) throw new ErrorCxp(`El monto de ${doc} (Q${monto}) supera su saldo (Q${saldo.toFixed(2)}).`, 409, "SOBREAPLICACION");
  }
  // (e) política contable: sin regla vigente no se escribe nada
  const laboratorio = await esLaboratorioTx(c);
  try { await reglaVigenteTx(c, empresaId, entidad, TIPO_EVENTO_COMPENSACION, laboratorio); }
  catch (e) { if (e instanceof MotorContableError && e.codigo === "REGLA_INEXISTENTE") throw new ErrorCxp("No hay política contable configurada para compensaciones (regla COMPENSACION_CXC_CXP); Contabilidad debe definirla.", 409, "COMPENSACION_SIN_POLITICA"); throw e; }
  const [r] = await c.execute<ResultSetHeader>("INSERT INTO cxp_compensacion_lab (empresa_id, entidad_id, proveedor_id, cliente_id, cliente_nit, referencia_cxc, fecha, monto, clave, huella, creado_por, autorizado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", [empresaId, entidad, proveedorId, clienteId, nitCliente, referencia, fecha, total, clave, huella, actor.id, autorizadoPor]);
  const id = Number(r.insertId);
  for (const a of aplicaciones) await c.execute("INSERT INTO cxp_compensacion_aplicacion_lab (empresa_id, entidad_id, compensacion_id, factura_id, monto) VALUES (?,?,?,?,?)", [empresaId, entidad, id, a.facturaId, a.monto]);
  let ev;
  try { ev = await contabilizarTx(c, empresaId, actor.username, ambito, { tipo: TIPO_EVENTO_COMPENSACION, origen: { tipo: ORIGEN_COMPENSACION, id }, fecha, moneda: "GTQ", importes: { MONTO: total } }, { laboratorio: true }); }
  catch (e) { if (e instanceof MotorContableError && (e.codigo === "ROL_SIN_CUENTA" || e.codigo === "REGLA_INEXISTENTE")) throw new ErrorCxp(`La política contable de compensaciones está incompleta (${e.codigo}).`, 409, "COMPENSACION_SIN_POLITICA"); throw e; }
  await c.execute("UPDATE cxp_compensacion_lab SET evento_id=? WHERE empresa_id=? AND entidad_id=? AND id=?", [ev.eventoId, empresaId, entidad, id]);
  await registrarAuditoriaTx(c, { empresaId, usuario: actor.username, modulo: "contabilidad", accion: "cxp_compensacion_lab", detalle: JSON.stringify({ entidad, compensacionId: id, proveedorId, clienteId, referencia, monto: total, autorizadoPor, eventoId: ev.eventoId }) });
  return { id, eventoId: ev.eventoId, asientoId: ev.asientoId, monto: total, repetido: false };
}

export async function reversarCompensacionCxpTx(c: PoolConnection, ctx: ContextoCompensacion, d: { compensacionId: unknown; fecha: unknown; motivo: unknown; autorizadoPor?: unknown; resolverAutorizador?: (c: PoolConnection) => Promise<number>; bloquearCxc?: (c: PoolConnection) => Promise<{ facturaIds: number[] }> }): Promise<{ id: number; eventoReversoId: number; repetido: boolean }> {
  const { empresaId, ambito, actor } = ctx, entidad = ambito.entidadId;
  const id = idPositivo(d.compensacionId, "Compensación"), fecha = fechaIso(d.fecha, "Fecha"), motivo = textoOpcional(d.motivo, 300, "Motivo");
  if (!d.resolverAutorizador) idPositivo(d.autorizadoPor, "Autorizador");
  if (motivo.length < 3) throw new ErrorCxp("El motivo es obligatorio (mín. 3 caracteres).", 400, "MOTIVO_REQUERIDO");
  const [ap] = await c.query<RowDataPacket[]>("SELECT factura_id FROM cxp_compensacion_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND compensacion_id=? ORDER BY factura_id FOR UPDATE", [empresaId, entidad, id]);
  if (!ap.length) throw new ErrorCxp("Compensación no encontrada en esta entidad.", 404, "COMPENSACION_NO_ENCONTRADA");
  await c.query(`SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id IN (${ap.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`, [empresaId, entidad, ...ap.map(a => Number(a.factura_id))]);
  await bloquearAmbito(c, empresaId, ambito, true);
  await exigirLab(c);   // después de ganar el bloqueo (ver nota de snapshot isolation arriba)
  const fa = await autorizarFiscalB1Tx(c, { usuarioId: actor.id, empresaId, entidadId: entidad, accion: "aprobacion" });
  if (!fa.permitido) throw new ErrorCxp("Sin autorización fiscal vigente.", 403, "SIN_AUTORIZACION_FISCAL");
  const autorizadoPor = d.resolverAutorizador ? idPositivo(await d.resolverAutorizador(c), "Autorizador") : idPositivo(d.autorizadoPor, "Autorizador");
  await exigirAutorizadorTx(c, ctx, autorizadoPor);
  // Sin el consumidor CxC no se puede restaurar de forma atomica su auxiliar.
  // Se exige incluso en reintentos: no existe un marcador fiable de operaciones desvinculadas.
  if (typeof d.bloquearCxc !== "function") throw new ErrorCxp("La reversion requiere el consumidor CxC.", 409, "CONSUMIDOR_CXC_REQUERIDO");
  const [rs] = await c.query<RowDataPacket[]>("SELECT evento_id, monto, reversado_en, reversado_por, motivo_reversion, evento_reverso_id FROM cxp_compensacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, entidad, id]);
  if (!rs.length) throw new ErrorCxp("Compensación no encontrada en esta entidad.", 404, "COMPENSACION_NO_ENCONTRADA");
  if (rs[0].reversado_en) { if (Number(rs[0].reversado_por) === actor.id && rs[0].motivo_reversion === motivo) return { id, eventoReversoId: Number(rs[0].evento_reverso_id), repetido: true }; throw new ErrorCxp("La compensación ya fue revertida.", 409, "YA_REVERTIDA"); }
  // El consumidor bloquea y valida CxC antes de entrar al motor contable.
  const [permisosCxc] = await c.query<RowDataPacket[]>("SELECT u.id FROM usuarios u JOIN usuario_empresa ue ON ue.usuario_id=u.id AND ue.empresa_id=? JOIN usuario_modulo um ON um.usuario_id=u.id AND um.empresa_id IS NULL AND um.modulo='cxc_anular_cobro' AND um.puede_ver=1 AND um.puede_editar=1 WHERE u.id=? AND u.activo=1 FOR UPDATE", [empresaId, actor.id]);
  if (permisosCxc.length !== 1) throw new ErrorCxp("Sin permiso de reversion CxC.", 403, "SIN_PERMISO_CXC");
  const pruebaCxc = await d.bloquearCxc(c);
  const [apCxc] = await c.query<RowDataPacket[]>("SELECT a.factura_id,a.monto FROM cxc_compensacion_aplicacion_lab a JOIN cxc_compensacion_lab h ON h.empresa_id=a.empresa_id AND h.entidad_id=a.entidad_id AND h.compensacion_id=a.compensacion_id WHERE a.empresa_id=? AND a.entidad_id=? AND a.compensacion_id=? ORDER BY a.factura_id FOR UPDATE", [empresaId, entidad, id]);
  const idsCxc = apCxc.map(a => Number(a.factura_id));
  if (!pruebaCxc || !Array.isArray(pruebaCxc.facturaIds) || !idsCxc.length || JSON.stringify(pruebaCxc.facturaIds) !== JSON.stringify(idsCxc) || !apCxc.reduce((s,a) => s.plus(String(a.monto)),new Decimal(0)).eq(String(rs[0].monto))) throw new ErrorCxp("Evidencia CxC incompatible.", 409, "EVIDENCIA_CXC_INVALIDA");
  const [docsCxc] = await c.query<RowDataPacket[]>(`SELECT id FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id IN (${idsCxc.map(()=>"?").join(",")}) ORDER BY id FOR UPDATE`, [empresaId, entidad, ...idsCxc]);
  if (docsCxc.length !== idsCxc.length) throw new ErrorCxp("Documentos CxC no disponibles.", 409, "EVIDENCIA_CXC_INVALIDA");
  const rev = await reversarEventoTx(c, empresaId, actor.username, ambito, { eventoId: Number(rs[0].evento_id), fecha, motivo });
  await c.execute("UPDATE cxp_compensacion_lab SET reversado_por=?, reversado_en=NOW(), motivo_reversion=?, evento_reverso_id=? WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, rev.eventoId, empresaId, entidad, id]);
  await registrarAuditoriaTx(c, { empresaId, usuario: actor.username, modulo: "contabilidad", accion: "cxp_compensacion_reversa_lab", detalle: JSON.stringify({ entidad, compensacionId: id, motivo, autorizadoPor, eventoReversoId: rev.eventoId }) });
  return { id, eventoReversoId: rev.eventoId, repetido: false };
}
