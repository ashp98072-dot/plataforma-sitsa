/**
 * MIL-ACEL-18 E — Notas de crédito y débito NEUTRALES (solo laboratorio; contrato en docs/MIL-ACEL/MIL-ACEL-18-01-CONTRATO-NOTAS-CREDITO-DEBITO.md).
 *
 * Responsabilidades (decisión de coordinación Claude/Codex):
 *   - Facturación (este módulo) controla el DOCUMENTO y su efecto fiscal: vínculo con la factura original, validación de montos, máquina de estados, idempotencia,
 *     anulación, trazabilidad, recuperación ante respuestas perdidas y conservación de XML/PDF.
 *   - La cartera (CxC) es de Codex: este módulo NO escribe saldos ni cobros. Publica el efecto en la bandeja `fact_notas_efectos_lab` (PENDIENTE) y el escritor
 *     propietario lo confirma con `confirmarEfectoCxc` (APLICADO) y una referencia propia. No hay escritores paralelos.
 *   - El certificador es un PUERTO inyectado (`PuertoCertificadorNota`): no se inventan endpoints ni respuestas de INFILE; aquí solo se prueba con dobles.
 *
 * Máquina de estados: BORRADOR → SOLICITADA → {CERTIFICADA | RECHAZADA(terminal) | INCIERTA}; INCIERTA/SOLICITADA solo se resuelven CONSULTANDO (nunca se reenvía a ciegas);
 * NO_ENCONTRADO confirmado por el certificador devuelve a BORRADOR conservando la MISMA referencia del emisor; CERTIFICADA → ANULADA(terminal) con motivo.
 * Reglas sin decisión de negocio (ND sin tope, IVA de la nota, nota sobre factura anulada) quedan BLOQUEADAS o documentadas; no se inventan.
 */
import { createHash, randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { getPool } from "@/lib/db";

export const TIPOS_NOTA = ["NOTA_CREDITO", "NOTA_DEBITO"] as const;
export type TipoNota = (typeof TIPOS_NOTA)[number];
export const ESTADOS_NOTA = ["BORRADOR", "SOLICITADA", "CERTIFICADA", "RECHAZADA", "INCIERTA", "ANULADA"] as const;
export type EstadoNota = (typeof ESTADOS_NOTA)[number];

/**
 * Errores del motor que dejan la transacción deshecha por completo y que se resuelven REINTENTANDO la transacción entera: interbloqueo (1213) y, con `innodb_snapshot_isolation=ON`
 * (valor por defecto desde MariaDB 11.6), «Record has changed since last read» (1020) cuando otra transacción confirmó un cambio en una fila bloqueada después de la lectura inicial.
 * Las transacciones propias de este módulo se reintentan solas; el escritor de cartera (Codex) debe reintentar la suya completa ante esta misma condición (ver contrato §2b).
 */
export function esErrorReintentable(e: unknown): boolean {
  const x = e as { code?: string; errno?: number } | null;
  return !!x && (x.code === "ER_LOCK_DEADLOCK" || x.code === "ER_CHECKREAD" || x.errno === 1213 || x.errno === 1020);
}
async function conTxR<T>(fn: Parameters<typeof conTx<T>>[0]): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await conTx(fn); }
    catch (e) { if (i >= 4 || !esErrorReintentable(e)) throw e; await new Promise(r => setTimeout(r, 15 * (i + 1))); }
  }
}

export class ErrorNota extends AccesoContable {
  constructor(message: string, readonly codigo: string, status = 409) { super(message, status); this.name = "ErrorNota"; }
}

export type IdentidadNota = { autorizacion: string; serie: string; numero: string; fechaCertificacion: string };
export type ArtefactosNota = { xml?: string; pdf?: Uint8Array };
export type SolicitudNota = { referenciaEmisor: string; tipo: TipoNota; monto: string; moneda: "GTQ"; motivo: string; origen: { autorizacion: string; serie: string; numero: string } };
export type ResultadoCertificarNota =
  | ({ tipo: "CERTIFICADO"; artefactos?: ArtefactosNota } & IdentidadNota)
  | { tipo: "RECHAZADO" | "PENDIENTE" | "INCIERTO" | "ERROR_CONFIG"; mensaje?: string };
export type ResultadoConsultaNota =
  | ({ tipo: "CERTIFICADO"; artefactos?: ArtefactosNota } & IdentidadNota)
  | { tipo: "ANULADO" | "RECHAZADO" | "PENDIENTE" | "NO_ENCONTRADO" | "INCIERTO" | "ERROR_CONFIG"; mensaje?: string };
export type ResultadoAnularNota = { tipo: "ANULADO" | "RECHAZADO" | "INCIERTO" | "ERROR_CONFIG"; mensaje?: string };

/** Puerto neutral del certificador (lo implementa el adaptador real cuando exista documentación y sandbox; hoy solo dobles de prueba). Jamás debe lanzar por resultados de negocio; si lanza, es INCIERTO. */
export interface PuertoCertificadorNota {
  certificar(s: SolicitudNota): Promise<ResultadoCertificarNota>;
  consultar(referenciaEmisor: string): Promise<ResultadoConsultaNota>;
  anular(s: { referenciaEmisor: string; autorizacion: string; motivo: string }): Promise<ResultadoAnularNota>;
}

