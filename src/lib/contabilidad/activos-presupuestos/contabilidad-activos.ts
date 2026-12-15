/**
 * Contabilización y conciliación de activos fijos (MIL-ACEL-10 §4, laboratorio). Reutiliza el motor mediante `postearHechoTx`; las reglas de depreciación solo contabilizan
 * si fueron APROBADAS PARA LABORATORIO (nunca aprobación empresarial) y el motor exige regla SINTETICA en base de laboratorio. No define método fiscal ni tratamiento de ventas.
 * Política sintética explícita: un activo dado de baja deja de depreciarse desde el mes de la baja (se deprecia hasta el mes anterior).
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { EVENTOS_BAJA_VARIANTES } from "../operaciones/catalogo";
import { ErrorOperaciones, postearHechoTx } from "../operaciones/operaciones";
import { acumuladaAl, finDeMes, finMesAnterior, type ParamDep } from "./activos";
import { dec, ErrorActivos, idv, lector } from "./comun";

const cent = (s: string) => { const neg = s.startsWith("-"), [e, f = ""] = (neg ? s.slice(1) : s).split("."); const m = BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); return neg ? -m : m; };
type Fila = { id: number; codigo: string; categoria: string; costo: bigint; adq: string; baja: string | null; estado: string };
const ACT = "SELECT id, codigo, categoria, costo, DATE_FORMAT(fecha_adquisicion,'%Y-%m-%d') adq, DATE_FORMAT(fecha_baja,'%Y-%m-%d') baja, estado FROM cont_af_activos WHERE empresa_id=? AND entidad_id=?";
const fila = (x: RowDataPacket): Fila => ({ id: Number(x.id), codigo: String(x.codigo), categoria: String(x.categoria), costo: cent(String(x.costo)), adq: String(x.adq), baja: x.baja == null ? null : String(x.baja), estado: String(x.estado) });
type Regla = { metodo: string; vida: number; residual: bigint; inicio: string; aprobada: boolean };
async function reglas(c: PoolConnection, e: number, a: number, bloquear: boolean) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT categoria, metodo, vida_meses, residual, inicio_en, aprobada FROM cont_af_reglas WHERE empresa_id=? AND entidad_id=?${bloquear ? " FOR UPDATE" : ""}`, [e, a]);
  return new Map<string, Regla>(r.map(x => [String(x.categoria), { metodo: String(x.metodo), vida: Number(x.vida_meses), residual: cent(String(x.residual)), inicio: String(x.inicio_en), aprobada: Number(x.aprobada) === 1 }]));
}
const param = (a: Fila, r: Regla): ParamDep => ({ costo: a.costo, residual: r.residual, metodo: r.metodo, vidaMeses: r.vida, inicioEn: r.inicio, fechaAdquisicion: a.adq });
/** Corte efectivo de depreciación de un activo: la baja detiene la depreciación desde su mes. */
export const corteEfectivo = (a: Fila, hasta: string) => (a.baja && a.baja <= hasta ? finMesAnterior(a.baja) : hasta);
export const acumuladaActivo = (a: Fila, r: Regla, hasta: string) => { const t = corteEfectivo(a, hasta); return t < a.adq ? BigInt(0) : acumuladaAl(param(a, r), t).acumulada; };

/** Aprueba una regla SOLO PARA LABORATORIO (B1 «aprobación»; la base debe estar marcada como laboratorio). No es aprobación empresarial. */
export async function aprobarReglaLaboratorio(empresaId: number, ambito: AmbitoContable, categoria: unknown) {
  const cat = typeof categoria === "string" ? categoria.trim() : "";
  if (!cat || cat.length > 60) throw new ErrorActivos("Categoría inválida.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion");
    if (!(await esLaboratorioTx(c))) throw new ErrorActivos("La aprobación para laboratorio solo existe en bases de laboratorio.", "SOLO_LABORATORIO", 403);
    const [r] = await c.query<RowDataPacket[]>("SELECT categoria FROM cont_af_reglas WHERE empresa_id=? AND entidad_id=? AND categoria=? FOR UPDATE", [empresaId, ambito.entidadId, cat]);
    if (!r.length) throw new ErrorActivos("No existe una regla para esa categoría.", "REGLA_NO_ENCONTRADA", 404);
    await c.query("UPDATE cont_af_reglas SET aprobada=1, aprobada_por=?, aprobada_en=NOW() WHERE empresa_id=? AND entidad_id=? AND categoria=?", [ambito.usuarioId, empresaId, ambito.entidadId, cat]);
    return { categoria: cat, aprobadaParaLaboratorio: true };
  });
}

