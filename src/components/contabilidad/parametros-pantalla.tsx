"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell } from "./lab-shell";

type P = { id: string; modulo: string; nombre: string; alcance: string; estado: string; cantidad: number; vigencia: string; faltantes: string[]; requerido: boolean; nota: string };
type A = { id: number; entidadId: number | null; usuario: string | null; usuarioId: number; modulo: string; recurso: string; accion: string; resultado: string; creadoEn: string };
const ETIQUETA: Record<string, string> = { CONFIGURADO: "Configurado", INCOMPLETO: "Incompleto", SIN_CONFIGURAR: "Sin configurar", NO_INSTALADO: "No instalado" };

/** MIL-CONSOL-17 A11 (inventario de parámetros) y R04 (bitácora de accesos). Solo lectura: no hay controles de edición. */
export function ParametrosPantalla({ slug, vista }: { slug: string; vista: "inventario" | "accesos" }) {
  const tabs = [vista === "inventario" ? "Inventario" : "Accesos"] as const;
  return <LabShell slug={slug} titulo={vista === "inventario" ? "Inventario de parámetros contables" : "Bitácora de accesos"} tabs={tabs}
    descripcion={vista === "inventario" ? "Generado desde la configuración real de la entidad. Solo lectura: no muestra credenciales, tokens ni secretos." : "Lecturas de módulos financieros: usuario, entidad, módulo, recurso y resultado. Historial inmutable; la retención es un parámetro de la organización."}>
    {ctx => vista === "inventario" ? <Inventario raiz={ctx.raiz} q={ctx.q} /> : <Accesos raiz={ctx.raiz} q={ctx.q} />}
  </LabShell>;
}

function Inventario({ raiz, q }: { raiz: string; q: string }) {
  const [d, setD] = useState<{ resumen: Record<string, number>; parametros: P[] } | null>(null), [error, setError] = useState("");
  useEffect(() => { let vivo = true; api(`${raiz}/parametros-inventario?${q}`).then(x => { if (vivo) setD(x); }).catch(e => { if (vivo) setError((e as Error).message); }); return () => { vivo = false; }; }, [raiz, q]);
  if (error) return <Aviso error={error} ok="" />;
  if (!d) return <p role="status">Cargando…</p>;
  return <div className="space-y-3">
    <p role="status" data-testid="parametros-resumen">{Object.entries(d.resumen).map(([k, v]) => `${ETIQUETA[k]}: ${v}`).join(" · ")}</p>
    <div className={CLASE_TABLA}><table aria-label="Inventario de parámetros" className="w-full text-left text-sm"><thead><tr>{["Módulo", "Parámetro", "Alcance", "Estado", "Cantidad", "Vigencia", "Falta"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d.parametros.map(p => <tr key={p.id} data-testid={`parametro-${p.id}`} className="border-t border-[var(--border)]"><td className="p-2">{p.modulo}</td><td className="p-2" title={p.nota}>{p.nombre}{p.requerido ? " *" : ""}</td><td className="p-2">{p.alcance === "ENTIDAD" ? "Entidad" : "Empresa"}</td><td className="p-2">{ETIQUETA[p.estado]}</td><td className="p-2">{p.cantidad}</td><td className="p-2">{p.vigencia}</td><td className="p-2">{p.faltantes.join("; ") || "—"}</td></tr>)}</tbody></table></div>
    <p className="text-sm" role="note">* Parámetro requerido para operar la entidad. El inventario no modifica ninguna configuración.</p>
  </div>;
}

function Accesos({ raiz, q }: { raiz: string; q: string }) {
  const [d, setD] = useState<{ instalada: boolean; filas: A[]; retencion: string } | null>(null), [error, setError] = useState("");
  useEffect(() => { let vivo = true; api(`${raiz}/accesos?${q}`).then(x => { if (vivo) setD(x); }).catch(e => { if (vivo) setError((e as Error).message); }); return () => { vivo = false; }; }, [raiz, q]);
  if (error) return <Aviso error={error} ok="" />;
  if (!d) return <p role="status">Cargando…</p>;
  if (!d.instalada) return <p role="status">La bitácora de accesos no está instalada en esta base.</p>;
  return <div className="space-y-3">
    {!d.filas.length ? <p>No hay accesos registrados para esta entidad.</p> : <div className={CLASE_TABLA}><table aria-label="Accesos registrados" className="w-full text-left text-sm"><thead><tr>{["Fecha", "Usuario", "Entidad", "Módulo", "Recurso", "Acción", "Resultado"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d.filas.map(f => <tr key={f.id} className="border-t border-[var(--border)]"><td className="p-2">{f.creadoEn}</td><td className="p-2">{f.usuario ?? f.usuarioId}</td><td className="p-2">{f.entidadId ?? "—"}</td><td className="p-2">{f.modulo}</td><td className="p-2">{f.recurso}</td><td className="p-2">{f.accion}</td><td className="p-2">{f.resultado}</td></tr>)}</tbody></table></div>}
    <p className="text-sm" role="note">{d.retencion}</p>
  </div>;
}
