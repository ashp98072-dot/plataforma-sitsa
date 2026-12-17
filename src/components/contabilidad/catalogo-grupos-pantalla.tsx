"use client";
import { useEffect, useMemo, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Grupos 1–5", "Jerarquía"] as const;
/** Configuración inicial confirmada por Contabilidad (D-05): el primer dígito del código indica el grupo. Es VERIFICABLE y EDITABLE; no se infieren códigos detallados, niveles ni imputabilidad. */
export const GRUPO_POR_DIGITO: Record<string, { grupo: string; nombre: string }> = {
  "1": { grupo: "ACTIVO", nombre: "1 · Activo" }, "2": { grupo: "PASIVO", nombre: "2 · Pasivo" }, "3": { grupo: "PATRIMONIO", nombre: "3 · Capital" }, "4": { grupo: "INGRESO", nombre: "4 · Ingresos" }, "5": { grupo: "GASTO", nombre: "5 · Gastos" },
};
type Cuenta = { cuentaId: number; codigo: string; nombre: string; tipo: string; activa: number; grupo: string | null; seccion: string | null; orden: number | null; esEfectivo: boolean; flujoCategoria: string | null };
export type Veredicto = "COINCIDE" | "DIFIERE" | "SIN_CLASIFICAR" | "FUERA_DE_1_5";
export function veredicto(c: Pick<Cuenta, "codigo" | "grupo">): Veredicto {
  const esperado = GRUPO_POR_DIGITO[c.codigo.trim().charAt(0)];
  if (!esperado) return "FUERA_DE_1_5";
  if (!c.grupo) return "SIN_CLASIFICAR";
  return c.grupo === esperado.grupo ? "COINCIDE" : "DIFIERE";
}
const ETQ: Record<Veredicto, string> = { COINCIDE: "Coincide", DIFIERE: "Difiere del grupo por dígito", SIN_CLASIFICAR: "Sin clasificar", FUERA_DE_1_5: "Código fuera de 1–5 (no se infiere)" };

export function CatalogoGruposPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Catálogo por grupos 1–5" tabs={TABS} descripcion="Verificación de la clasificación inicial confirmada por Contabilidad (1 Activo, 2 Pasivo, 3 Capital, 4 Ingresos, 5 Gastos). No sustituye clasificaciones existentes sin confirmación y no infiere códigos, niveles ni imputabilidad.">
    {(ctx, tab) => tab === TABS[1] ? <Jerarquia ctx={ctx} /> : <Grupos ctx={ctx} />}
  </LabShell>;
}

