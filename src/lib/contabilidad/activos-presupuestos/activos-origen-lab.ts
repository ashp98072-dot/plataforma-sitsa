/**
 * MIL-CONSOL-15B F (K01/K02, SOLO laboratorio): origen REFERENCIAL de la adquisición de un activo fijo y reporte del registro.
 * - Vincula un activo con una factura de CxP (REGISTRADA) o con un desembolso de Tesorería (AUTORIZADO/EMITIDO/LIQUIDADO) de la misma entidad. No duplica el costo ni genera asientos:
 *   el costo contable nace en Compras/CxP/Tesorería. La diferencia entre el costo del registro y lo respaldado es INFORMATIVA.
 * - El reporte agrupa por categoría y ubicación (costo, depreciación acumulada con las reglas existentes, valor en libros) y marca los activos sin origen.
 */
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { calcularDepreciacion } from "./activos";
import { celdaCsv, dec, ErrorActivos, escritor, idv, lector, txt } from "./comun";

export const TIPOS_ORIGEN_ACTIVO = ["FACTURA_CXP", "DESEMBOLSO_TESORERIA"] as const;
const cent = (s: string) => { const neg = s.startsWith("-"), [e, f = ""] = (neg ? s.slice(1) : s).split("."); const m = BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); return neg ? -m : m; };

