"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Fondos, viáticos y liquidaciones (MIL-ACEL-CIERRE-05 J02/J03, SOLO laboratorio): solicitud de fondos AUTORIZADA → entrega por Tesorería → anticipo pendiente de liquidar → respaldos
 * → liquidación → devolución del sobrante / reintegro autorizado → Mayor. Las alternativas de contabilización son SINTÉTICAS y quedan pendientes de aprobación.
 */
type Fondo = { id: number; solicitudId: number; alternativa: string; montoEntregado: string; estado: string; referencia: string; comprobado: string | null; devuelto: string | null; reintegro: string | null; entregaAsientoId: number | null; pendienteLiquidar?: string | null; devIngresoId?: number | null; devolucionIngreso?: { estado: string; conciliacion: string; referencia: string | null; cuentaBancariaId: number; asientoId: number | null; reversoAsientoId: number | null } | null };
type Lista = { aviso: string; configuracion: { alternativa: string; estado: string; version: number } | null; fondos: Fondo[]; respaldos: { fondoId: number; referencia: string; monto: string }[]; historial: { accion: string; refId: number; usuarioId: number }[]; conciliacion: { mayorFondosPorLiquidar: string; esperadoAbiertos: string } };
const msg = (x: unknown) => (x as Error).message;
const clave = () => `fdl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const hoy = () => new Date().toISOString().slice(0, 10);

export function FondosLiqPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/fondos-liquidacion`, [d, setD] = useState<Lista | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [recarga, setRecarga] = useState(0);
  const [alt, setAlt] = useState("ANTICIPO"), [e, setE] = useState({ solicitudId: "", cuentaBancariaId: "", referencia: "", fecha: hoy() }), [claveE, setClaveE] = useState(clave);
  const [r, setR] = useState<Record<number, { ref: string; monto: string; dev: string; cta: string }>>({});
  const rr = (id: number) => r[id] ?? { ref: "", monto: "", dev: "", cta: "" };
  useEffect(() => { api(`${base}?${ctx.q}`).then(x => setD(x as Lista)).catch(er => setError(msg(er))); }, [base, ctx.q, recarga]);
  const post = (ruta: string, body: unknown, texto: string, nueva = false) => async () => { setError(""); setOk(""); try { await api(`${base}/${ruta}?${ctx.q}`, { method: "POST", body }); setOk(texto); setRecarga(n => n + 1); if (nueva) setClaveE(clave()); } catch (er) { setError(msg(er)); } };
  const cfg = d?.configuracion;
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="fdl-aviso" className="font-semibold">Laboratorio SINTÉTICO: las alternativas de contabilización (ANTICIPO / GASTO_DIRECTO) están pendientes de aprobación de Contabilidad. Deshabilitado por defecto; un fondo = una entrega.</p>
    <section className="space-y-2 print:hidden"><h3 className="font-semibold">Configuración por entidad</h3>
      <p data-testid="fdl-config-estado" data-cargado={d ? "1" : "0"}>Alternativa: {cfg ? `${cfg.alternativa} · ${cfg.estado} · v${cfg.version}` : "sin configurar (DESHABILITADA)"}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label>Alternativa <select data-testid="fdl-alternativa" className={CLASE_CAMPO} value={alt} onChange={x => setAlt(x.target.value)}><option>ANTICIPO</option><option>GASTO_DIRECTO</option></select></label>
        {cfg?.estado === "HABILITADA" ? <button data-testid="fdl-deshabilitar" className={CLASE_BOTON} onClick={post("config", { accion: "DESHABILITAR", version: cfg.version, motivo: "Deshabilitada desde la pantalla" }, "Alternativa deshabilitada")}>Deshabilitar</button>
          : <button data-testid="fdl-habilitar" className={CLASE_BOTON} onClick={post("config", { accion: "HABILITAR", alternativa: alt, ...(cfg ? { version: cfg.version } : {}) }, "Alternativa habilitada")}>Habilitar</button>}
      </div></section>
    <section className="space-y-2 print:hidden"><h3 className="font-semibold">Entrega del fondo (Tesorería)</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label>Solicitud de fondos (id autorizada) <input data-testid="fdl-solicitud" inputMode="numeric" className={CLASE_CAMPO} value={e.solicitudId} onChange={x => setE({ ...e, solicitudId: x.target.value.replace(/\D/g, "") })} /></label>
        <label>Cuenta bancaria (id) <input data-testid="fdl-cuenta" inputMode="numeric" className={CLASE_CAMPO} value={e.cuentaBancariaId} onChange={x => setE({ ...e, cuentaBancariaId: x.target.value.replace(/\D/g, "") })} /></label>
        <label>Referencia <input data-testid="fdl-referencia" className={CLASE_CAMPO} value={e.referencia} onChange={x => setE({ ...e, referencia: x.target.value })} /></label>
        <label>Fecha <input data-testid="fdl-fecha" type="date" className={CLASE_CAMPO} value={e.fecha} onChange={x => setE({ ...e, fecha: x.target.value })} /></label>
        <button data-testid="fdl-solicitar" className={CLASE_BOTON} disabled={!e.solicitudId || !e.cuentaBancariaId || e.referencia.length < 3} onClick={post("entrega", { solicitudId: Number(e.solicitudId), cuentaBancariaId: Number(e.cuentaBancariaId), referencia: e.referencia, fecha: e.fecha, clave: claveE }, "Entrega solicitada a Tesorería", true)}>Solicitar entrega</button>
      </div></section>
    <section className="space-y-2"><h3 className="font-semibold">Fondos</h3>
      <table className={CLASE_TABLA}><thead><tr>{["Fondo", "Solicitud", "Alternativa", "Entregado", "Comprobado", "Devuelto", "Reintegro", "Estado", "Acciones"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{(d?.fondos ?? []).map(f => <tr key={f.id} data-testid="fdl-fondo">
          <td>{f.id}</td><td>{f.solicitudId}</td><td>{f.alternativa}</td><td>{f.montoEntregado}</td><td>{f.comprobado ?? "—"}</td><td>{f.devuelto ?? "—"}{f.devolucionIngreso && <span data-testid="fdl-ingreso" className="block text-xs">Ingreso #{f.devIngresoId} · {f.devolucionIngreso.estado} · {f.devolucionIngreso.conciliacion} · cta {f.devolucionIngreso.cuentaBancariaId} · ref {f.devolucionIngreso.referencia ?? "—"} · asiento {f.devolucionIngreso.asientoId ?? "—"}</span>}{f.pendienteLiquidar != null && <span data-testid="fdl-pendiente" className="block text-xs">Pendiente de liquidar: {f.pendienteLiquidar}</span>}</td><td>{f.reintegro ?? "—"}</td><td data-testid="fdl-estado">{f.estado}</td>
          <td className="space-x-1">
            {f.estado === "ENTREGA_SOLICITADA" && <button data-testid="fdl-autorizar-entrega" className={CLASE_BOTON} onClick={post("autorizar-entrega", { fondoId: f.id }, "Entrega autorizada y emitida")}>Autorizar y emitir entrega</button>}
            {f.estado === "ENTREGADO" && <>
              <input data-testid="fdl-resp-ref" aria-label="Comprobante" placeholder="Comprobante" className={CLASE_CAMPO} value={rr(f.id).ref} onChange={x => setR({ ...r, [f.id]: { ...rr(f.id), ref: x.target.value } })} />
              <input data-testid="fdl-resp-monto" aria-label="Monto del comprobante" placeholder="Monto" inputMode="decimal" className={CLASE_CAMPO} value={rr(f.id).monto} onChange={x => setR({ ...r, [f.id]: { ...rr(f.id), monto: x.target.value } })} />
              <button data-testid="fdl-respaldo" className={CLASE_BOTON} onClick={post("respaldo", { fondoId: f.id, referencia: rr(f.id).ref, descripcion: "Comprobante de gasto", monto: rr(f.id).monto }, "Respaldo registrado")}>Registrar respaldo</button>
              <input data-testid="fdl-dev-ref" aria-label="Referencia de devolución" placeholder="Ref. devolución" className={CLASE_CAMPO} value={rr(f.id).dev} onChange={x => setR({ ...r, [f.id]: { ...rr(f.id), dev: x.target.value } })} />
              <input data-testid="fdl-dev-cuenta" aria-label="Cuenta bancaria que recibe la devolución" placeholder="Cuenta bancaria (id)" inputMode="numeric" className={CLASE_CAMPO} value={rr(f.id).cta} onChange={x => setR({ ...r, [f.id]: { ...rr(f.id), cta: x.target.value } })} />
              <button data-testid="fdl-liquidar" className={CLASE_BOTON} onClick={post("liquidar", { fondoId: f.id, fecha: hoy(), ...(rr(f.id).dev ? { devolucionReferencia: rr(f.id).dev } : {}), ...(rr(f.id).cta ? { devolucionCuentaBancariaId: Number(rr(f.id).cta) } : {}) }, "Fondo liquidado")}>Liquidar</button></>}
            {f.estado === "LIQUIDADO_PENDIENTE_REINTEGRO" && <button data-testid="fdl-reintegro" className={CLASE_BOTON} onClick={post("reintegro", { fondoId: f.id, fecha: hoy() }, "Reintegro autorizado")}>Autorizar reintegro</button>}
            {(f.estado === "LIQUIDADO" || f.estado === "LIQUIDADO_PENDIENTE_REINTEGRO") && <button data-testid="fdl-reversar" className={CLASE_BOTON} onClick={post("reversar", { fondoId: f.id, fecha: hoy(), motivo: "Reverso desde la pantalla" }, "Liquidación reversada")}>Reversar liquidación</button>}
          </td></tr>)}</tbody></table></section>
    <section><h3 className="font-semibold">Conciliación con el Mayor</h3>
      <p data-testid="fdl-conciliacion">Fondos por liquidar (Mayor): {d?.conciliacion.mayorFondosPorLiquidar ?? "—"} · esperado por fondos abiertos: {d?.conciliacion.esperadoAbiertos ?? "—"}</p></section>
  </div>;
}
