"use client";

import { useCallback, useEffect, useState, useRef, type FormEvent } from "react";
import { useParams } from "next/navigation";
import { CapturaPartida } from "@/components/contabilidad/captura-partida";
import { libroUnicoActivo } from "@/lib/contabilidad/seleccion-libro";
import { ConsultaPartidas } from "@/components/contabilidad/consulta-partidas";

type Entidad = { id: number; codigo: string; nombre: string; activa: number; puede_editar?: number };
async function respuesta(res: Response) {
  const data = await res.json().catch(() => ({ error: "Respuesta inválida del servidor." }));
  if (!res.ok) throw new Error(data.error || "No se pudo completar la operación.");
  return data;
}
export default function ContabilidadPage() {
  const slug = String(useParams().slug);
  return <SeleccionContable key={slug} slug={slug} />;
}
function SeleccionContable({ slug }: { slug: string }) {
  const [entidades, setEntidades] = useState<Entidad[]>([]);
  const [seleccion, setSeleccion] = useState("");
  const [admin, setAdmin] = useState(false);
  const [escritura, setEscritura] = useState(false);
  const [idempotenciaLab, setIdempotenciaLab] = useState(false);
  const [sesionLab, setSesionLab] = useState<{usuarioId:number;empresaId:number;id:string}|null>(null);
  const [error, setError] = useState("");
  const [empresa, setEmpresa] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/empresas/${slug}/contabilidad/entidades`, { cache: "no-store", signal: controller.signal })
      .then(respuesta).then((data) => {
        if (controller.signal.aborted) return;
        const activas = data.entidades.filter((e: Entidad) => Number(e.activa) === 1);
        setEntidades(activas);
        setSeleccion(libroUnicoActivo(activas));
        setEmpresa(data.empresa?.nombre ?? "");
        setAdmin(data.puedeAdministrar === true);
        setEscritura(data.puedeEscribir === true);
        setIdempotenciaLab(data.idempotenciaLab === true);
        setSesionLab(data.sesionLab ?? null);
      }).catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [slug]);
  const entidad = entidades.find((e) => String(e.id) === seleccion);
  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">Contabilidad{empresa ? ` — ${empresa}` : ""}</h1>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/bancos`}>Consultar cuentas bancarias contables</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/tesoreria`}>Tesorería (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/centros-costo`}>Centros de costo (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/monedas`}>Multimoneda (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/reportes-fiscales`}>Reportes fiscales (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/migracion`}>Herramientas de migración (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/reportes-financieros`}>Reportes financieros — jerarquía, anticipos y cartera (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/migracion-neutral`}>Migración operativa — formatos neutrales (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/notas-fiscales`}>Notas de crédito y débito — neutrales (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/activos-presupuestos`}>Activos fijos y presupuestos (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/operaciones`}>Operaciones → Contabilidad (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/numeraciones`}>Numeraciones configurables (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/catalogo-grupos`}>Catálogo por grupos 1–5 (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/roles-cuentas`}>Cuentas por rol (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/flujo-efectivo`}>Proyección de flujo de efectivo (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/importacion-extractos`}>Importación de extractos bancarios (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/estados-entre-entidades`}>Estados entre entidades (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/devoluciones-compra`}>Devoluciones de compra (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/ajustes`}>Ajustes contables (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/reconciliacion-fiscal`}>Reconciliación y numeración fiscal (laboratorio)</a>
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/tesoreria-adjuntos`}>Adjuntos financieros — documentos de respaldo (laboratorio)</a>
    <p>Se usa la empresa donde ingresaste. Los permisos se administran en Administración → Usuarios.</p>
    {entidades.length > 1 ? <label>Libro contable <select aria-label="Libro contable" value={seleccion} onChange={(e) => setSeleccion(e.target.value)} className="rounded border border-[var(--border)] bg-[var(--input)] p-2">
      <option value="">Seleccionar libro</option>
      {entidades.map((e) => <option key={e.id} value={e.id}>{e.codigo} — {e.nombre}</option>)}
    </select></label> : entidad && <p>Libro contable: {entidad.codigo} — {entidad.nombre}</p>}
    {entidades.length > 1 && <p className="text-sm">Cada libro es independiente. KT y Mónaco no comparten cuentas ni partidas.</p>}
    {!entidades.length && !error && <p className="text-sm">Si no hay libros disponibles, Admin debe configurarlos. No se crean ni reasignan datos automáticamente.</p>}
    <a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad/estados`}>Estados financieros, cierre y saldos iniciales (laboratorio)</a>
    {admin && <a className="text-sm underline" href={`/e/${slug}/contabilidad/entidades`}>Configurar libros contables</a>}
    {error && <p role="alert" className="text-red-500">{error}</p>}
    {idempotenciaLab && !sesionLab && <p role="alert">Inicia sesión nuevamente para habilitar la recuperación segura de partidas.</p>}
    {entidad && <LibroContable key={`${entidad.id}:${sesionLab?.id ?? ''}`} slug={slug} entidadId={entidad.id} puedeEditar={escritura && (!idempotenciaLab || !!sesionLab)} idempotenciaLab={idempotenciaLab} sesionLab={sesionLab} />}
  </div>;
}
function LibroContable({ slug, entidadId, puedeEditar, idempotenciaLab, sesionLab }: { slug: string; entidadId: number; puedeEditar: boolean; idempotenciaLab:boolean; sesionLab:{usuarioId:number;empresaId:number;id:string}|null }) {
  const base = `/api/empresas/${slug}/contabilidad`;
  const api = useCallback((tipo: string) => `${base}/${tipo}?entidad=${entidadId}`, [base, entidadId]);
  const vivo = useRef(true);
  const enviando = useRef(false);
  const [ocupado, setOcupado] = useState(false);
  const [cuentas, setCuentas] = useState<Record<string, unknown>[]>([]);
  const [asientos, setAsientos] = useState<Record<string, unknown>[]>([]);
  const [cxp, setCxp] = useState<Record<string, unknown>[]>([]);
  const [codigo, setCodigo] = useState("");
  const [nombre, setNombre] = useState("");
  const [tipo, setTipo] = useState("Activo");
  const [msg, setMsg] = useState("");
  const [pendiente, setPendiente] = useState(idempotenciaLab);
  const clavePendiente = `mil06-asiento:${sesionLab?.usuarioId}:${sesionLab?.empresaId}:${entidadId}:${sesionLab?.id}`;
  useEffect(() => { if (!idempotenciaLab) return; const timer=setTimeout(()=>setPendiente(sessionStorage.getItem(clavePendiente)!==null),0); return ()=>clearTimeout(timer); },[clavePendiente,idempotenciaLab]);

  const cargar = useCallback((signal?: AbortSignal) => Promise.all(
    ["cuentas", "asientos", "cxp"].map((tipo) => fetch(api(tipo), { cache: "no-store", signal }).then(respuesta)),
  ), [api]);
  const mostrar = useCallback((datos: Awaited<ReturnType<typeof cargar>>) => {
    if (!vivo.current) return;
    const [c, a, cp] = datos;
    setCuentas(c.cuentas); setAsientos(a.asientos); setCxp(cp.cxp);
  }, []);
  const fallo = useCallback((e: unknown) => {
    if (!vivo.current) return;
    setCuentas([]); setAsientos([]); setCxp([]);
    setMsg(e instanceof Error ? e.message : "Error de conexión.");
  }, []);
  useEffect(() => {
    vivo.current = true;
    const controller = new AbortController();
    cargar(controller.signal).then((datos) => {
      if (!controller.signal.aborted) mostrar(datos);
    }).catch((e) => { if (!controller.signal.aborted) fallo(e); });
    return () => { vivo.current = false; controller.abort(); };
  }, [cargar, mostrar, fallo]);

  async function guardar(tipoRegistro: string, body: Record<string, unknown>) {
    if (!puedeEditar || enviando.current) return false;
    enviando.current = true; setOcupado(true); setMsg("");
    try {
      let enviado=body;
      if (tipoRegistro==='asientos' && idempotenciaLab) {
        if (sessionStorage.getItem(clavePendiente)) throw Error('Recupera primero la partida pendiente.');
        enviado={...body,operacion:crypto.randomUUID()};
        sessionStorage.setItem(clavePendiente,JSON.stringify(enviado)); setPendiente(true);
      }
      const res = await fetch(api(tipoRegistro), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(enviado) });
      if(tipoRegistro==='asientos' && idempotenciaLab && res.status===400) {sessionStorage.removeItem(clavePendiente);setPendiente(false);}
      const data = await respuesta(res);
      if (tipoRegistro==='asientos' && idempotenciaLab) {sessionStorage.removeItem(clavePendiente);setPendiente(false);}
      if (!vivo.current) return false;
      setMsg(data.mensaje); await cargar().then(mostrar).catch(fallo); return true;
    } catch (e) { if (vivo.current) setMsg(e instanceof Error ? e.message : "Error de conexión."); return false; }
    finally { enviando.current = false; if (vivo.current) setOcupado(false); }
  }
  async function recuperarPartida() {
    if (!puedeEditar || ocupado || enviando.current) return;
    const body=sessionStorage.getItem(clavePendiente); if(!body)return;
    enviando.current=true;setOcupado(true);setMsg('');
    try {const data=await fetch(api('asientos'),{method:'POST',headers:{'Content-Type':'application/json'},body}).then(respuesta);sessionStorage.removeItem(clavePendiente);setPendiente(false);setMsg(data.mensaje);await cargar().then(mostrar).catch(fallo);}
    catch(e){setMsg(e instanceof Error?e.message:'No se pudo recuperar la partida.');}
    finally{enviando.current=false;if(vivo.current)setOcupado(false);}
  }
  async function crearCuenta(e: FormEvent) {
    e.preventDefault();
    if (await guardar("cuentas", { codigo, nombre, tipo })) { setCodigo(""); setNombre(""); }
  }
  return (
    <><fieldset disabled={!puedeEditar || ocupado} className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Contabilidad</h1>
        <p className="text-sm text-[var(--muted)]">
          Plan de cuentas y asientos de la entidad seleccionada. Cuentas por cobrar y Cuentas por pagar tienen su propia pantalla en el menú de Contabilidad.
          Captura de partidas disponible. Períodos, reversos e importación desde Milenium siguen pendientes.
        </p>
      </div>

      <form onSubmit={crearCuenta} className="flex flex-wrap gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
        <input className="rounded border border-[var(--border)] bg-[var(--input)] px-2 py-1" placeholder="Código" value={codigo} onChange={(e) => setCodigo(e.target.value)} required />
        <input className="rounded border border-[var(--border)] bg-[var(--input)] px-2 py-1" placeholder="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required />
        <select className="rounded border border-[var(--border)] bg-[var(--input)] px-2 py-1" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {["Activo", "Pasivo", "Capital", "Ingreso", "Gasto"].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <button className="rounded bg-[var(--accent)] px-3 py-1 text-sm">Crear cuenta</button>
      </form>

      {puedeEditar && pendiente && <div role="status"><p>Hay una partida pendiente de confirmar. Recupera la misma operación antes de registrar otra.</p><button type="button" onClick={recuperarPartida}>Recuperar partida pendiente</button>{' '}<button type="button" onClick={()=>{if(confirm('Consulta primero el Diario para verificar si se registró. ¿Descartar únicamente la recuperación guardada en esta pestaña?')){sessionStorage.removeItem(clavePendiente);setPendiente(false);}}}>Descartar recuperación local</button></div>}
      {puedeEditar && !pendiente && <CapturaPartida cuentas={cuentas.filter((c) => Number(c.activa) === 1).map((c) => ({ id: Number(c.id), codigo: String(c.codigo), nombre: String(c.nombre) }))} ocupado={ocupado} guardar={(body) => guardar("asientos", body)} />}

      {!puedeEditar && <p>Acceso de solo lectura.</p>}
      {msg ? <p role="status" className="text-sm">{msg}</p> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[var(--border)] p-4">
          <h2 className="font-medium">Cuentas</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {cuentas.map((c) => (
              <li key={String(c.id)}>
                {String(c.codigo)} — {String(c.nombre)} ({String(c.tipo)})
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border border-[var(--border)] p-4">
          <h2 className="font-medium">Registros manuales de CxP — legado, solo lectura ({cxp.length})</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {cxp.map((r) => (
              <li key={String(r.id)}>
                {String(r.proveedor)} · Q{Number(r.saldo).toFixed(2)} · {String(r.estado)}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </fieldset>
      <ConsultaPartidas key={api("asientos")} url={api("asientos")} asientos={asientos} />
    </>
  );
}