export async function vincularOrigenActivoLab(e: number, usuarioId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const activoId = idv(x.activoId, "activoId"), tipo = String(x.tipo ?? ""), origenId = idv(x.origenId, "origenId"), clave = txt(x.clave, "clave", 60, 8);
  if (!(TIPOS_ORIGEN_ACTIVO as readonly string[]).includes(tipo)) throw new ErrorActivos("Tipo de origen inválido.", "CAMPO_INVALIDO", 400);
  return escritor(e, ambito, async c => {
    if (!(await esLaboratorioTx(c))) throw new ErrorActivos("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 403);
    const [a] = await c.query<RowDataPacket[]>("SELECT id FROM cont_af_activos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, activoId]);
    if (!a[0]) throw new ErrorActivos("Activo no encontrado en esta entidad.", "ACTIVO_NO_ENCONTRADO", 404);
    const [previa] = await c.query<RowDataPacket[]>("SELECT id, tipo, origen_id FROM cont_af_origen_lab WHERE empresa_id=? AND entidad_id=? AND activo_id=? AND clave=? FOR UPDATE", [e, ambito.entidadId, activoId, clave]);
    if (previa[0]) { if (String(previa[0].tipo) !== tipo || Number(previa[0].origen_id) !== origenId) throw new ErrorActivos("La clave ya se usó con otro origen.", "CLAVE_REUTILIZADA"); return { vinculoId: Number(previa[0].id), repetido: true }; }
    let monto: string;
    if (tipo === "FACTURA_CXP") {
      const [f] = await c.query<RowDataPacket[]>("SELECT total_documento, estado_admin FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, origenId]);
      if (!f[0]) throw new ErrorActivos("La factura de CxP no existe en esta entidad.", "ORIGEN_NO_ENCONTRADO", 404);
      if (String(f[0].estado_admin) !== "REGISTRADA") throw new ErrorActivos("La factura de CxP debe estar registrada (no anulada).", "ORIGEN_NO_VALIDO");
      monto = String(f[0].total_documento);
    } else {
      const [d] = await c.query<RowDataPacket[]>("SELECT monto, estado FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, origenId]);
      if (!d[0]) throw new ErrorActivos("El desembolso no existe en esta entidad.", "ORIGEN_NO_ENCONTRADO", 404);
      if (!["AUTORIZADO", "EMITIDO", "LIQUIDADO"].includes(String(d[0].estado))) throw new ErrorActivos("El desembolso debe estar autorizado, emitido o liquidado.", "ORIGEN_NO_VALIDO");
      monto = String(d[0].monto);
    }
    try {
      const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_af_origen_lab (empresa_id, entidad_id, activo_id, tipo, origen_id, monto_ref, clave, creado_por) VALUES (?,?,?,?,?,?,?,?)", [e, ambito.entidadId, activoId, tipo, origenId, monto, clave, usuarioId]);
      await registrarAuditoriaTx(c, { empresaId: e, usuario: String(usuarioId), modulo: "contabilidad", accion: "activo_origen", detalle: JSON.stringify({ entidadId: ambito.entidadId, activoId, tipo, origenId }) });
      return { vinculoId: Number(r.insertId), repetido: false };
    } catch (k) { if ((k as { code?: string }).code === "ER_DUP_ENTRY") throw new ErrorActivos("Ese origen ya está vinculado vigente a este activo.", "ORIGEN_YA_VINCULADO"); throw k; }
  });
}

export async function desvincularOrigenActivoLab(e: number, usuarioId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const id = idv(x.vinculoId, "vinculoId"), motivo = txt(x.motivo, "motivo", 200, 5);
  return escritor(e, ambito, async c => {
    if (!(await esLaboratorioTx(c))) throw new ErrorActivos("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 403);
    const [v] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_af_origen_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, id]);
    if (!v[0]) throw new ErrorActivos("Vínculo no encontrado.", "VINCULO_NO_ENCONTRADO", 404);
    if (String(v[0].estado) !== "VIGENTE") throw new ErrorActivos("El vínculo ya está anulado.", "YA_ANULADO");
    await c.execute("UPDATE cont_af_origen_lab SET estado='ANULADO', anulado_por=?, anulado_en=NOW(3), motivo_anulacion=? WHERE id=?", [usuarioId, motivo, id]);
    return { vinculoId: id, estado: "ANULADO" as const };
  });
}

/** Reporte del registro al corte (solo lectura): por categoría y ubicación, con depreciación de las reglas existentes y respaldo de origen. */
export async function reporteActivosLab(e: number, ambito: AmbitoContable, hastaIn: unknown) {
  const dep = await calcularDepreciacion(e, ambito, hastaIn);
  return lector(e, ambito, async c => {
    const [as] = await c.query<RowDataPacket[]>("SELECT id, codigo, categoria, ubicacion, costo, estado FROM cont_af_activos WHERE empresa_id=? AND entidad_id=? AND fecha_adquisicion<=? AND (estado='ACTIVO' OR fecha_baja>?) ORDER BY codigo", [e, ambito.entidadId, dep.hasta, dep.hasta]);
    const [os] = await c.query<RowDataPacket[]>("SELECT activo_id, SUM(monto_ref) m, COUNT(*) n FROM cont_af_origen_lab WHERE empresa_id=? AND entidad_id=? AND estado='VIGENTE' GROUP BY activo_id", [e, ambito.entidadId]);
    const origen = new Map(os.map(o => [Number(o.activo_id), { monto: cent(String(o.m)), n: Number(o.n) }]));
    const acum = new Map(dep.lineas.map(l => [l.activoId, cent(l.depreciacionAcumulada)]));
    const grupos = new Map<string, { categoria: string; ubicacion: string; activos: number; costo: bigint; acumulada: bigint }>(), sinOrigen: string[] = [], respaldoDistinto: { codigo: string; costo: string; respaldado: string }[] = [];
    let costoTotal = BigInt(0), respaldado = BigInt(0);
    for (const a of as) {
      const costo = cent(String(a.costo)), k = `${a.categoria}\u0000${a.ubicacion}`, g = grupos.get(k) ?? { categoria: String(a.categoria), ubicacion: String(a.ubicacion), activos: 0, costo: BigInt(0), acumulada: BigInt(0) };
      g.activos++; g.costo += costo; g.acumulada += acum.get(Number(a.id)) ?? BigInt(0); grupos.set(k, g); costoTotal += costo;
      const o = origen.get(Number(a.id)); if (!o) sinOrigen.push(String(a.codigo)); else { respaldado += o.monto; if (o.monto !== costo) respaldoDistinto.push({ codigo: String(a.codigo), costo: dec(costo), respaldado: dec(o.monto) }); }
    }
    return { hasta: dep.hasta, aviso: "Reporte informativo de laboratorio: la depreciación usa reglas NO aprobadas empresarialmente y los orígenes son referencias (no duplican el costo ni generan asientos).",
      grupos: [...grupos.values()].map(g => ({ categoria: g.categoria, ubicacion: g.ubicacion, activos: g.activos, costo: dec(g.costo), depreciacionAcumulada: dec(g.acumulada), valorEnLibros: dec(g.costo - g.acumulada) })),
      totales: { activos: as.length, costo: dec(costoTotal), respaldadoPorOrigenes: dec(respaldado) }, sinOrigen, respaldoDistinto, sinReglaDepreciacion: dep.sinRegla.map(s => s.codigo) };
  });
}
export const csvReporteActivos = (r: Awaited<ReturnType<typeof reporteActivosLab>>) => [`# ${r.aviso}`, `# corte=${r.hasta}`, "categoria,ubicacion,activos,costo,depreciacion_acumulada,valor_en_libros",
  ...r.grupos.map(g => [celdaCsv(g.categoria), celdaCsv(g.ubicacion), g.activos, g.costo, g.depreciacionAcumulada, g.valorEnLibros].join(",")), `TOTAL,,${r.totales.activos},${r.totales.costo},,`].join("\n");