function Grupos({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/estados/clasificacion?${ctx.q}`, [cuentas, setCuentas] = useState<Cuenta[] | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [seccion, setSeccion] = useState(""), [ocupado, setOcupado] = useState(false);
  const [n, setN] = useState(0), cargar = async () => { setN(x => x + 1); };
  useEffect(() => { let vivo = true; api(base).then(d => { if (vivo) setCuentas(d.cuentas); }).catch(e => { if (vivo) setError((e as Error).message); }); return () => { vivo = false; }; }, [base, n]);
  const porGrupo = useMemo(() => {
    const m = new Map<string, Cuenta[]>(); for (const c of cuentas ?? []) { const d = GRUPO_POR_DIGITO[c.codigo.trim().charAt(0)] ? c.codigo.trim().charAt(0) : "otro"; m.set(d, [...(m.get(d) ?? []), c]); } return m;
  }, [cuentas]);
  const aplicar = async (lista: Cuenta[]) => {
    setError(""); setOk(""); setOcupado(true);
    try {
      const items = lista.map(c => { const g = GRUPO_POR_DIGITO[c.codigo.trim().charAt(0)].grupo; return { cuentaId: c.cuentaId, grupo: g, seccion: c.seccion || seccion.trim(), orden: c.orden ?? 0, esEfectivo: g === "ACTIVO" ? c.esEfectivo : false, flujoCategoria: g === "ACTIVO" && c.esEfectivo ? null : c.flujoCategoria }; });
      await api(base, { method: "PUT", body: { items } }); setOk(`Clasificación aplicada a ${items.length} cuenta(s).`); await cargar();
    } catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  const csv = () => {
    const filas = [["codigo", "nombre", "grupo_por_digito", "grupo_guardado", "seccion", "verificacion"], ...(cuentas ?? []).map(c => [c.codigo, c.nombre, GRUPO_POR_DIGITO[c.codigo.trim().charAt(0)]?.grupo ?? "", c.grupo ?? "", c.seccion ?? "", ETQ[veredicto(c)]])];
    const texto = filas.map(f => f.map(x => /[",\n]/.test(x) ? `"${x.replaceAll('"', '""')}"` : x).join(",")).join("\n") + "\n";
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([texto], { type: "text/csv;charset=utf-8" })); a.download = "catalogo-grupos-1-5.csv"; a.click(); URL.revokeObjectURL(a.href);
  };
  if (cuentas === null) return <p role="status">{error || "Cargando…"}</p>;
  const pendientes = cuentas.filter(c => veredicto(c) === "SIN_CLASIFICAR"), difieren = cuentas.filter(c => veredicto(c) === "DIFIERE");
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="status" data-testid="resumen-grupos">{cuentas.length} cuenta(s): {cuentas.filter(c => veredicto(c) === "COINCIDE").length} coinciden · {difieren.length} difieren · {pendientes.length} sin clasificar · {cuentas.filter(c => veredicto(c) === "FUERA_DE_1_5").length} fuera de 1–5.</p>
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Sección para las cuentas sin clasificar <input aria-label="Sección a aplicar" className={CLASE_CAMPO} value={seccion} onChange={e => setSeccion(e.target.value)} placeholder="Requerida (definida por Contabilidad)" /></label>
      <button className={CLASE_BOTON} disabled={ocupado || !seccion.trim() || !pendientes.length} onClick={() => aplicar(pendientes)}>Aplicar grupo 1–5 a las sin clasificar ({pendientes.length})</button>
      <button className={CLASE_BOTON} onClick={csv}>Exportar CSV</button></div>
    {["1", "2", "3", "4", "5", "otro"].map(d => { const l = porGrupo.get(d); if (!l?.length) return null; return <section key={d} aria-label={d === "otro" ? "Otros códigos" : GRUPO_POR_DIGITO[d].nombre}>
      <h2 className="text-lg font-semibold">{d === "otro" ? "Códigos fuera de 1–5" : GRUPO_POR_DIGITO[d].nombre} <span className="text-sm font-normal">({l.length})</span></h2>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><thead><tr><th className={CLASE_TH}>Código</th><th className={CLASE_TH}>Nombre</th><th className={CLASE_TH}>Grupo guardado</th><th className={CLASE_TH}>Sección</th><th className={CLASE_TH}>Verificación</th><th className={`${CLASE_TH} print:hidden`}>Acción</th></tr></thead>
        <tbody>{l.map(c => { const v = veredicto(c); return <tr key={c.cuentaId} className="border-t border-[var(--border)]"><td className="p-2">{c.codigo}</td><td className="p-2">{c.nombre}</td><td className="p-2">{c.grupo ?? "—"}</td><td className="p-2">{c.seccion ?? "—"}</td><td className="p-2">{ETQ[v]}</td>
          <td className="p-2 print:hidden">{v === "DIFIERE" || v === "SIN_CLASIFICAR" ? <button className={CLASE_BOTON} disabled={ocupado || !(c.seccion || seccion.trim())} onClick={() => aplicar([c])}>Aplicar {GRUPO_POR_DIGITO[c.codigo.trim().charAt(0)].grupo}</button> : null}</td></tr>; })}</tbody></table></div></section>; })}
    <p className="text-sm" role="note">Una diferencia no es un error: una cuenta puede estar clasificada distinto por decisión de Contabilidad. La aplicación solo ocurre con tu acción explícita y exige autorización fiscal vigente (B1) en el servidor.</p>
    <p className={CLASE_NUM + " text-left text-sm"}>Cuentas totales: {cuentas.length}</p>
  </div>;
}

