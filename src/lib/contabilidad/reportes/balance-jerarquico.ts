/**
 * MIL-CONSOL-02 Bloque C — Balance de comprobación JERÁRQUICO (B02). SOLO LECTURA sobre la jerarquía persistente `cont_cuentas_jerarquia_lab`
 * (padre/hijo, imputable). Muestra saldo inicial, movimientos y saldo final por cuenta, y subtotales acumulados en las agrupadoras (suma de sus hijas).
 * No inventa la estructura del catálogo de Milenium: las cuentas sin fila de jerarquía se tratan como raíz imputable. Un movimiento registrado en una
 * cuenta agrupadora NO se oculta: se lista en `movimientosEnAgrupadoras` y el estado pasa a INCONSISTENTE. Exige consulta fiscal B1; aislado por entidad.
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "@/lib/contabilidad/migracion/importador";

export type FilaJerarquica = { cuentaId: number; codigo: string; nombre: string; padreId: number | null; nivel: number; imputable: boolean; tieneHijas: boolean;
  saldoInicial: string; debe: string; haber: string; saldoFinal: string; propioDebe: string; propioHaber: string; asientos: number };
export type BalanceJerarquico = { desde: string | null; hasta: string | null; filas: FilaJerarquica[]; totales: { debe: string; haber: string; saldoInicial: string; saldoFinal: string };
  movimientosEnAgrupadoras: { cuentaId: number; codigo: string; debe: string; haber: string }[]; cuadra: boolean; estado: "CUADRA" | "INCONSISTENTE"; aviso: string };
const f = (v: unknown) => new Decimal(String(v ?? 0));
const FECHA = { test: (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v };

export const balanceJerarquico = (empresaId: number, ambito: AmbitoContable, filtros: { desde?: string; hasta?: string; cuentaRaizId?: number } = {}): Promise<BalanceJerarquico> =>
  lector(empresaId, ambito, async c => {
    const { desde, hasta } = filtros;
    if ((desde && !(Number.isFinite(Date.parse(desde)) && FECHA.test(desde))) || (hasta && !(Number.isFinite(Date.parse(hasta)) && FECHA.test(hasta))) || (desde && hasta && desde > hasta)) throw Object.assign(new Error("Rango de fechas inválido."), { status: 400 });
    const e = ambito.entidadId;
    const [cuentas] = await c.query<RowDataPacket[]>(
      "SELECT cu.id, cu.codigo, cu.nombre, j.padre_id, COALESCE(j.imputable,1) imputable FROM cont_cuentas cu LEFT JOIN cont_cuentas_jerarquia_lab j ON j.empresa_id=cu.empresa_id AND j.entidad_id=cu.entidad_id AND j.cuenta_id=cu.id WHERE cu.empresa_id=? AND cu.entidad_id=? ORDER BY cu.codigo", [empresaId, e]);
    const [mov] = await c.query<RowDataPacket[]>(
      `SELECT d.cuenta_id,
         COALESCE(SUM(CASE WHEN ? IS NOT NULL AND a.fecha < ? THEN d.debe-d.haber ELSE 0 END),0) ini,
         COALESCE(SUM(CASE WHEN (? IS NULL OR a.fecha >= ?) AND (? IS NULL OR a.fecha <= ?) THEN d.debe ELSE 0 END),0) debe,
         COALESCE(SUM(CASE WHEN (? IS NULL OR a.fecha >= ?) AND (? IS NULL OR a.fecha <= ?) THEN d.haber ELSE 0 END),0) haber,
         COUNT(DISTINCT CASE WHEN (? IS NULL OR a.fecha >= ?) AND (? IS NULL OR a.fecha <= ?) THEN a.id END) n
       FROM cont_asiento_detalle d JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id AND a.estado='Registrado'
       WHERE d.empresa_id=? AND d.entidad_id=? GROUP BY d.cuenta_id`,
      [desde ?? null, desde ?? null, desde ?? null, desde ?? null, hasta ?? null, hasta ?? null, desde ?? null, desde ?? null, hasta ?? null, hasta ?? null, desde ?? null, desde ?? null, hasta ?? null, hasta ?? null, empresaId, e]);
    const m = new Map(mov.map(x => [Number(x.cuenta_id), x]));
    const ids = new Set(cuentas.map(x => Number(x.id)));
    const hijas = new Map<number, number[]>();
    for (const x of cuentas) if (x.padre_id != null && ids.has(Number(x.padre_id))) hijas.set(Number(x.padre_id), [...(hijas.get(Number(x.padre_id)) ?? []), Number(x.id)]);
    const porId = new Map(cuentas.map(x => [Number(x.id), x]));
    const nivel = (id: number, vistos = new Set<number>()): number => { const p = porId.get(id)?.padre_id; if (p == null || !ids.has(Number(p)) || vistos.has(id)) return 1; vistos.add(id); return 1 + nivel(Number(p), vistos); };
    const acum = (id: number, vistos = new Set<number>()): { ini: Decimal; debe: Decimal; haber: Decimal; n: number } => {
      const x = m.get(id), base = { ini: f(x?.ini), debe: f(x?.debe), haber: f(x?.haber), n: Number(x?.n ?? 0) };
      if (vistos.has(id)) return base; vistos.add(id);
      for (const h of hijas.get(id) ?? []) { const s = acum(h, vistos); base.ini = base.ini.plus(s.ini); base.debe = base.debe.plus(s.debe); base.haber = base.haber.plus(s.haber); base.n += s.n; }
      return base;
    };
    const raices = filtros.cuentaRaizId ? [filtros.cuentaRaizId].filter(r => ids.has(r)) : cuentas.filter(x => x.padre_id == null || !ids.has(Number(x.padre_id))).map(x => Number(x.id));
    const filas: FilaJerarquica[] = [];
    const recorrer = (id: number, vistos = new Set<number>()) => {
      if (vistos.has(id)) return; vistos.add(id);
      const x = porId.get(id)!, a = acum(id), propio = m.get(id);
      filas.push({ cuentaId: id, codigo: String(x.codigo), nombre: String(x.nombre), padreId: x.padre_id == null ? null : Number(x.padre_id), nivel: nivel(id), imputable: Number(x.imputable) === 1, tieneHijas: (hijas.get(id) ?? []).length > 0,
        saldoInicial: a.ini.toFixed(2), debe: a.debe.toFixed(2), haber: a.haber.toFixed(2), saldoFinal: a.ini.plus(a.debe).minus(a.haber).toFixed(2), propioDebe: f(propio?.debe).toFixed(2), propioHaber: f(propio?.haber).toFixed(2), asientos: a.n });
      for (const h of (hijas.get(id) ?? []).sort((p, q) => String(porId.get(p)!.codigo).localeCompare(String(porId.get(q)!.codigo)))) recorrer(h, vistos);
    };
    for (const r of raices) recorrer(r);
    const enAgrupadoras = filas.filter(x => (!x.imputable || x.tieneHijas) && (new Decimal(x.propioDebe).gt(0) || new Decimal(x.propioHaber).gt(0)) )
      .map(x => ({ cuentaId: x.cuentaId, codigo: x.codigo, debe: x.propioDebe, haber: x.propioHaber }));
    const hojas = filas.filter(x => !x.tieneHijas);
    const tot = hojas.reduce((t, x) => ({ debe: t.debe.plus(x.debe), haber: t.haber.plus(x.haber), ini: t.ini.plus(x.saldoInicial), fin: t.fin.plus(x.saldoFinal) }), { debe: new Decimal(0), haber: new Decimal(0), ini: new Decimal(0), fin: new Decimal(0) });
    const cuadra = tot.debe.equals(tot.haber) && enAgrupadoras.length === 0;
    return { desde: desde ?? null, hasta: hasta ?? null, filas, totales: { debe: tot.debe.toFixed(2), haber: tot.haber.toFixed(2), saldoInicial: tot.ini.toFixed(2), saldoFinal: tot.fin.toFixed(2) }, movimientosEnAgrupadoras: enAgrupadoras, cuadra,
      estado: cuadra ? "CUADRA" : "INCONSISTENTE", aviso: "Las agrupadoras muestran la suma de sus hijas; los totales se calculan solo sobre las cuentas hoja. Un movimiento en una agrupadora no se oculta ni se reasigna." };
  });

const celda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvBalanceJerarquico = (b: BalanceJerarquico) => ["# Balance de comprobación jerárquico (laboratorio)", `# Período: ${b.desde ?? "inicio"} a ${b.hasta ?? "hoy"}`, "codigo,nombre,nivel,imputable,saldo_inicial,debe,haber,saldo_final",
  ...b.filas.map(x => [x.codigo, x.nombre, x.nivel, x.imputable ? "S" : "N", x.saldoInicial, x.debe, x.haber, x.saldoFinal].map(v => celda(String(v))).join(",")),
  `TOTAL (solo hojas),,,,${b.totales.saldoInicial},${b.totales.debe},${b.totales.haber},${b.totales.saldoFinal}`, `# Estado: ${b.estado}`].join("\n");