export type NotaFila = {
  id: number; facturaId: number; tipo: TipoNota; monto: string; moneda: string; motivo: string; estado: EstadoNota; referenciaEmisor: string | null;
  autorizacion: string | null; serie: string | null; numero: string | null; fechaCertificacion: string | null; ultimoMensaje: string | null;
  anulacionIncierta: boolean; anuladoEn: string | null; motivoAnulacion: string | null; creadoEn: string; version: number;
};

const idv = (v: unknown, n: string) => { const x = Number(v); if (!Number.isSafeInteger(x) || x < 1) throw new ErrorNota(`${n} inválido.`, "CAMPO_INVALIDO", 400); return x; };
const monto2 = (v: unknown) => {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s) || new Decimal(s).lte(0)) throw new ErrorNota("Monto inválido (positivo, máximo 2 decimales).", "CAMPO_INVALIDO", 400);
  return new Decimal(s).toFixed(2);
};
const texto = (v: unknown, n: string, min: number, max: number) => { const s = typeof v === "string" ? v.trim() : ""; if (s.length < min || s.length > max) throw new ErrorNota(`${n} inválido (${min}-${max} caracteres).`, "CAMPO_INVALIDO", 400); return s; };
const clave64 = (v: unknown) => { const s = typeof v === "string" ? v.trim() : ""; if (!/^[A-Za-z0-9_-]{8,64}$/.test(s)) throw new ErrorNota("Clave de operación inválida (8-64, letras, números, _ y -).", "CAMPO_INVALIDO", 400); return s; };
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const MAX_ARTEFACTO = 5 * 1024 * 1024;
const fecha = (v: unknown) => (v == null ? null : String(v));

const COLS = `id, factura_id, tipo, CAST(monto AS CHAR) monto, moneda, motivo, estado, referencia_emisor, autorizacion, serie, numero, DATE_FORMAT(fecha_certificacion,'%Y-%m-%d %H:%i:%s') fc,
  ultimo_mensaje, anulacion_incierta, DATE_FORMAT(anulado_en,'%Y-%m-%d %H:%i:%s') ae, motivo_anulacion, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') ce, version`;
const aNota = (r: RowDataPacket): NotaFila => ({
  id: Number(r.id), facturaId: Number(r.factura_id), tipo: r.tipo, monto: String(r.monto), moneda: String(r.moneda), motivo: String(r.motivo), estado: r.estado, referenciaEmisor: r.referencia_emisor ?? null,
  autorizacion: r.autorizacion ?? null, serie: r.serie ?? null, numero: r.numero ?? null, fechaCertificacion: fecha(r.fc), ultimoMensaje: r.ultimo_mensaje ?? null,
  anulacionIncierta: Number(r.anulacion_incierta) === 1, anuladoEn: fecha(r.ae), motivoAnulacion: r.motivo_anulacion ?? null, creadoEn: String(r.ce), version: Number(r.version),
});

