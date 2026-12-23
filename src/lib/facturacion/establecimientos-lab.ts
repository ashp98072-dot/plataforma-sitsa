/**
 * MIL-ACEL-CIERRE-01 P0-C (A02, SOLO laboratorio): establecimientos / sucursales configurables ligados a la ENTIDAD FISCAL y, cuando existe, a su emisor FEL.
 * - Reutiliza el modelo existente (cont_entidades, fel_emisores por SQL de solo lectura; NO importa @/lib/fel). No inventa códigos fiscales oficiales ni sustituye datos del emisor real.
 * - Escritura: autorización fiscal B1 de gestión + base de laboratorio; consulta: B1 de consulta. Aislado por (empresa, entidad). Historial insert-only.
 * - Selección desde Facturación: la factura BORRADOR elige un establecimiento ACTIVO de SU entidad; al emitirse la asociación queda congelada (disparador).
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorEstablecimiento extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorEstablecimiento(m, c, s);
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const texto = (v: unknown, campo: string, max: number, req = true) => { const t = String(v ?? "").trim().replace(/\s+/g, " "); if (!t && req) throw err(`${campo} es obligatorio.`, "CAMPO_INVALIDO", 400); if (t.length > max) throw err(`${campo} excede ${max} caracteres.`, "CAMPO_INVALIDO", 400); return t || null; };
const normalizar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const consultaTx = async (c: PoolConnection, empresaId: number, a: AmbitoContable) => { const b = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId, entidadId: a.entidadId, accion: "consulta" }); if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403); };
const hist = (c: PoolConnection, e: number, ent: number, id: number, accion: string, u: number, detalle: string | null) => c.execute("INSERT INTO fel_establecimiento_hist_lab (establecimiento_id, empresa_id, entidad_id, accion, usuario_id, detalle) VALUES (?,?,?,?,?,?)", [id, e, ent, accion, u, detalle]);
const COLS = "id, entidad_id, emisor_id, codigo, nombre, direccion, municipio, departamento, telefono, codigo_fiscal_declarado, estado, version";
const mapa = (x: RowDataPacket) => ({ id: Number(x.id), entidadId: Number(x.entidad_id), emisorId: x.emisor_id == null ? null : Number(x.emisor_id), codigo: String(x.codigo), nombre: String(x.nombre), direccion: String(x.direccion), municipio: x.municipio == null ? null : String(x.municipio), departamento: x.departamento == null ? null : String(x.departamento), telefono: x.telefono == null ? null : String(x.telefono), codigoFiscalDeclarado: x.codigo_fiscal_declarado == null ? null : String(x.codigo_fiscal_declarado), estado: String(x.estado) as "ACTIVO" | "INACTIVO", version: Number(x.version) });
const duplicado = (e: unknown) => (e as { errno?: number }).errno === 1062;

function campos(x: Record<string, unknown>) {
  const codigo = String(x.codigo ?? "").trim().toUpperCase(); if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(codigo)) throw err("El código interno admite A-Z, 0-9, guion y guion bajo (1 a 20).", "CAMPO_INVALIDO", 400);
  const nombre = texto(x.nombre, "nombre", 120)!;
  return { codigo, nombre, direccion: texto(x.direccion, "dirección", 250)!, municipio: texto(x.municipio, "municipio", 80, false), departamento: texto(x.departamento, "departamento", 80, false), telefono: texto(x.telefono, "teléfono", 30, false), codigoFiscalDeclarado: texto(x.codigoFiscalDeclarado, "código fiscal declarado", 20, false) };
}

export async function crearEstablecimientoLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const d = campos(x);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [em] = await c.query<RowDataPacket[]>("SELECT id FROM fel_emisores WHERE empresa_id=? AND entidad_id=? AND activo=1", [empresaId, ambito.entidadId]);   // asociación explícita al emisor de ESTA entidad (si está configurado)
    try {
      const [r] = await c.execute("INSERT INTO fel_establecimiento_lab (empresa_id, entidad_id, emisor_id, codigo, nombre, nombre_norm, direccion, municipio, departamento, telefono, codigo_fiscal_declarado, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        [empresaId, ambito.entidadId, em[0] ? Number(em[0].id) : null, d.codigo, d.nombre, normalizar(d.nombre), d.direccion, d.municipio, d.departamento, d.telefono, d.codigoFiscalDeclarado, ambito.usuarioId]) as unknown as [{ insertId: number }];
      const id = Number(r.insertId); await hist(c, empresaId, ambito.entidadId, id, "CREAR", ambito.usuarioId, JSON.stringify(d));
      await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "facturacion", accion: "establecimiento_crear", detalle: JSON.stringify({ entidadId: ambito.entidadId, establecimientoId: id, codigo: d.codigo }) });
      return { establecimientoId: id, emisorId: em[0] ? Number(em[0].id) : null };
    } catch (e) { if (duplicado(e)) throw err("Ya existe un establecimiento con ese código o nombre en la entidad.", "ESTABLECIMIENTO_DUPLICADO"); throw e; }
  });
}

export async function editarEstablecimientoLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const id = entero(x.establecimientoId, "establecimientoId"), version = entero(x.version, "version"), d = campos(x);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM fel_establecimiento_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw err("Establecimiento no encontrado en esta entidad.", "ESTABLECIMIENTO_NO_ENCONTRADO", 404);
    if (Number(r[0].version) !== version) throw err("El establecimiento cambió: recarga antes de editar.", "VERSION_OBSOLETA");
    try {
      await c.execute("UPDATE fel_establecimiento_lab SET codigo=?, nombre=?, nombre_norm=?, direccion=?, municipio=?, departamento=?, telefono=?, codigo_fiscal_declarado=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?",
        [d.codigo, d.nombre, normalizar(d.nombre), d.direccion, d.municipio, d.departamento, d.telefono, d.codigoFiscalDeclarado, empresaId, ambito.entidadId, id]);
    } catch (e) { if (duplicado(e)) throw err("Ya existe un establecimiento con ese código o nombre en la entidad.", "ESTABLECIMIENTO_DUPLICADO"); throw e; }
    await hist(c, empresaId, ambito.entidadId, id, "EDITAR", ambito.usuarioId, JSON.stringify({ antes: mapa(r[0]), despues: d }));
    return { establecimientoId: id, version: version + 1 };
  });
}

export async function cambiarEstadoEstablecimientoLab(empresaId: number, ambito: AmbitoContable, x: { establecimientoId: unknown; accion: unknown; motivo?: unknown; version: unknown }) {
  const id = entero(x.establecimientoId, "establecimientoId"), version = entero(x.version, "version"), accion = String(x.accion ?? "");
  if (accion !== "ACTIVAR" && accion !== "DESACTIVAR") throw err("Acción desconocida.", "CAMPO_INVALIDO", 400);
  const motivo = texto(x.motivo, "motivo", 300, accion === "DESACTIVAR");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM fel_establecimiento_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw err("Establecimiento no encontrado en esta entidad.", "ESTABLECIMIENTO_NO_ENCONTRADO", 404);
    if (Number(r[0].version) !== version) throw err("El establecimiento cambió: recarga antes de operar.", "VERSION_OBSOLETA");
    const nuevo = accion === "ACTIVAR" ? "ACTIVO" : "INACTIVO"; if (r[0].estado === nuevo) return { establecimientoId: id, estado: nuevo, version, repetido: true, borradoresAfectados: 0 };
    await c.execute("UPDATE fel_establecimiento_lab SET estado=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [nuevo, empresaId, ambito.entidadId, id]);
    const [b] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM fact_factura_establecimiento_lab l JOIN fact_facturas f ON f.id=l.factura_id AND f.empresa_id=l.empresa_id AND f.entidad_id=l.entidad_id WHERE l.empresa_id=? AND l.entidad_id=? AND l.establecimiento_id=? AND f.estado_admin='Borrador'", [empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, id, accion, ambito.usuarioId, motivo);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "facturacion", accion: `establecimiento_${accion.toLowerCase()}`, detalle: JSON.stringify({ entidadId: ambito.entidadId, establecimientoId: id }) });
    return { establecimientoId: id, estado: nuevo, version: version + 1, repetido: false, borradoresAfectados: accion === "DESACTIVAR" ? Number(b[0].n) : 0 };
  });
}

export async function listarEstablecimientosLab(empresaId: number, ambito: AmbitoContable, filtro: { soloActivos?: boolean } = {}) {
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS}, (SELECT COUNT(*) FROM fact_factura_establecimiento_lab l WHERE l.empresa_id=e.empresa_id AND l.entidad_id=e.entidad_id AND l.establecimiento_id=e.id) facturas FROM fel_establecimiento_lab e WHERE empresa_id=? AND entidad_id=? ${filtro.soloActivos ? "AND estado='ACTIVO'" : ""} ORDER BY codigo`, [empresaId, ambito.entidadId]);
    const [h] = await c.query<RowDataPacket[]>("SELECT establecimiento_id, accion, usuario_id, detalle, creado_en FROM fel_establecimiento_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 300", [empresaId, ambito.entidadId]);
    const [em] = await c.query<RowDataPacket[]>("SELECT id FROM fel_emisores WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    return { entidadId: ambito.entidadId, emisorId: em[0] ? Number(em[0].id) : null, aviso: "Los códigos son INTERNOS; el código fiscal declarado no se valida ni reemplaza datos del emisor real. Homologación con Milenium/Contabilidad pendiente.",
      establecimientos: r.map(x => ({ ...mapa(x), facturas: Number(x.facturas) })), historial: h.map(x => ({ establecimientoId: Number(x.establecimiento_id), accion: String(x.accion), usuarioId: Number(x.usuario_id), detalle: x.detalle == null ? null : String(x.detalle), creadoEn: String(x.creado_en) })) };
  });
}

/** Selección desde Facturación: la factura BORRADOR de la entidad toma un establecimiento ACTIVO de la MISMA entidad. Idempotente; cambiar queda en el historial. */
export async function asociarEstablecimientoFacturaLab(empresaId: number, ambito: AmbitoContable, x: { facturaId: unknown; establecimientoId: unknown }) {
  const facturaId = entero(x.facturaId, "facturaId"), estId = entero(x.establecimientoId, "establecimientoId");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [f] = await c.query<RowDataPacket[]>("SELECT estado_admin FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    if (!f[0]) throw err("Factura no encontrada en esta entidad.", "FACTURA_NO_ENCONTRADA", 404);
    if (f[0].estado_admin !== "Borrador") throw err("Solo una factura en borrador puede cambiar de establecimiento.", "FACTURA_NO_BORRADOR");
    const [e] = await c.query<RowDataPacket[]>("SELECT estado FROM fel_establecimiento_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, estId]);
    if (!e[0]) throw err("Establecimiento no encontrado en la entidad de la factura.", "ESTABLECIMIENTO_NO_ENCONTRADO", 404);
    if (e[0].estado !== "ACTIVO") throw err("El establecimiento está inactivo.", "ESTABLECIMIENTO_INACTIVO");
    const [p] = await c.query<RowDataPacket[]>("SELECT establecimiento_id FROM fact_factura_establecimiento_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    if (p[0] && Number(p[0].establecimiento_id) === estId) return { facturaId, establecimientoId: estId, repetido: true };
    if (p[0]) await c.execute("UPDATE fact_factura_establecimiento_lab SET establecimiento_id=?, seleccionado_por=? WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [estId, ambito.usuarioId, empresaId, ambito.entidadId, facturaId]);
    else await c.execute("INSERT INTO fact_factura_establecimiento_lab (empresa_id, entidad_id, factura_id, establecimiento_id, seleccionado_por) VALUES (?,?,?,?,?)", [empresaId, ambito.entidadId, facturaId, estId, ambito.usuarioId]);
    await hist(c, empresaId, ambito.entidadId, estId, p[0] ? "ASOCIAR_CAMBIO" : "ASOCIAR", ambito.usuarioId, JSON.stringify({ facturaId, anterior: p[0] ? Number(p[0].establecimiento_id) : null }));
    return { facturaId, establecimientoId: estId, repetido: false };
  });
}

export async function consultarEstablecimientoFacturaLab(empresaId: number, ambito: AmbitoContable, facturaId: number) {
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT e.id, e.entidad_id, e.emisor_id, e.codigo, e.nombre, e.direccion, e.municipio, e.departamento, e.telefono, e.codigo_fiscal_declarado, e.estado, e.version FROM fact_factura_establecimiento_lab l JOIN fel_establecimiento_lab e ON e.id=l.establecimiento_id AND e.empresa_id=l.empresa_id AND e.entidad_id=l.entidad_id WHERE l.empresa_id=? AND l.entidad_id=? AND l.factura_id=?", [empresaId, ambito.entidadId, facturaId]);
    return { facturaId, establecimiento: r[0] ? mapa(r[0]) : null };
  });
}
