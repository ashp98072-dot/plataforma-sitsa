"use client";
import { seleccionShell } from "./seleccion-shell";
import { politicaIndependiente, seleccionPilotoIndependiente } from "./piloto-independiente";
import { pilotoDirecto } from "./identidad-directa";

import { claveNombreShell } from "./revision-nombres";
import { normalizarNombreReportado,type DecisionNombre,type RevisionNombre } from "@/lib/flota/cb2/pilotos-nombres";
import { useRevisionCB2 } from "./use-revision";
import { AsignacionCB2, ControlesEquivalenciaUnidad, type DecisionAsignacion } from "./asignacion";
import { UnidadShellVale } from "./unidad-shell-vale";
import { clasificarProducto } from "@/lib/flota/cb2/clasificacion";
import { seleccionarEmpleado } from "@/lib/flota/cb2/empleados-coincidencias";
import { EstadoCB2, VacioCB2 } from "./presentacion";
import { useEffect, useMemo, useRef, useState } from "react";
import { CandidatosCB2, input, button, type EjecutarCB2 } from "./importar";
import { FiltrosCB2, PaginacionCB2, useListadoCB2 } from "./listados";
import { excelPrivadoCB2, elecciones, gruposOrigen, jsonCB2, todasCB2, leerObjeto, type CatalogosCB2, type Registro } from "./client";
export function HistorialCB2({ api, cat, run, locked, admin, canWrite, refresh, activo, actualizarCatalogos }: {
    api: string;
    cat: CatalogosCB2;
    run: EjecutarCB2;
    locked: boolean;
    admin: boolean;
    canWrite: boolean;
    refresh: number;
    activo: boolean;
    actualizarCatalogos?: () => Promise<CatalogosCB2>;
}) {
    const list = useListadoCB2(api, "importaciones", refresh, activo);
    const [header, setHeader] = useState<Registro | null>(null), [rows, setRows] = useState<Registro[]>([]), [motivo, setMotivo] = useState(""), [error, setError] = useState(""), [loading, setLoading] = useState(false), [page, setPage] = useState(0);
    const [nombres,setNombres]=useState<RevisionNombre[]>([]),[nombresError,setNombresError]=useState("");
    const [decisiones, setDecisiones] = useState<Record<string, DecisionAsignacion>>({});
    const filas = useMemo(() => gruposOrigen(rows).map(f=>({...f,perfil:header?.perfil as "SHELL"|"HALEL"|undefined})), [rows,header]);
    const asignacion = useRevisionCB2(filas, cat, decisiones, setDecisiones);
    const sel = asignacion.asignaciones;
    const pendientes = new Set(filas.filter(f => f.estadoCandidato === "PENDIENTE" && f.candidato).map(f => f.candidato)).size;
    const porClave = new Map(asignacion.resumen.revision.map(g => [g.clave,g.fila]));
    const seleccionValida = elecciones(asignacion.resumen.segura).map(s => { const f = porClave.get(s.candidato)!; const d = decisiones[s.candidato] ?? {}; const equivalencia = { ...(d.recordarPlaca && s.vehiculoId > 0 ? { recordarPlaca: true } : {}), ...(d.usarEquivalenciaPlaca && s.vehiculoId > 0 ? { usarEquivalenciaPlaca: true } : {}) }; if(header?.perfil==="SHELL"){return {...s,...seleccionShell(f,cat,d,s.vehiculoId),...equivalencia,productoClasificado:d.productoClasificado??clasificarProducto(f.origen?.producto)??undefined,...(d.motivoUnidad?.trim()?{motivoUnidad:d.motivoUnidad.trim()}:{})};}return { ...s, ...equivalencia, ...(politicaIndependiente(cat) ? seleccionPilotoIndependiente(f,cat,d,s.vehiculoId) : s.vehiculoId < 0 ? { empleadoId: null, metodoEmpleado: "SIN_ASIGNACION" as const, ...(cat.tercerosDirectos ? { pilotoExternoId: pilotoDirecto(f, cat, d)?.id } : { asociacionExternaId: d.asociacionExternaId ?? f.asociacionExterna?.id }) } : seleccionarEmpleado(f.origen?.piloto ?? "", cat.empleados ?? [], d.empleadoId)), ...(d.decisionNombre?.tipo==="REPORTADO" ? { empleadoId: null, metodoEmpleado: "SIN_ASIGNACION" as const, decisionNombre: d.decisionNombre } : {}), productoClasificado: d.productoClasificado ?? clasificarProducto(f.origen?.producto) ?? undefined, ...(d.motivoUnidad?.trim() ? { motivoUnidad: d.motivoUnidad.trim() } : {}) }; });
    const revision = useRef(0);
    const [descargando, setDescargando] = useState(false);
    useEffect(() => () => { revision.current++; }, []);
    async function abrir(h: Registro) {
        const actual = ++revision.current;
        setHeader(h);
        setRows([]);setNombres([]);setNombresError("");
        asignacion.reset(); setDecisiones({});
        setMotivo("");
        setLoading(true);
        setError("");
        setPage(0);
        try {
            const r = await todasCB2(`${api}/importaciones/${h.id}/filas`);
            if (actual === revision.current) {
                setRows(r);
                if (h.perfil === "SHELL") await cargarNombres(h, r, actual);
                else setDecisiones(Object.fromEntries(gruposOrigen(r).filter(f => f.candidato).map(f => [f.candidato!, { exigirProducto: true }])));
            }
        }
        catch (e) {
            if (actual === revision.current)
                setError(e instanceof Error ? e.message : "No se pudo leer el diario.");
        }
        finally {
            if (actual === revision.current)
                setLoading(false);
        }
    }
    /** Consulta las propuestas de nombres del servidor. Una lista vacía legítima NO es un fallo; una petición fallida o una respuesta inválida sí:
     * se informa y se bloquea la reanudación hasta reintentar. Al reintentar se conservan las decisiones ya tomadas. */
    async function cargarNombres(h: Registro, origen: Registro[], actual: number) {
        let revisiones: RevisionNombre[];
        try {
            const lista = await jsonCB2<unknown>(`${api}/importaciones/${h.id}/pilotos-nombres`);
            if (!Array.isArray(lista)) throw new Error("respuesta inválida");
            revisiones = lista as RevisionNombre[];
        } catch (e) {
            if (actual === revision.current) {
                setNombresError(`No se pudo cargar la revisión de pilotos de esta importación (${e instanceof Error ? e.message : "error desconocido"}). No se puede reanudar con información incompleta: reintenta.`);
                setDecisiones(prev => Object.fromEntries(gruposOrigen(origen).filter(f => f.candidato).map(f => [f.candidato!, { exigirProducto: true, exigirPiloto: true, ...prev[f.candidato!] }])));
            }
            return;
        }
        if (actual !== revision.current) return;
        setNombres(revisiones); setNombresError("");
        setDecisiones(prev => Object.fromEntries(gruposOrigen(origen).filter(f => f.candidato).map(f => {
            const previa = prev[f.candidato!], d = revisiones.find(n => n.clave === claveNombreShell(f.origen?.piloto))?.propuesta;
            // Conserva lo ya decidido por el usuario; solo completa las propuestas que faltan.
            return [f.candidato!, previa?.decisionNombre ? { exigirProducto: true, exigirPiloto: true, ...previa } : { exigirProducto: true, exigirPiloto: true, ...previa, pilotoTipo: d?.tipo === "EMPLEADO" ? "INTERNO" as const : "REPORTADO" as const, empleadoId: d?.tipo === "EMPLEADO" ? d.empleadoId : null, pilotoExternoId: null, ...(d ? { decisionNombre: d } : {}) }];
        })));
    }
    function elegirNombre(clave:string,d:DecisionNombre){setDecisiones(prev=>{const result={...prev};for(const f of filas)if(f.candidato && normalizarNombreReportado(f.origen?.piloto??"")===clave)result[f.candidato]={...prev[f.candidato],decisionNombre:d,pilotoTipo:d.tipo==="EMPLEADO"?"INTERNO":"REPORTADO",empleadoId:d.tipo==="EMPLEADO"?d.empleadoId:null,pilotoExternoId:null,asociacionExternaId:null};return result;});}
    const faltaNombre=header?.perfil==="SHELL" && seleccionValida.some(s=>porClave.get(s.candidato)?.origen?.piloto?.trim() && s.pilotoTipo!=="EXTERNO" && !s.decisionNombre);
    async function reanudar() {
        if (nombresError || faltaNombre || !header || !motivo.trim() || locked || loading || !pendientes || !seleccionValida.length || Object.keys(asignacion.solicitudes).length !== seleccionValida.length || seleccionValida.some(s => !s.productoClasificado))
            return;
        const data = { proveedorId: Number(header.proveedor_id), importacionId: header.id, revision: Number(header.revision), seleccion: seleccionValida, motivo: motivo.trim() };
        await run("reanudar", data, key => jsonCB2(`${api}/reanudar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, clave: key }) })).catch(() => { });
    }
    return <section className="space-y-4" aria-label="Historial de importaciones"><h2 className="text-lg font-semibold">Historial y trazabilidad</h2><FiltrosCB2 tipo="importaciones" cat={cat} onApply={list.setQuery}/>{list.loading && <p role="status">Cargando importaciones…</p>}{list.error && <p role="alert">{list.error}</p>}<div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{["Archivo / proveedor", "Estado", "Revisión", "Trazabilidad"].map(h => <th key={h} className="p-2 text-left">{h}</th>)}</tr></thead><tbody>{list.rows.map(h => <tr key={h.id} className="border-t border-[var(--border)]"><td className="p-2">{String(h.archivo_nombre)}<br />{String(h.proveedor_nombre)} · {String(h.creado_en)}</td><td><EstadoCB2 estado={String(h.estado)}/><br />{String(leerObjeto(h.resumen_actual).pendientes ?? "—")} apariciones pendientes</td><td>{String(h.revision)}</td><td><button className={button} disabled={loading || locked} onClick={() => void abrir(h)}>Ver trazabilidad #{h.id}</button></td></tr>)}</tbody></table></div>{!list.loading && !list.rows.length && <VacioCB2>No hay importaciones para estos filtros.</VacioCB2>}<PaginacionCB2 list={list}/>
 {header && <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4"><h3 className="font-semibold">{String(header.archivo_nombre)} · revisión {String(header.revision)}</h3><a className="underline" href={`${api}/importaciones/${header.id}/archivo`} download aria-disabled={descargando} onClick={async (e) => {
                e.preventDefault();
                if (descargando)
                    return;
                setDescargando(true);
                setError("");
                try {
                    const blob = await excelPrivadoCB2(`${api}/importaciones/${header.id}/archivo`), url = URL.createObjectURL(blob), a = document.createElement("a");
                    a.href = url;
                    a.download = `cb2-${header.id}.xlsx`;
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                }
                catch (err) {
                    setError(err instanceof Error ? err.message : "No se pudo descargar.");
                }
                finally {
                    setDescargando(false);
                }
            }}>Descargar Excel original privado</a><p>SHA-256: <span className="break-all">{String(header.archivo_sha256)}</span></p>{descargando && <p role="status">Descargando Excel privado…</p>}{loading && <p role="status">Leyendo todas las páginas del diario…</p>}{error && <p role="alert">{error}</p>}
 {!loading && !error && rows.length > 0 && <><details><summary>Diario completo ({rows.length} eventos)</summary><div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr>{["Evento / revisión", "Origen", "Resultado / consumo", "Decisión y evidencia"].map(t => <th key={t}>{t}</th>)}</tr></thead><tbody>{rows.slice(page * 25, page * 25 + 25).map(r => <tr key={r.id} className="border-t"><td>{String(r.tipo)} · {String(r.revision)}</td><td>{String(r.hoja_nombre)}:{String(r.fila_excel)}</td><td>{String(r.resultado)} · {String(r.consumo_id ?? "Sin consumo")}</td><td><details><summary>Ver evidencia #{r.id}</summary><pre className="max-w-lg whitespace-pre-wrap break-all">{JSON.stringify({ original: leerObjeto(r.datos_origen), decision: leerObjeto(r.decision), motivo: r.motivo, operacion: r.operacion_clave }, null, 2)}</pre></details></td></tr>)}</tbody></table></div><button className={button} disabled={!page} onClick={() => setPage(page - 1)}>Eventos anteriores</button><button className={button} disabled={(page + 1) * 25 >= rows.length} onClick={() => setPage(page + 1)}>Eventos siguientes</button></details>
 {admin && canWrite ? <><h3 className="font-semibold">Reanudar candidatos pendientes</h3><p>{pendientes} candidatos pendientes de resolución.</p>{!pendientes && <p role="status">No quedan candidatos pendientes para reanudar. Los resueltos y bloqueados se conservan en la trazabilidad.</p>}<p>Solo Admin. Se usa el Excel privado original; no es posible forzar conflictos. El servidor revalida toda la identidad, historial y acceso actual.</p>{nombresError && <div role="alert" className="space-y-2"><p>{nombresError}</p><button type="button" className={button} disabled={loading} onClick={() => void cargarNombres(header, rows, revision.current)}>Reintentar carga de pilotos</button></div>}<CandidatosCB2 decisiones={decisiones} unidadExterna={g => g.estado !== "RESUELTO" && <><UnidadShellVale parte="casilla" fila={g.fila} cat={cat} vehiculoId={g.vehiculoId} api={api} recargar={actualizarCatalogos} onUnidad={v => asignacion.asignar(g.clave, v)} disabled={locked || loading}/><ControlesEquivalenciaUnidad fila={g.fila} cat={cat} value={decisiones[g.clave] ?? {}} vehiculoId={g.vehiculoId} disabled={locked || loading || g.estado === "BLOQUEADO"} onChange={v => { asignacion.cambiarDecision(g.clave, v); }}/></>} revisionExtra={g => g.estado !== "RESUELTO" && <fieldset disabled={locked || loading}><AsignacionCB2 controlesUnidadSeparados api={api} actualizarCatalogos={actualizarCatalogos} fila={g.fila} cat={cat} value={decisiones[g.clave] ?? {}} disabled={locked || loading} vehiculoId={g.vehiculoId} onUnidad={v => asignacion.asignar(g.clave, v)} nombre={nombres.find(n => n.clave === claveNombreShell(g.fila.origen?.piloto))} onNombre={d => elegirNombre(claveNombreShell(g.fila.origen?.piloto), d)} onChange={v => { asignacion.cambiarDecision(g.clave, v); }}/></fieldset>} key={header.id} filas={filas} cat={cat} seleccion={sel} manuales={asignacion.manuales} omitidos={asignacion.omitidos} revisados={asignacion.revisados} onAsignar={asignacion.asignar} onAceptarEquivalencia={(key, value) => { asignacion.asignar(key, value); setDecisiones(prev => ({ ...prev, [key]: { ...prev[key], usarEquivalenciaPlaca: true } })); }} onAsignarVarias={asignacion.asignarVarias} onSeleccionar={asignacion.seleccionar} onRevisar={asignacion.revisar} disabled={locked}/><fieldset disabled={locked}><label>Motivo de reanudación<textarea className={input} required maxLength={1000} value={motivo} onChange={e => setMotivo(e.target.value)}/></label><button className={button} disabled={!!nombresError || faltaNombre || !pendientes || !motivo.trim() || !seleccionValida.length || seleccionValida.some(s => !s.productoClasificado)} onClick={() => void reanudar()}>Reanudar selección</button></fieldset></> : <p>La reanudación requiere autorización Admin.</p>}</>}
 </section>}
 </section>;
}