async function laboratorioTx(c: PoolConnection) {
  if (!(await esLaboratorioTx(c))) throw new ErrorNota("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
}
async function historial(c: PoolConnection, empresaId: number, ambito: AmbitoContable, notaId: number, accion: string, antes: EstadoNota | null, despues: EstadoNota, detalle?: string | null) {
  await c.query("INSERT INTO fact_notas_historial_lab (empresa_id, entidad_id, nota_id, accion, estado_antes, estado_despues, detalle, usuario_id) VALUES (?,?,?,?,?,?,?,?)",
    [empresaId, ambito.entidadId, notaId, accion, antes, despues, detalle ? detalle.slice(0, 500) : null, ambito.usuarioId]);
}
async function cargarNotaBloqueada(c: PoolConnection, empresaId: number, ambito: AmbitoContable, notaId: number): Promise<NotaFila> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM fact_notas_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, notaId]);
  if (!r[0]) throw new ErrorNota("Nota no encontrada en esta entidad.", "NOTA_NO_ENCONTRADA", 404);
  return aNota(r[0]);
}
async function origenCertificado(c: PoolConnection, empresaId: number, ambito: AmbitoContable, facturaId: number) {
  const [f] = await c.query<RowDataPacket[]>("SELECT id, estado_admin, CAST(monto_total AS CHAR) monto_total, moneda FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
  return f[0] ?? null;
}

/** Crea una nota en BORRADOR vinculada a una factura EMITIDA y CERTIFICADA. Idempotente por clave: el mismo contenido devuelve la misma nota; otro contenido con la misma clave es conflicto. */
export async function crearNota(empresaId: number, ambito: AmbitoContable, d: { facturaId: unknown; tipo: unknown; monto: unknown; motivo: unknown; claveIdempotencia: unknown }): Promise<{ nota: NotaFila; repetida: boolean }> {
  const facturaId = idv(d.facturaId, "Factura");
  const tipo = (TIPOS_NOTA as readonly string[]).includes(String(d.tipo)) ? (d.tipo as TipoNota) : (() => { throw new ErrorNota("Tipo de nota inválido.", "CAMPO_INVALIDO", 400); })();
  const monto = monto2(d.monto), motivo = texto(d.motivo, "Motivo", 5, 300), clave = clave64(d.claveIdempotencia);
  const huella = sha(JSON.stringify([facturaId, tipo, monto, motivo]));
  return conTxR(async c => {
    const f = await origenCertificado(c, empresaId, ambito, facturaId);
    await exigirGestionTx(c, empresaId, ambito, "gestion");   // sin autorización no se revela el estado de la factura
    await laboratorioTx(c);
    const [rep] = await c.query<RowDataPacket[]>(`SELECT ${COLS}, huella FROM fact_notas_lab WHERE empresa_id=? AND clave_idempotencia=?`, [empresaId, clave]);
    if (rep[0]) {
      if (rep[0].huella !== huella || Number(rep[0].factura_id) !== facturaId) throw new ErrorNota("La clave de operación ya se usó con otro contenido.", "CONFLICTO_IDEMPOTENCIA", 409);
      return { nota: aNota(rep[0]), repetida: true };
    }
    if (!f) throw new ErrorNota("Factura no encontrada en esta entidad.", "FACTURA_NO_ENCONTRADA", 404);
    if (String(f.estado_admin) !== "Emitida") throw new ErrorNota("Solo se emiten notas sobre facturas emitidas (la política para facturas anuladas o en borrador no está definida).", "FACTURA_NO_EMITIDA");
    if (String(f.moneda ?? "GTQ").trim().toUpperCase() !== "GTQ") throw new ErrorNota("Notas en moneda distinta de GTQ: pendiente de política multimoneda.", "MONEDA_NO_SOPORTADA");
    const [fel] = await c.query<RowDataPacket[]>("SELECT id FROM fel_documentos WHERE empresa_id=? AND factura_id=? AND tipo_documento='FACTURA' AND estado='CERTIFICADO' LIMIT 1", [empresaId, facturaId]);
    if (!fel[0]) throw new ErrorNota("La factura original no tiene certificación fiscal vigente.", "ORIGEN_NO_CERTIFICADO");
    if (tipo === "NOTA_CREDITO") {
      const [u] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(monto),0) usado FROM fact_notas_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? AND tipo='NOTA_CREDITO' AND estado NOT IN ('RECHAZADA','ANULADA')", [empresaId, ambito.entidadId, facturaId]);
      const disponible = new Decimal(String(f.monto_total)).minus(new Decimal(String(u[0].usado)));
      if (new Decimal(monto).gt(disponible)) throw new ErrorNota(`El monto excede el saldo acreditable de la factura (${disponible.toFixed(2)}).`, "MONTO_EXCEDE_ORIGEN");
    }
    // Nota de débito: no hay tope de negocio definido (decisión de Contabilidad); solo se exige monto positivo.
    const [ins] = await c.query<ResultSetHeader>("INSERT INTO fact_notas_lab (empresa_id, entidad_id, factura_id, tipo, monto, motivo, clave_idempotencia, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, facturaId, tipo, monto, motivo, clave, huella, ambito.usuarioId]);
    await historial(c, empresaId, ambito, ins.insertId, "CREAR", null, "BORRADOR", `Origen factura ${facturaId}`);
    const [n] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM fact_notas_lab WHERE empresa_id=? AND entidad_id=? AND id=?`, [empresaId, ambito.entidadId, ins.insertId]);
    return { nota: aNota(n[0]), repetida: false };
  });
}

async function guardarArtefactos(c: PoolConnection, empresaId: number, ambito: AmbitoContable, notaId: number, a?: ArtefactosNota) {
  if (!a) return;
  const piezas: { tipo: "XML" | "PDF"; b: Buffer }[] = [];
  if (a.xml != null) { if (!/^\s*(<\?xml[^>]*\?>\s*)?</.test(a.xml)) throw new ErrorNota("El XML devuelto no tiene apertura de etiqueta.", "ARTEFACTO_INVALIDO"); piezas.push({ tipo: "XML", b: Buffer.from(a.xml, "utf8") }); }
  if (a.pdf != null) { const b = Buffer.from(a.pdf); if (b.subarray(0, 5).toString("latin1") !== "%PDF-") throw new ErrorNota("El PDF devuelto no inicia con %PDF-.", "ARTEFACTO_INVALIDO"); piezas.push({ tipo: "PDF", b }); }
  for (const p of piezas) {
    if (p.b.length === 0 || p.b.length > MAX_ARTEFACTO) throw new ErrorNota("Tamaño de artefacto fuera de rango.", "ARTEFACTO_INVALIDO");
    await c.query("INSERT IGNORE INTO fact_notas_artefactos_lab (empresa_id, entidad_id, nota_id, tipo, contenido, bytes, sha256) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, notaId, p.tipo, p.b, p.b.length, sha(p.b)]);
  }
}

async function efecto(c: PoolConnection, empresaId: number, ambito: AmbitoContable, n: NotaFila, tipoEfecto: "APLICAR_NC_CXC" | "CARGAR_ND_CXC" | "REVERTIR_NC_CXC" | "REVERTIR_ND_CXC") {
  await c.query("INSERT IGNORE INTO fact_notas_efectos_lab (empresa_id, entidad_id, nota_id, factura_id, efecto, monto) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, n.id, n.facturaId, tipoEfecto, n.monto]);
}

/** Aplica un resultado de certificación/consulta ya recibido, dentro de una transacción con la nota bloqueada. */
async function aplicarResultado(c: PoolConnection, empresaId: number, ambito: AmbitoContable, n: NotaFila, r: ResultadoCertificarNota | ResultadoConsultaNota, origen: "CERTIFICAR" | "CONSULTAR"): Promise<EstadoNota> {
  const msg = "mensaje" in r && r.mensaje ? String(r.mensaje).slice(0, 300) : null;
  const poner = async (estado: EstadoNota, accion: string) => {
    await c.query("UPDATE fact_notas_lab SET estado=?, ultimo_mensaje=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [estado, msg, empresaId, ambito.entidadId, n.id]);
    await historial(c, empresaId, ambito, n.id, accion, n.estado, estado, msg);
    return estado;
  };
  switch (r.tipo) {
    case "CERTIFICADO": {
      await guardarArtefactos(c, empresaId, ambito, n.id, r.artefactos);
      await c.query("UPDATE fact_notas_lab SET estado='CERTIFICADA', autorizacion=?, serie=?, numero=?, fecha_certificacion=?, ultimo_mensaje=NULL, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?",
        [r.autorizacion, r.serie, r.numero, r.fechaCertificacion.replace("T", " ").slice(0, 19), empresaId, ambito.entidadId, n.id]);
      await historial(c, empresaId, ambito, n.id, origen === "CERTIFICAR" ? "CERTIFICAR" : "RECONCILIAR_CERTIFICADA", n.estado, "CERTIFICADA", `${r.serie}-${r.numero}`);
      await efecto(c, empresaId, ambito, n, n.tipo === "NOTA_CREDITO" ? "APLICAR_NC_CXC" : "CARGAR_ND_CXC");
      return "CERTIFICADA";
    }
    case "RECHAZADO": return poner("RECHAZADA", origen === "CERTIFICAR" ? "RECHAZO" : "RECONCILIAR_RECHAZADA");
    case "INCIERTO": case "PENDIENTE": return poner(r.tipo === "INCIERTO" ? "INCIERTA" : "SOLICITADA", "RESULTADO_" + r.tipo);
    case "NO_ENCONTRADO": return poner("BORRADOR", "RECONCILIAR_NO_EXISTE");   // reenvío permitido con la MISMA referencia
    case "ERROR_CONFIG": {
      // Falla detectada ANTES de que el certificador procese: vuelve a BORRADOR (no hubo envío efectivo).
      return poner("BORRADOR", "ERROR_CONFIG");
    }
    default: throw new ErrorNota("Resultado de certificación no reconocido.", "RESULTADO_INVALIDO", 502);
  }
}

/** Solicita la certificación. La referencia del emisor se persiste ANTES de llamar al certificador; si el puerto lanza o no responde, la nota queda INCIERTA y solo se resuelve consultando. */
export async function solicitarCertificacion(empresaId: number, ambito: AmbitoContable, notaId: unknown, puerto: PuertoCertificadorNota): Promise<NotaFila> {
  const id = idv(notaId, "Nota");
  const previo = await conTxR(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion");   // orden único: empresa → entidad → B1 → nota → efecto (igual que el puerto de cartera)
    await laboratorioTx(c);
    const n0 = await cargarNotaBloqueada(c, empresaId, ambito, id);
    if (n0.estado === "CERTIFICADA") return { n: n0, enviar: false as const };
    if (n0.estado !== "BORRADOR") throw new ErrorNota(n0.estado === "SOLICITADA" || n0.estado === "INCIERTA" ? "La nota tiene un envío sin resolver: consulte antes de reenviar." : `La nota está ${n0.estado} y no admite certificación.`, "ESTADO_NO_PERMITE");
    const [o] = await c.query<RowDataPacket[]>("SELECT autorizacion, serie, numero FROM fel_documentos WHERE empresa_id=? AND factura_id=? AND tipo_documento='FACTURA' AND estado='CERTIFICADO' LIMIT 1", [empresaId, n0.facturaId]);
    if (!o[0]) throw new ErrorNota("La factura original ya no tiene certificación vigente.", "ORIGEN_NO_CERTIFICADO");
    const ref = n0.referenciaEmisor ?? randomUUID();
    await c.query("UPDATE fact_notas_lab SET estado='SOLICITADA', referencia_emisor=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [ref, empresaId, ambito.entidadId, id]);
    await historial(c, empresaId, ambito, id, "SOLICITAR", "BORRADOR", "SOLICITADA", ref);
    return { n: { ...n0, referenciaEmisor: ref, estado: "SOLICITADA" as const }, enviar: true as const, origen: { autorizacion: String(o[0].autorizacion), serie: String(o[0].serie), numero: String(o[0].numero) } };
  });
  if (!previo.enviar) return previo.n;
  let r: ResultadoCertificarNota;
  try {
    r = await puerto.certificar({ referenciaEmisor: previo.n.referenciaEmisor!, tipo: previo.n.tipo, monto: previo.n.monto, moneda: "GTQ", motivo: previo.n.motivo, origen: previo.origen });
  } catch { r = { tipo: "INCIERTO", mensaje: "El certificador no respondió; consulte el estado antes de reenviar." }; }
  return conTxR(async c => {
    const n = await cargarNotaBloqueada(c, empresaId, ambito, id);
    if (n.estado !== "SOLICITADA") return n;   // otra sesión ya resolvió
    await aplicarResultado(c, empresaId, ambito, n, r, "CERTIFICAR");
    return aNota((await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM fact_notas_lab WHERE empresa_id=? AND entidad_id=? AND id=?`, [empresaId, ambito.entidadId, id]))[0][0]);
  });
}

