"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Gastos operativos configurables (MIL-ACEL-CIERRE-03 J06/Q02/Q06, SOLO laboratorio): TMS, Flota, Compras, Reciclaje y Tarimas usan el mismo mecanismo.
 * Una solicitud NO genera partida: se autoriza (otro usuario), se confirma el evento económico y solo entonces se contabiliza con el motor existente.
 */
type Cfg = { id: number; codigo: string; modulo: string; categoria: string; momento: string; rolDebe: string; rolHaber: string; requiereAutorizacion: boolean; estado: string; vigenteDesde: string | null; vigenteHasta: string | null; version: number };
type Op = { id: number; configId: number; origenRef: string; descripcion: string; monto: string; estado: string; fechaEvento: string | null; eventoId: number | null; asientoId: number | null };
type Asoc = { id: number; origenTipo: string; origenId: number; montoAsignado: string | null; estado: string; propuestoPor: number };
type Lista = { aviso: string; configuraciones: Cfg[]; asociaciones: Asoc[]; operaciones: Op[]; historial: { accion: string; refTipo: string; refId: number; usuarioId: number }[]; conciliacion: { contabilizado: string; mayorDebe: string; coincide: boolean } };
type DocMod = { id: number; modulo: string; origenTipo: string; origenId: number; monto: string; concepto: string; estado: string; creadoPor: number };
const msg = (x: unknown) => (x as Error).message;
const clave = () => `gop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const ORIGENES: Record<string, string[]> = { TMS: ["TMS_GASTO", "TMS_FONDO"], FLOTA: ["FLOTA_SERVICIO"], COMPRAS: ["COMPRAS_REQ"], RECICLAJE: ["RECICLAJE_LOTE"], TARIMAS: ["TARIMAS_ORDEN"], SINTETICO: ["SINTETICO"] };
const MODULOS = ["TMS", "FLOTA", "COMPRAS", "RECICLAJE", "TARIMAS", "SINTETICO"], MOMENTOS = ["ENTREGA", "EJECUCION", "LIQUIDACION", "RECEPCION"];

export function GopPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/gastos-operativos`, [d, setD] = useState<Lista | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [docs, setDocs] = useState<DocMod[]>([]), [dm, setDm] = useState({ modulo: "RECICLAJE", origenId: "", monto: "", concepto: "" }), [aut, setAut] = useState({ id: "", extras: "" }), [parte, setParte] = useState(""), [evid, setEvid] = useState<Record<number, string>>({}), [evidTipo, setEvidTipo] = useState<Record<number, string>>({});
  const autBody = () => ({ ...(aut.id ? { autorizacionId: Number(aut.id) } : {}), ...(aut.extras.trim() ? { autorizacionesAdicionales: aut.extras.split(",").map(v => Number(v.trim())).filter(v => Number.isInteger(v) && v > 0) } : {}) });
  const [f, setF] = useState({ codigo: "", modulo: "TMS", categoria: "", momento: "EJECUCION", rolDebe: "GASTOS_OPERATIVOS", rolHaber: "OBLIGACIONES_OPERATIVAS", vigenteDesde: "", vigenteHasta: "" });
  const [o, setO] = useState({ configId: "", origenTipo: "", origenId: "", origenRef: "", descripcion: "", monto: "" }), [fechas, setFechas] = useState<Record<number, string>>({}), [claveSol, setClaveSol] = useState(clave), [recarga, setRecarga] = useState(0);
  useEffect(() => { api(`${base}?${ctx.q}`).then(r => setD(r as Lista)).catch(e => setError(msg(e))); }, [base, ctx.q, recarga]);
  useEffect(() => { api(`${base}/documentos-modulo?${ctx.q}`).then(r => setDocs((r as { documentos: DocMod[] }).documentos)).catch(() => setDocs([])); }, [base, ctx.q, recarga]);
  const post = (ruta: string, body: unknown, texto: string) => async () => { setError(""); setOk(""); try { await api(`${base}/${ruta}?${ctx.q}`, { method: "POST", body }); setOk(texto); setRecarga(n => n + 1); if (ruta === "operacion") setClaveSol(clave()); } catch (e) { setError(msg(e)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="gop-aviso" className="font-semibold">Laboratorio con datos SINTÉTICOS: no define qué gastos reales se contabilizan. Toda configuración inicia DESHABILITADA; crear una solicitud no genera asientos.</p>
    <section className="space-y-2 print:hidden"><h3 className="font-semibold">Configuración por entidad</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label>Código <input data-testid="gop-codigo" className={CLASE_CAMPO} value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value.toUpperCase() })} /></label>
        <label>Módulo <select data-testid="gop-modulo" className={CLASE_CAMPO} value={f.modulo} onChange={e => setF({ ...f, modulo: e.target.value })}>{MODULOS.map(m => <option key={m}>{m}</option>)}</select></label>
        <label>Categoría <input data-testid="gop-categoria" className={CLASE_CAMPO} value={f.categoria} onChange={e => setF({ ...f, categoria: e.target.value })} /></label>
        <label>Momento <select data-testid="gop-momento" className={CLASE_CAMPO} value={f.momento} onChange={e => setF({ ...f, momento: e.target.value })}>{MOMENTOS.map(m => <option key={m}>{m}</option>)}</select></label>
        <label>Vigente desde <input data-testid="gop-desde" type="date" className={CLASE_CAMPO} value={f.vigenteDesde} onChange={e => setF({ ...f, vigenteDesde: e.target.value })} /></label>
        <label>Vigente hasta <input data-testid="gop-hasta" type="date" className={CLASE_CAMPO} value={f.vigenteHasta} onChange={e => setF({ ...f, vigenteHasta: e.target.value })} /></label>
        <button data-testid="gop-crear-config" className={CLASE_BOTON} disabled={!f.codigo || !f.categoria} onClick={post("config", { ...f, vigenteDesde: f.vigenteDesde || null, vigenteHasta: f.vigenteHasta || null, requiereAutorizacion: true }, "Configuración creada (deshabilitada)")}>Crear configuración</button>
      </div>
      <table className={CLASE_TABLA}><thead><tr>{["Código", "Módulo", "Categoría", "Momento", "Debe → Haber", "Vigencia", "Estado", ""].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{(d?.configuraciones ?? []).map(c => <tr key={c.id} data-testid="gop-config">
          <td>{c.codigo}</td><td>{c.modulo}</td><td>{c.categoria}</td><td>{c.momento}</td><td>{c.rolDebe} → {c.rolHaber}</td><td>{c.vigenteDesde ?? "—"} a {c.vigenteHasta ?? "—"}</td><td>{c.estado}</td>
          <td>{c.estado === "DESHABILITADA" ? <button data-testid="gop-habilitar" className={CLASE_BOTON} onClick={post("config-estado", { configId: c.id, accion: "HABILITAR", version: c.version }, "Configuración habilitada")}>Habilitar</button>
            : <button data-testid="gop-deshabilitar" className={CLASE_BOTON} onClick={post("config-estado", { configId: c.id, accion: "DESHABILITAR", version: c.version, motivo: "Deshabilitada desde la pantalla" }, "Configuración deshabilitada")}>Deshabilitar</button>}</td></tr>)}</tbody></table>
    </section>
    <section className="space-y-2 print:hidden" data-testid="gop-docmod"><h3 className="font-semibold">Documento económico de Reciclaje / Tarimas</h3>
      <p className="text-sm">Los lotes y órdenes no tienen importe: el documento acredita el monto (lo propone una persona y lo autoriza otra) y habilita el origen RECICLAJE_LOTE / TARIMAS_ORDEN.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label>Módulo <select data-testid="gop-dm-modulo" className={CLASE_CAMPO} value={dm.modulo} onChange={e => setDm({ ...dm, modulo: e.target.value })}><option>RECICLAJE</option><option>TARIMAS</option></select></label>
        <label>Lote / orden (id) <input data-testid="gop-dm-origen" inputMode="numeric" className={CLASE_CAMPO} value={dm.origenId} onChange={e => setDm({ ...dm, origenId: e.target.value.replace(/\D/g, "") })} /></label>
        <label>Monto <input data-testid="gop-dm-monto" inputMode="decimal" className={CLASE_CAMPO} value={dm.monto} onChange={e => setDm({ ...dm, monto: e.target.value })} /></label>
        <label>Concepto <input data-testid="gop-dm-concepto" className={CLASE_CAMPO} value={dm.concepto} onChange={e => setDm({ ...dm, concepto: e.target.value })} /></label>
        <button data-testid="gop-dm-proponer" className={CLASE_BOTON} disabled={!dm.origenId || !dm.monto || dm.concepto.length < 3} onClick={post("documento-modulo", { modulo: dm.modulo, origenId: Number(dm.origenId), monto: dm.monto, concepto: dm.concepto, clave: clave() }, "Documento propuesto")}>Proponer documento</button>
      </div>
      <table className={CLASE_TABLA}><thead><tr>{["Módulo", "Origen", "Monto", "Concepto", "Estado", ""].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{docs.map(x => <tr key={x.id} data-testid="gop-docmod-fila"><td>{x.modulo}</td><td>{x.origenTipo} {x.origenId}</td><td>{x.monto}</td><td>{x.concepto}</td><td>{x.estado}</td>
          <td>{x.estado === "PROPUESTO" && <button data-testid="gop-dm-autorizar" className={CLASE_BOTON} onClick={post("documento-modulo-resolver", { documentoId: x.id, decision: "AUTORIZAR" }, "Documento autorizado")}>Autorizar documento</button>}</td></tr>)}</tbody></table></section>
    <section className="space-y-2 print:hidden"><h3 className="font-semibold">Operaciones</h3>
      <div className="flex flex-wrap items-end gap-2" data-testid="gop-aut">
        <label>Autorización por contenido (id; solo si una política lo exige) <input data-testid="gop-aut-id" inputMode="numeric" className={CLASE_CAMPO} value={aut.id} onChange={e => setAut({ ...aut, id: e.target.value.replace(/\D/g, "") })} /></label>
        <label>Autorizaciones adicionales (ids separados por coma) <input data-testid="gop-aut-extras" className={CLASE_CAMPO} value={aut.extras} onChange={e => setAut({ ...aut, extras: e.target.value.replace(/[^\d,\s]/g, "") })} /></label>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label>Configuración <select data-testid="gop-op-config" className={CLASE_CAMPO} value={o.configId} onChange={e => setO({ ...o, configId: e.target.value })}><option value="">—</option>{(d?.configuraciones ?? []).filter(c => c.estado === "HABILITADA").map(c => <option key={c.id} value={c.id}>{c.codigo}</option>)}</select></label>
        <label>Tipo de origen <select data-testid="gop-op-origen-tipo" className={CLASE_CAMPO} value={o.origenTipo} onChange={e => setO({ ...o, origenTipo: e.target.value })}><option value="">—</option>{(ORIGENES[(d?.configuraciones ?? []).find(c => String(c.id) === o.configId)?.modulo ?? ""] ?? []).map(t => <option key={t}>{t}</option>)}</select></label>
        {o.origenTipo && o.origenTipo !== "SINTETICO" ? <label>Documento de origen (id) <input data-testid="gop-op-origen-id" inputMode="numeric" className={CLASE_CAMPO} value={o.origenId} onChange={e => setO({ ...o, origenId: e.target.value.replace(/\D/g, "") })} /></label>
          : <><label>Referencia <input data-testid="gop-op-origen" className={CLASE_CAMPO} value={o.origenRef} onChange={e => setO({ ...o, origenRef: e.target.value })} /></label>
            <label>Descripción <input data-testid="gop-op-desc" className={CLASE_CAMPO} value={o.descripcion} onChange={e => setO({ ...o, descripcion: e.target.value })} /></label>
            <label>Monto <input data-testid="gop-op-monto" inputMode="decimal" className={CLASE_CAMPO} value={o.monto} onChange={e => setO({ ...o, monto: e.target.value })} /></label></>}
        <button data-testid="gop-solicitar" className={CLASE_BOTON} disabled={!o.configId || !o.origenTipo || (o.origenTipo === "SINTETICO" ? !o.origenRef || !o.descripcion || !o.monto : !o.origenId)} onClick={post("operacion", { configId: Number(o.configId), origenTipo: o.origenTipo, origenId: o.origenId ? Number(o.origenId) : undefined, origenRef: o.origenRef || undefined, descripcion: o.descripcion || undefined, monto: o.monto || undefined, clave: claveSol }, "Operación registrada (sin asiento)")}>Registrar operación</button>
      </div>
      <div className="space-y-1" data-testid="gop-asociacion">
        <p className="text-sm">Pertenencia a la entidad fiscal: el documento de origen debe estar asociado a ESTA entidad (propuesta + autorización de otra persona). Para repartirlo entre entidades, indica el monto asignado a esta.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label>Monto asignado (opcional) <input data-testid="gop-asoc-parte" inputMode="decimal" className={CLASE_CAMPO} value={parte} onChange={e => setParte(e.target.value)} /></label>
          <button data-testid="gop-asoc-proponer" className={CLASE_BOTON} disabled={!o.origenTipo || o.origenTipo === "SINTETICO" || !o.origenId} onClick={post("asociacion", { origenTipo: o.origenTipo, origenId: Number(o.origenId), ...(parte ? { montoAsignado: parte } : {}) }, "Asociación propuesta")}>Proponer asociación a esta entidad</button>
        </div>
        <table className={CLASE_TABLA}><thead><tr>{["Origen", "Monto asignado", "Estado", ""].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
          <tbody>{(d?.asociaciones ?? []).map(a => <tr key={a.id} data-testid="gop-asoc"><td>{a.origenTipo} {a.origenId}</td><td>{a.montoAsignado ?? "total"}</td><td>{a.estado}</td>
            <td>{a.estado === "PROPUESTA" && <button data-testid="gop-asoc-autorizar" className={CLASE_BOTON} onClick={post("asociacion-resolver", { asociacionId: a.id, decision: "AUTORIZAR" }, "Asociación autorizada")}>Autorizar asociación</button>}</td></tr>)}</tbody></table>
      </div>
      <table className={CLASE_TABLA}><thead><tr>{["Origen", "Descripción", "Monto", "Estado", "Fecha evento", "Asiento", "Acciones"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{(d?.operaciones ?? []).map(x => <tr key={x.id} data-testid="gop-operacion"><td>{x.origenRef}</td><td>{x.descripcion}</td><td>{x.monto}</td><td>{x.estado}</td><td>{x.fechaEvento ?? "—"}</td><td>{x.asientoId ?? "—"}</td>
          <td className="space-x-1">
            {x.estado === "SOLICITADA" && <button data-testid="gop-autorizar" className={CLASE_BOTON} onClick={post("autorizar", { operacionId: x.id, decision: "AUTORIZAR" }, "Operación autorizada")}>Autorizar</button>}
            {(x.estado === "AUTORIZADA" || x.estado === "SOLICITADA") && <><input data-testid="gop-fecha-evento" type="date" aria-label="Fecha del evento económico" className={CLASE_CAMPO} value={fechas[x.id] ?? ""} onChange={e => setFechas({ ...fechas, [x.id]: e.target.value })} /><button data-testid="gop-confirmar" className={CLASE_BOTON} disabled={!fechas[x.id]} onClick={post("confirmar", { operacionId: x.id, fechaEvento: fechas[x.id] }, "Evento económico confirmado")}>Confirmar evento</button></>}
            {(x.estado === "SOLICITADA" || x.estado === "AUTORIZADA") && <><select data-testid="gop-evidencia-tipo" aria-label="Tipo de documento de evidencia" className={CLASE_CAMPO} value={evidTipo[x.id] ?? "OC_RECIBIDA"} onChange={e => setEvidTipo({ ...evidTipo, [x.id]: e.target.value })}><option value="OC_RECIBIDA">Orden de compra recibida</option><option value="TMS_FONDO">Fondo TMS liquidado</option><option value="FDL_FONDO">Fondo de Tesorería</option></select><input data-testid="gop-evidencia-ref" aria-label="Número (id) del documento de evidencia" inputMode="numeric" className={CLASE_CAMPO} placeholder="Id del documento verificable" value={evid[x.id] ?? ""} onChange={e => setEvid({ ...evid, [x.id]: e.target.value })} /><button data-testid="gop-evidencia" className={CLASE_BOTON} disabled={!/^[0-9]+$/.test((evid[x.id] ?? "").trim())} onClick={post("evidencia", { operacionId: x.id, documentoTipo: evidTipo[x.id] ?? "OC_RECIBIDA", documentoId: Number(evid[x.id]) }, "Evidencia registrada")}>Registrar evidencia</button></>}
            {x.estado === "EVENTO_CONFIRMADO" && <button data-testid="gop-contabilizar" className={CLASE_BOTON} onClick={post("contabilizar", { operacionId: x.id, ...autBody() }, "Operación contabilizada")}>Contabilizar</button>}
            {x.estado === "CONTABILIZADA" && <button data-testid="gop-reversar" className={CLASE_BOTON} onClick={post("reversar", { operacionId: x.id, fecha: x.fechaEvento, motivo: "Reverso desde la pantalla", ...autBody() }, "Operación reversada")}>Reversar</button>}
          </td></tr>)}</tbody></table>
    </section>
    {d && <p data-testid="gop-conciliacion">Contabilizado {d.conciliacion.contabilizado} · Mayor (debe) {d.conciliacion.mayorDebe} · {d.conciliacion.coincide ? "concilia" : "NO concilia"}</p>}
    <section><h3 className="font-semibold">Historial</h3><ul data-testid="gop-historial" className="text-sm">{(d?.historial ?? []).slice(0, 15).map((h, i) => <li key={i}>{h.refTipo} #{h.refId}: {h.accion} (u{h.usuarioId})</li>)}</ul></section>
  </div>;
}