type FilaJ = { cuentaId: number; codigo: string; nombre: string; padreId: number | null; padreCodigo: string | null; nivel: number; imputable: boolean; tieneHijas: boolean; movimientos: number; ruta: string };
/** Jerarquía padre/hijo del catálogo: árbol con nivel, tipo (agrupadora/imputable), movimientos y asignación de padre (B1 de gestión en el servidor). */
function Jerarquia({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/estados/jerarquia?${ctx.q}`, [d, setD] = useState<{ cuentas: FilaJ[]; resumen: { total: number; agrupadoras: number; imputables: number; raices: number; nivelMaximo: number } } | null>(null);
  const [error, setError] = useState(""), [ok, setOk] = useState(""), [n, setN] = useState(0), [cuenta, setCuenta] = useState(""), [padre, setPadre] = useState(""), [agrup, setAgrup] = useState(false);
  useEffect(() => { let vivo = true; api(base).then(x => { if (vivo) setD(x); }).catch(e => { if (vivo) setError((e as Error).message); }); return () => { vivo = false; }; }, [base, n]);
  const guardar = async () => {
    setError(""); setOk("");
    try { await api(base, { method: "PUT", body: { cuentaId: Number(cuenta), padreId: padre ? Number(padre) : null, imputable: !agrup } }); setOk("Jerarquía guardada."); setN(x => x + 1); } catch (e) { setError((e as Error).message); }
  };
  if (!d) return <p role="status">{error || "Cargando…"}</p>;
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="status" data-testid="resumen-jerarquia">{d.resumen.total} cuenta(s): {d.resumen.agrupadoras} agrupadoras · {d.resumen.imputables} imputables · {d.resumen.raices} raíces · nivel máximo {d.resumen.nivelMaximo}</p>
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Cuenta <select aria-label="Cuenta a ubicar" className={CLASE_CAMPO} value={cuenta} onChange={e => setCuenta(e.target.value)}><option value="">—</option>{d.cuentas.map(c => <option key={c.cuentaId} value={c.cuentaId}>{c.codigo} · {c.nombre}</option>)}</select></label>
      <label>Padre <select aria-label="Cuenta padre" className={CLASE_CAMPO} value={padre} onChange={e => setPadre(e.target.value)}><option value="">(sin padre)</option>{d.cuentas.filter(c => String(c.cuentaId) !== cuenta).map(c => <option key={c.cuentaId} value={c.cuentaId}>{c.codigo} · {c.nombre}</option>)}</select></label>
      <label><input type="checkbox" checked={agrup} onChange={e => setAgrup(e.target.checked)} /> Agrupadora (no admite movimientos)</label>
      <button className={CLASE_BOTON} disabled={!cuenta} onClick={guardar}>Guardar jerarquía</button>
      <a className={CLASE_BOTON} href={`${base}&formato=csv`}>Exportar CSV</a></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Catálogo jerárquico</caption><thead><tr>{["Código", "Nombre", "Padre", "Nivel", "Tipo", "Movimientos"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d.cuentas.map(c => <tr key={c.cuentaId} className="border-t border-[var(--border)]"><td className="p-2" style={{ paddingLeft: `${0.5 + (c.nivel - 1) * 1.25}rem` }}>{c.codigo}</td><td className="p-2">{c.nombre}</td><td className="p-2">{c.padreCodigo ?? "—"}</td><td className="p-2">{c.nivel}</td><td className="p-2">{c.imputable && !c.tieneHijas ? "Imputable" : "Agrupadora"}</td><td className={CLASE_NUM}>{c.movimientos}</td></tr>)}</tbody></table></div>
  </div>;
}