/** Recuperación ante respuesta perdida: CONSULTA por la referencia del emisor (jamás reenvía). */
export async function reconciliarNota(empresaId: number, ambito: AmbitoContable, notaId: unknown, puerto: PuertoCertificadorNota): Promise<NotaFila> {
  const id = idv(notaId, "Nota");
  const n0 = await conTxR(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion");
    await laboratorioTx(c);
    return cargarNotaBloqueada(c, empresaId, ambito, id);
  });
  const consultaEmision = n0.estado === "SOLICITADA" || n0.estado === "INCIERTA";
  const consultaAnulacion = n0.estado === "CERTIFICADA" && n0.anulacionIncierta;
  if (!consultaEmision && !consultaAnulacion) throw new ErrorNota("La nota no tiene nada pendiente de reconciliar.", "ESTADO_NO_PERMITE");
  let r: ResultadoConsultaNota;
  try { r = await puerto.consultar(n0.referenciaEmisor!); } catch { r = { tipo: "INCIERTO", mensaje: "La consulta no obtuvo respuesta." }; }
  return conTxR(async c => {
    const n = await cargarNotaBloqueada(c, empresaId, ambito, id);
    if (n.estado !== n0.estado || n.anulacionIncierta !== n0.anulacionIncierta) return n;
    if (consultaAnulacion) {
      if (r.tipo === "ANULADO") await cerrarAnulacion(c, empresaId, ambito, n, n.motivoAnulacion ?? "Anulación confirmada por consulta", "RECONCILIAR_ANULADA");
      else if (r.tipo === "CERTIFICADO") { await c.query("UPDATE fact_notas_lab SET anulacion_incierta=0, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]); await historial(c, empresaId, ambito, id, "RECONCILIAR_VIGENTE", "CERTIFICADA", "CERTIFICADA", "El certificador confirma que la nota sigue vigente"); }
      else await historial(c, empresaId, ambito, id, "RECONCILIAR_SIN_RESPUESTA", "CERTIFICADA", "CERTIFICADA", `Anulación sigue incierta (${r.tipo})`);
    } else {
      if (r.tipo === "ANULADO") throw new ErrorNota("El certificador informa ANULADO para una nota no certificada: requiere revisión manual.", "RESULTADO_INCONSISTENTE", 502);
      await aplicarResultado(c, empresaId, ambito, n, r, "CONSULTAR");
    }
    return aNota((await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM fact_notas_lab WHERE empresa_id=? AND entidad_id=? AND id=?`, [empresaId, ambito.entidadId, id]))[0][0]);
  });
}

async function cerrarAnulacion(c: PoolConnection, empresaId: number, ambito: AmbitoContable, n: NotaFila, motivo: string, accion: string) {
  await c.query("UPDATE fact_notas_lab SET estado='ANULADA', anulacion_incierta=0, anulado_en=NOW(), anulado_por=?, motivo_anulacion=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [ambito.usuarioId, motivo, empresaId, ambito.entidadId, n.id]);
  await historial(c, empresaId, ambito, n.id, accion, "CERTIFICADA", "ANULADA", motivo);
  // Efecto en cartera: si aún no se aplicó, se cancela (nunca llegó a CxC); si ya se aplicó, se publica su reverso para el escritor propietario.
  const [e] = await c.query<RowDataPacket[]>("SELECT id, estado, efecto FROM fact_notas_efectos_lab WHERE empresa_id=? AND entidad_id=? AND nota_id=? AND efecto IN ('APLICAR_NC_CXC','CARGAR_ND_CXC') FOR UPDATE", [empresaId, ambito.entidadId, n.id]);
  if (e[0]?.estado === "PENDIENTE") await c.query("UPDATE fact_notas_efectos_lab SET estado='CANCELADO' WHERE id=?", [e[0].id]);
  else if (e[0]?.estado === "APLICADO") await efecto(c, empresaId, ambito, n, n.tipo === "NOTA_CREDITO" ? "REVERTIR_NC_CXC" : "REVERTIR_ND_CXC");
}

/** Anula una nota CERTIFICADA. Respuesta incierta → la nota sigue CERTIFICADA con `anulacionIncierta` hasta consultar; no se reintenta a ciegas. */
export async function anularNota(empresaId: number, ambito: AmbitoContable, notaId: unknown, motivoEntrada: unknown, puerto: PuertoCertificadorNota): Promise<NotaFila> {
  const id = idv(notaId, "Nota"), motivo = texto(motivoEntrada, "Motivo de anulación", 5, 300);
  const n0 = await conTxR(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion");
    await laboratorioTx(c);
    const n = await cargarNotaBloqueada(c, empresaId, ambito, id);
    if (n.estado === "ANULADA") return n;
    if (n.estado !== "CERTIFICADA") throw new ErrorNota("Solo se anula una nota certificada.", "ESTADO_NO_PERMITE");
    if (n.anulacionIncierta) throw new ErrorNota("Hay una anulación incierta: reconcilie antes de reintentar.", "ANULACION_INCIERTA");
    await historial(c, empresaId, ambito, id, "SOLICITAR_ANULACION", "CERTIFICADA", "CERTIFICADA", motivo);
    return n;
  });
  if (n0.estado === "ANULADA") return n0;
  let r: ResultadoAnularNota;
  try { r = await puerto.anular({ referenciaEmisor: n0.referenciaEmisor!, autorizacion: n0.autorizacion!, motivo }); } catch { r = { tipo: "INCIERTO", mensaje: "El certificador no respondió a la anulación." }; }
  return conTxR(async c => {
    const n = await cargarNotaBloqueada(c, empresaId, ambito, id);
    if (n.estado !== "CERTIFICADA") return n;
    if (r.tipo === "ANULADO") await cerrarAnulacion(c, empresaId, ambito, n, motivo, "ANULAR");
    else if (r.tipo === "INCIERTO") { await c.query("UPDATE fact_notas_lab SET anulacion_incierta=1, ultimo_mensaje=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [r.mensaje?.slice(0, 300) ?? null, empresaId, ambito.entidadId, id]); await historial(c, empresaId, ambito, id, "ANULACION_INCIERTA", "CERTIFICADA", "CERTIFICADA", r.mensaje ?? null); }
    else { await historial(c, empresaId, ambito, id, r.tipo === "RECHAZADO" ? "ANULACION_RECHAZADA" : "ANULACION_ERROR_CONFIG", "CERTIFICADA", "CERTIFICADA", r.mensaje ?? null); }
    return aNota((await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM fact_notas_lab WHERE empresa_id=? AND entidad_id=? AND id=?`, [empresaId, ambito.entidadId, id]))[0][0]);
  });
}

