"use client";
import { useEffect, useState } from "react";
import { LabShell, api, type ContextoLab } from "./lab-shell";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, fmtMonto } from "./tesoreria-comun";
import type { ProyeccionFlujo } from "@/lib/contabilidad/reportes/flujo-efectivo-lab";

const v = (x: string | null | undefined) => (x == null ? "—" : fmtMonto(x));

function Flujo({ ctx }: { ctx: ContextoLab }) {
  const [corte, setCorte] = useState(""), [gran, setGran] = useState("SEMANA"), [n, setN] = useState("8"), [d, setD] = useState<ProyeccionFlujo | null>(null), [error, setError] = useState(""), [ver, setVer] = useState(0);
  const qs = `${ctx.q}${corte ? `&corte=${corte}` : ""}&granularidad=${gran}&periodos=${Number(n) || 8}`, url = `${ctx.raiz}/reportes-lab/flujo-efectivo?${qs}`;
  useEffect(() => {
    let vivo = true;
    api(url).then(r => { if (vivo) { setD(r.reporte); setError(""); } }).catch(e => { if (vivo) { setD(null); setError(e.message); } });
    return () => { vivo = false; };
  }, [url, ver]);
  return <section className="space-y-4">
    <Aviso error={error} ok="" />
    <div className="flex flex-wrap items-end gap-3">
      <label>Fecha de corte <input data-testid="fl-corte" type="date" className={CLASE_CAMPO} value={corte} onChange={e => setCorte(e.target.value)} /></label>
      <label>Granularidad <select data-testid="fl-gran" className={CLASE_CAMPO} value={gran} onChange={e => setGran(e.target.value)}><option value="SEMANA">Semanal</option><option value="MES">Mensual</option></select></label>
      <label>Períodos <input data-testid="fl-periodos" inputMode="numeric" className={CLASE_CAMPO} value={n} onChange={e => setN(e.target.value)} /></label>
      <button className={CLASE_BOTON} onClick={() => setVer(x => x + 1)}>Actualizar</button>
      <a data-testid="fl-excel" className={`${CLASE_BOTON} inline-block`} href={`${url}&formato=xlsx`}>Descargar Excel</a>
    </div>
    {d && <>
      <p role="note" data-testid="fl-aviso">{d.advertencia}</p>
      {d.monedas.length === 0 && <p>Sin partidas en el horizonte.</p>}
      {d.monedas.map(m => <div key={m.moneda} className="space-y-2" data-testid={`fl-moneda-${m.moneda}`}>
        <h3 className="font-semibold">Moneda {m.moneda} — saldo bancario acreditado inicial: {m.saldoInicialAcreditado === null ? "SIN EXTRACTO (no se proyecta saldo)" : fmtMonto(m.saldoInicialAcreditado)}</h3>
        {m.cuentasSinExtracto.length > 0 && <p>Cuentas sin extracto acreditado: {m.cuentasSinExtracto.map(c => c.alias || c.banco).join(", ")}</p>}
        <div className={CLASE_TABLA}><table className="w-full text-left" data-testid={`fl-tabla-${m.moneda}`}><thead><tr>
          {["Período", "Cobros CxC", "Depósitos en tránsito", "Pagos CxP", "Pagos programados", "Cheques pendientes", "Egresos en tránsito", "Compromisos", "Saldo proyectado"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead><tbody>
          <tr><td>Atrasado (&lt; corte)</td><td>{v(m.atrasado.entradasCxc)}</td><td>{v(m.atrasado.depositosEnTransito)}</td><td>{v(m.atrasado.salidasCxp)}</td><td>{v(m.atrasado.pagosProgramados)}</td><td>{v(m.atrasado.chequesPendientes)}</td><td>{v(m.atrasado.egresosEnTransito)}</td><td>{v(m.atrasado.compromisosAutorizados)}</td><td>—</td></tr>
          {m.periodos.map(p => <tr key={p.indice}><td>{p.etiqueta}</td><td>{v(p.entradasCxc)}</td><td>{v(p.depositosEnTransito)}</td><td>{v(p.salidasCxp)}</td><td>{v(p.pagosProgramados)}</td><td>{v(p.chequesPendientes)}</td><td>{v(p.egresosEnTransito)}</td><td>{v(p.compromisosAutorizados)}</td><td>{v(p.saldoProyectado)}</td></tr>)}
          <tr><td>Posterior al horizonte</td><td>{v(m.posterior.entradasCxc)}</td><td>{v(m.posterior.depositosEnTransito)}</td><td>{v(m.posterior.salidasCxp)}</td><td>{v(m.posterior.pagosProgramados)}</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>
        </tbody></table></div>
        <p data-testid={`fl-sinvenc-${m.moneda}`}>Sin vencimiento acreditado (excluidos del saldo proyectado): cobros {m.sinVencimientoAcreditado.cxc.documentos} doc. / {fmtMonto(m.sinVencimientoAcreditado.cxc.saldo)} · pagos {m.sinVencimientoAcreditado.cxp.documentos} doc. / {fmtMonto(m.sinVencimientoAcreditado.cxp.saldo)}</p>
      </div>)}
    </>}
  </section>;
}

export function FlujoEfectivoPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Proyección de flujo de efectivo (laboratorio)" descripcion="Informativa: cartera por vencimiento acreditado, obligaciones, pagos programados y partidas de Tesorería, por moneda. No genera asientos, cobros ni desembolsos." tabs={["Proyección"]}>
    {ctx => <Flujo ctx={ctx} />}
  </LabShell>;
}