const periodoValido = (p: unknown) => { const s = typeof p === "string" ? p : ""; if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) throw new ErrorActivos("Período inválido (AAAA-MM).", "PERIODO_INVALIDO", 400); return s; };
/** Corrida mensual de depreciación: un hecho económico por (entidad, período, revisión). Una revisión nueva solo nace cuando la anterior fue reversada. */
export async function depreciarPeriodo(empresaId: number, ambito: AmbitoContable, d: { periodo: unknown; centroId?: unknown; confirmarEntidad?: unknown }) {
  const periodo = periodoValido(d.periodo), fin = finDeMes(`${periodo}-01`), finAnt = finMesAnterior(`${periodo}-01`), pnum = Number(periodo.replace("-", ""));
  const centroId = d.centroId == null || d.centroId === "" ? null : idv(d.centroId, "Centro de costo");
  return conTx(async c => {
    const [as] = await c.query<RowDataPacket[]>(`${ACT} ORDER BY id FOR UPDATE`, [empresaId, ambito.entidadId]);   // documentos primero
    const rs = await reglas(c, empresaId, ambito.entidadId, true);
    let total = BigInt(0); const omitidos: string[] = []; let incluidos = 0;
    for (const x of as) {
      const a = fila(x); if (a.adq > fin) continue;
      const r = rs.get(a.categoria);
      if (!r || !r.aprobada) { if (a.estado === "ACTIVO") omitidos.push(a.codigo); continue; }
      const delta = acumuladaActivo(a, r, fin) - acumuladaActivo(a, r, finAnt);
      if (delta !== BigInt(0)) { total += delta; incluidos++; }
    }
    if (total <= BigInt(0)) throw new ErrorActivos(`No hay depreciación que contabilizar en ${periodo}${omitidos.length ? ` (sin regla aprobada para laboratorio: ${omitidos.join(", ")})` : ""}.`, "SIN_DEPRECIACION_EN_PERIODO");
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    // revisión: reutiliza la vigente (idempotencia) o abre la siguiente solo si la anterior fue reversada
    const [prev] = await c.query<RowDataPacket[]>("SELECT origen_id, evento_id FROM cont_op_atribuciones WHERE empresa_id=? AND tipo_evento='OP_ACTIVO_DEPRECIACION' AND origen_tipo='ACTIVO_DEP_PERIODO' AND entidad_id=? AND origen_id BETWEEN ? AND ? ORDER BY origen_id DESC LIMIT 1 FOR UPDATE", [empresaId, ambito.entidadId, pnum * 100, pnum * 100 + 99]);
    let rev = 1;
    if (prev.length) { rev = Number(prev[0].origen_id) - pnum * 100; const [rv] = await c.query<RowDataPacket[]>("SELECT id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND reverso_de_id=?", [empresaId, ambito.entidadId, prev[0].evento_id]); if (rv.length) rev++; }
    if (rev > 99) throw new ErrorActivos("Demasiadas revisiones del período.", "REVISIONES_AGOTADAS");
    const r = await postearHechoTx(c, empresaId, ambito, { tipoEvento: "OP_ACTIVO_DEPRECIACION", origenTipo: "ACTIVO_DEP_PERIODO", origenId: pnum * 100 + rev, hecho: { fecha: fin, importes: { MONTO: dec(total) }, entidadFuente: ambito.entidadId, referencia: `depreciación ${periodo}` }, centroId, confirmarEntidad: true });
    return { ...r, periodo, revision: rev, activosIncluidos: incluidos, activosSinRegla: omitidos, monto: dec(total) };
  });
}