export type EfectoCxc = { id: number; notaId: number; facturaId: number; tipoNota: TipoNota; efecto: "APLICAR_NC_CXC" | "CARGAR_ND_CXC" | "REVERTIR_NC_CXC" | "REVERTIR_ND_CXC"; monto: string; estado: "PENDIENTE" | "APLICADO" | "CANCELADO"; referenciaCxc: string | null; notaEstado?: EstadoNota };
const EFECTOS_APLICACION = ["APLICAR_NC_CXC", "CARGAR_ND_CXC"];

/**
 * PUERTO TRANSACCIONAL (MIL-ACEL-19 B). Lee un efecto BAJO BLOQUEO en la conexión del escritor de cartera (Codex) para que lo aplique y lo confirme en LA MISMA transacción.
 * No abre, confirma ni deshace transacciones. Orden de bloqueos: empresa → entidad → B1 (aprobación) → [cartera: llamador] → nota → efecto. Facturación nunca bloquea ni escribe cartera,
 * por lo que no puede formar ciclo con el escritor de cartera; la anulación toma el mismo orden nota → efecto (no hay inversión).
 * Un efecto de aplicación solo es legible si la nota sigue CERTIFICADA y el efecto PENDIENTE (o ya APLICADO: respuesta perdida → el llamador ve `estado` y no reaplica); un reverso exige nota ANULADA.
 */
export async function leerEfectoCxcTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, efectoId: unknown): Promise<EfectoCxc> {
  const id = idv(efectoId, "Efecto");
  await exigirGestionTx(c, empresaId, ambito, "aprobacion");
  await laboratorioTx(c);
  const [pre] = await c.query<RowDataPacket[]>("SELECT nota_id FROM fact_notas_efectos_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]);
  if (!pre[0]) throw new ErrorNota("Efecto no encontrado en esta entidad.", "EFECTO_NO_ENCONTRADO", 404);
  const nota = await cargarNotaBloqueada(c, empresaId, ambito, Number(pre[0].nota_id));   // nota primero
  const [e] = await c.query<RowDataPacket[]>("SELECT id, nota_id, factura_id, efecto, CAST(monto AS CHAR) monto, estado, referencia_cxc FROM fact_notas_efectos_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
  if (!e[0]) throw new ErrorNota("Efecto no encontrado en esta entidad.", "EFECTO_NO_ENCONTRADO", 404);
  const ef: EfectoCxc = { id, notaId: nota.id, facturaId: Number(e[0].factura_id), tipoNota: nota.tipo, efecto: e[0].efecto, monto: String(e[0].monto), estado: e[0].estado, referenciaCxc: e[0].referencia_cxc ?? null, notaEstado: nota.estado };
  if (ef.estado === "PENDIENTE") {
    const aplicacion = EFECTOS_APLICACION.includes(ef.efecto);
    if (aplicacion && nota.estado !== "CERTIFICADA") throw new ErrorNota("La nota ya no está certificada: el efecto no debe aplicarse.", "NOTA_NO_VIGENTE");
    if (!aplicacion && nota.estado !== "ANULADA") throw new ErrorNota("El reverso solo procede para una nota anulada.", "NOTA_NO_ANULADA");
  }
  return ef;
}

/** Confirma el efecto en la conexión del llamador (misma transacción que la cartera). Idempotente por referencia; conflicto con otra referencia; rechaza un efecto cancelado o una nota ya no vigente. */
export async function confirmarEfectoCxcTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, efectoId: unknown, referenciaCxc: unknown): Promise<{ id: number; estado: string; repetido: boolean }> {
  const ref = texto(referenciaCxc, "Referencia de cartera", 3, 80);
  const ef = await leerEfectoCxcTx(c, empresaId, ambito, efectoId);
  if (ef.estado === "APLICADO") { if (ef.referenciaCxc === ref) return { id: ef.id, estado: "APLICADO", repetido: true }; throw new ErrorNota("El efecto ya fue aplicado con otra referencia.", "CONFLICTO_IDEMPOTENCIA"); }
  if (ef.estado !== "PENDIENTE") throw new ErrorNota("El efecto está cancelado: la nota se anuló antes de aplicarse.", "EFECTO_CANCELADO");
  const [r] = await c.query<ResultSetHeader>("UPDATE fact_notas_efectos_lab SET estado='APLICADO', referencia_cxc=?, confirmado_por=?, confirmado_en=NOW() WHERE empresa_id=? AND entidad_id=? AND id=? AND estado='PENDIENTE'", [ref, ambito.usuarioId, empresaId, ambito.entidadId, ef.id]);
  if (r.affectedRows !== 1) throw new ErrorNota("El efecto cambió de estado durante la confirmación.", "CONCURRENCIA", 409);
  await historial(c, empresaId, ambito, ef.notaId, "EFECTO_CXC_APLICADO", ef.notaEstado!, ef.notaEstado!, `${ef.efecto} ref ${ref}`);
  return { id: ef.id, estado: "APLICADO", repetido: false };
}

/** Recuperación de respuesta perdida: el escritor de cartera consulta el estado de (nota, efecto) por su clave natural, sin necesitar el id del efecto. Solo lectura. */
export async function consultarEfectoDeNotaTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, notaId: unknown, efecto: EfectoCxc["efecto"]): Promise<EfectoCxc | null> {
  const id = idv(notaId, "Nota");
  await autorizarLectura(c, empresaId, ambito);
  const [e] = await c.query<RowDataPacket[]>("SELECT e.id, e.factura_id, e.efecto, CAST(e.monto AS CHAR) monto, e.estado, e.referencia_cxc, n.tipo FROM fact_notas_efectos_lab e JOIN fact_notas_lab n ON n.empresa_id=e.empresa_id AND n.entidad_id=e.entidad_id AND n.id=e.nota_id WHERE e.empresa_id=? AND e.entidad_id=? AND e.nota_id=? AND e.efecto=?", [empresaId, ambito.entidadId, id, efecto]);
  return e[0] ? { id: Number(e[0].id), notaId: id, facturaId: Number(e[0].factura_id), tipoNota: e[0].tipo, efecto: e[0].efecto, monto: String(e[0].monto), estado: e[0].estado, referenciaCxc: e[0].referencia_cxc ?? null } : null;
}