/** Baja contable de un activo YA dado de baja en el registro (sin ingreso por venta): retira costo y depreciación acumulada; la pérdida va a resultados. */
export async function contabilizarBaja(empresaId: number, ambito: AmbitoContable, d: { activoId: unknown; centroId?: unknown }) {
  const id = idv(d.activoId, "Activo"), centroId = d.centroId == null || d.centroId === "" ? null : idv(d.centroId, "Centro de costo");
  return conTx(async c => {
    const [as] = await c.query<RowDataPacket[]>(`${ACT} AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, id]);
    if (!as.length) throw new ErrorActivos("Activo no encontrado en esta entidad.", "ACTIVO_NO_ENCONTRADO", 404);
    const a = fila(as[0]);
    if (a.estado !== "BAJA" || !a.baja) throw new ErrorOperaciones("El activo no está dado de baja: solo la baja es un hecho económico.", "NO_ES_HECHO_ECONOMICO");
    const rs = await reglas(c, empresaId, ambito.entidadId, true), r = rs.get(a.categoria);
    if (!r || !r.aprobada) throw new ErrorOperaciones("La categoría del activo no tiene regla de depreciación aprobada para laboratorio.", "REGLA_NO_APROBADA");
    const acum = acumuladaActivo(a, r, a.baja), perdida = a.costo - acum;
    const tipo = acum > BigInt(0) && perdida > BigInt(0) ? "OP_ACTIVO_BAJA" : acum > BigInt(0) ? EVENTOS_BAJA_VARIANTES[0].tipoEvento : EVENTOS_BAJA_VARIANTES[1].tipoEvento;
    const importes: Record<string, string> = { COSTO: dec(a.costo) };
    if (acum > BigInt(0)) importes.ACUMULADA = dec(acum);
    if (perdida > BigInt(0)) importes.PERDIDA = dec(perdida);
    return postearHechoTx(c, empresaId, ambito, { tipoEvento: tipo, origenTipo: "ACTIVO", origenId: a.id, hecho: { fecha: a.baja, importes, entidadFuente: ambito.entidadId, referencia: `baja ${a.codigo}` }, centroId, confirmarEntidad: true });
  });
}

/** Conciliación registro de activos ↔ Mayor (roles ACTIVOS_FIJOS y DEPRECIACION_ACUMULADA) al corte. Diferencia = Mayor − registro. Solo lectura. */
export const conciliarActivos = async (empresaId: number, ambito: AmbitoContable, hastaIn: unknown) => {
  const hasta = typeof hastaIn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(hastaIn) ? hastaIn : (() => { throw new ErrorActivos("Fecha de corte inválida.", "FECHA_INVALIDA", 400); })();
  return lector(empresaId, ambito, async c => {
    const [as] = await c.query<RowDataPacket[]>(`${ACT} ORDER BY codigo`, [empresaId, ambito.entidadId]);
    const rs = await reglas(c, empresaId, ambito.entidadId, false);
    let costo = BigInt(0), acum = BigInt(0); const sinRegla: string[] = [];
    for (const x of as) {
      const a = fila(x); if (a.adq > hasta) continue;
      if (a.baja && a.baja <= hasta) continue;   // dado de baja: ya salió del registro vigente
      costo += a.costo;
      const r = rs.get(a.categoria);
      if (!r || !r.aprobada) { sinRegla.push(a.codigo); continue; }
      acum += acumuladaActivo(a, r, hasta);
    }
    const saldo = async (rol: string, lado: "debe" | "haber") => {
      const [r] = await c.query<RowDataPacket[]>(`SELECT COALESCE(SUM(d.${lado}),0) a, COALESCE(SUM(d.${lado === "debe" ? "haber" : "debe"}),0) b FROM cont_cuentas_rol ro JOIN cont_asiento_detalle d ON d.empresa_id=ro.empresa_id AND d.entidad_id=ro.entidad_id AND d.cuenta_id=ro.cuenta_id
        JOIN cont_asientos s ON s.empresa_id=d.empresa_id AND s.entidad_id=d.entidad_id AND s.id=d.asiento_id AND s.estado='Registrado' AND s.fecha<=? WHERE ro.empresa_id=? AND ro.entidad_id=? AND ro.rol=? AND ro.activa=1`, [hasta, empresaId, ambito.entidadId, rol]);
      return cent(String(r[0].a)) - cent(String(r[0].b));
    };
    const mCosto = await saldo("ACTIVOS_FIJOS", "debe"), mAcum = await saldo("DEPRECIACION_ACUMULADA", "haber");
    return { hasta, aviso: "Conciliación de laboratorio con reglas aprobadas solo para laboratorio; las altas de activos se contabilizan por compras (CxP/Tesorería), no aquí.",
      costo: { registro: dec(costo), mayor: dec(mCosto), diferencia: dec(mCosto - costo) },
      depreciacionAcumulada: { registro: dec(acum), mayor: dec(mAcum), diferencia: dec(mAcum - acum) },
      activosSinReglaAprobada: sinRegla, conciliado: mCosto === costo && mAcum === acum && sinRegla.length === 0 };
  });
};