/** Variante con transacción propia (laboratorio y pruebas). El escritor de cartera debe usar `confirmarEfectoCxcTx` en su propia conexión. */
export async function confirmarEfectoCxc(empresaId: number, ambito: AmbitoContable, efectoId: unknown, referenciaCxc: unknown): Promise<{ id: number; estado: string; repetido: boolean }> {
  return conTxR(c => confirmarEfectoCxcTx(c, empresaId, ambito, efectoId, referenciaCxc));
}

async function leer<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await getPool().getConnection();
  try { return await fn(c); } finally { c.release(); }
}
async function autorizarLectura(c: PoolConnection, empresaId: number, ambito: AmbitoContable) {
  const [r] = await c.query<RowDataPacket[]>("SELECT 1 ok FROM cont_fiscal_asignaciones WHERE empresa_id=? AND entidad_id=? AND usuario_id=? AND vigente=1 AND puede_consultar=1", [empresaId, ambito.entidadId, ambito.usuarioId]);
  if (!r[0]) throw new ErrorNota("El usuario no tiene autorización fiscal de consulta para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
}

/** Consulta histórica con filtros; siempre acotada a (empresa, entidad) y a la autorización fiscal de consulta. */
export async function listarNotas(empresaId: number, ambito: AmbitoContable, f: { facturaId?: number; estado?: string; tipo?: string; desde?: string; hasta?: string; limite?: number } = {}): Promise<NotaFila[]> {
  return leer(async c => {
    await autorizarLectura(c, empresaId, ambito);
    const w = ["empresa_id=?", "entidad_id=?"], p: unknown[] = [empresaId, ambito.entidadId];
    if (f.facturaId) { w.push("factura_id=?"); p.push(idv(f.facturaId, "Factura")); }
    if (f.estado) { if (!(ESTADOS_NOTA as readonly string[]).includes(f.estado)) throw new ErrorNota("Estado inválido.", "CAMPO_INVALIDO", 400); w.push("estado=?"); p.push(f.estado); }
    if (f.tipo) { if (!(TIPOS_NOTA as readonly string[]).includes(f.tipo)) throw new ErrorNota("Tipo inválido.", "CAMPO_INVALIDO", 400); w.push("tipo=?"); p.push(f.tipo); }
    if (f.desde) { if (!/^\d{4}-\d{2}-\d{2}$/.test(f.desde)) throw new ErrorNota("Fecha inválida.", "CAMPO_INVALIDO", 400); w.push("creado_en >= ?"); p.push(f.desde); }
    if (f.hasta) { if (!/^\d{4}-\d{2}-\d{2}$/.test(f.hasta)) throw new ErrorNota("Fecha inválida.", "CAMPO_INVALIDO", 400); w.push("creado_en < DATE_ADD(?, INTERVAL 1 DAY)"); p.push(f.hasta); }
    const lim = Math.min(Math.max(Math.trunc(f.limite ?? 200), 1), 500);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM fact_notas_lab WHERE ${w.join(" AND ")} ORDER BY id DESC LIMIT ${lim}`, p);
    return r.map(aNota);
  });
}

export async function obtenerNota(empresaId: number, ambito: AmbitoContable, notaId: unknown): Promise<NotaFila> {
  const id = idv(notaId, "Nota");
  return leer(async c => {
    await autorizarLectura(c, empresaId, ambito);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM fact_notas_lab WHERE empresa_id=? AND entidad_id=? AND id=?`, [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw new ErrorNota("Nota no encontrada en esta entidad.", "NOTA_NO_ENCONTRADA", 404);
    return aNota(r[0]);
  });
}

export async function historialNota(empresaId: number, ambito: AmbitoContable, notaId: unknown) {
  const id = idv(notaId, "Nota");
  return leer(async c => {
    await autorizarLectura(c, empresaId, ambito);
    const [r] = await c.query<RowDataPacket[]>("SELECT id, accion, estado_antes, estado_despues, detalle, usuario_id, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado_en FROM fact_notas_historial_lab WHERE empresa_id=? AND entidad_id=? AND nota_id=? ORDER BY id", [empresaId, ambito.entidadId, id]);
    return r.map(x => ({ id: Number(x.id), accion: String(x.accion), estadoAntes: x.estado_antes as EstadoNota | null, estadoDespues: x.estado_despues as EstadoNota, detalle: x.detalle as string | null, usuarioId: Number(x.usuario_id), creadoEn: String(x.creado_en) }));
  });
}

export async function efectosPendientes(empresaId: number, ambito: AmbitoContable, estado: "PENDIENTE" | "APLICADO" | "CANCELADO" = "PENDIENTE") {
  return leer(async c => {
    await autorizarLectura(c, empresaId, ambito);
    const [r] = await c.query<RowDataPacket[]>("SELECT id, nota_id, factura_id, efecto, CAST(monto AS CHAR) monto, estado, referencia_cxc FROM fact_notas_efectos_lab WHERE empresa_id=? AND entidad_id=? AND estado=? ORDER BY id", [empresaId, ambito.entidadId, estado]);
    return r.map(x => ({ id: Number(x.id), notaId: Number(x.nota_id), facturaId: Number(x.factura_id), efecto: String(x.efecto), monto: String(x.monto), estado: String(x.estado), referenciaCxc: x.referencia_cxc as string | null }));
  });
}

export async function obtenerArtefactoNota(empresaId: number, ambito: AmbitoContable, notaId: unknown, tipo: "XML" | "PDF") {
  const id = idv(notaId, "Nota");
  return leer(async c => {
    await autorizarLectura(c, empresaId, ambito);
    const [r] = await c.query<RowDataPacket[]>("SELECT contenido, bytes, sha256 FROM fact_notas_artefactos_lab WHERE empresa_id=? AND entidad_id=? AND nota_id=? AND tipo=?", [empresaId, ambito.entidadId, id, tipo]);
    if (!r[0]) throw new ErrorNota("La nota no tiene ese artefacto conservado.", "ARTEFACTO_NO_ENCONTRADO", 404);
    const contenido = Buffer.from(r[0].contenido as Buffer);
    if (sha(contenido) !== r[0].sha256 || contenido.length !== Number(r[0].bytes)) throw new ErrorNota("Integridad del artefacto comprometida.", "INTEGRIDAD_ARTEFACTO", 500);
    return { contenido, sha256: String(r[0].sha256), bytes: contenido.length };
  });
}

/** Reconstruye el saldo acreditable de una factura (monto − notas de crédito vigentes) para la consulta y la conciliación con CxC. */
export async function saldoAcreditable(empresaId: number, ambito: AmbitoContable, facturaId: unknown) {
  const id = idv(facturaId, "Factura");
  return leer(async c => {
    await autorizarLectura(c, empresaId, ambito);
    const [f] = await c.query<RowDataPacket[]>("SELECT CAST(monto_total AS CHAR) m FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]);
    if (!f[0]) throw new ErrorNota("Factura no encontrada en esta entidad.", "FACTURA_NO_ENCONTRADA", 404);
    const [u] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(CASE WHEN tipo='NOTA_CREDITO' AND estado NOT IN ('RECHAZADA','ANULADA') THEN monto END),0) cr, COALESCE(SUM(CASE WHEN tipo='NOTA_DEBITO' AND estado='CERTIFICADA' THEN monto END),0) db FROM fact_notas_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [empresaId, ambito.entidadId, id]);
    return { montoFactura: String(f[0].m), creditosVigentes: new Decimal(String(u[0].cr)).toFixed(2), debitosCertificados: new Decimal(String(u[0].db)).toFixed(2), acreditable: new Decimal(String(f[0].m)).minus(String(u[0].cr)).toFixed(2) };
  });
}
