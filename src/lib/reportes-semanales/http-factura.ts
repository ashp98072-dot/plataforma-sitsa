import { NextResponse } from "next/server";
import type { requireRepSem } from "./autorizacion";
import { origenPermitido } from "./http-borradores";
import { leerCuerpo } from "./http-exportacion";
import { permisosEnEntidad } from "./http-aprobacion";
import type * as aprobacion from "./aprobacion";
import type { ActorAprob } from "./aprobacion";
import type { ProveedorFiscalTx } from "./fiscal-tx";
import type { PoolInfra } from "./infra-servicio";
import type { generarBorradorDesdeReporte, consultarFacturasDeReporte } from "@/lib/facturacion/desde-reporte";

/**
 * MIL-ACEL-07 (F7) — HTTP del borrador de factura de un reporte APROBADO. Empresa y usuario salen de la SESIÓN; el cuerpo solo trae condición de pago y fecha.
 * Exige DOS autorizaciones independientes: `facturar_reportes` sobre la entidad del reporte (Reportes Semanales) y `facturacion:crear` (módulo Facturación).
 * Nunca emite ni certifica. Repetir la petición es seguro (idempotente): devuelve la misma factura con `reutilizada: true`.
 */
export type TenantFacturacion = (slug: string, accion: "crear" | "ver") => Promise<{ error: Response } | { error?: undefined; session: { id: number; username: string }; empresa: { id: number } }>;
export type DepsFactura = {
  guard: typeof requireRepSem;
  tenantFacturacion: TenantFacturacion;
  pool: () => PoolInfra;
  entidadDelReporte: typeof aprobacion.entidadDelReporte;
  fiscal: () => Promise<ProveedorFiscalTx>;
  generar: typeof generarBorradorDesdeReporte;
  consultar: typeof consultarFacturasDeReporte;
};
const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (cuerpo: unknown, status = 200) => NextResponse.json(cuerpo, { status, headers: NO_STORE });
const idRuta = (s: string) => (/^[1-9]\d{0,9}$/.test(s) ? Number(s) : null);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const noEncontrado = () => json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404);

async function resolver(slug: string, idTxt: string, accion: "facturar_reportes" | "ver_reportes", tenantAccion: "crear" | "ver", deps: DepsFactura) {
  const tf = await deps.tenantFacturacion(slug, tenantAccion); if (tf.error) return { error: tf.error } as const;
  const base = await deps.guard(slug, "ver_reportes"); if (base.error) return { error: base.error } as const;
  const id = idRuta(idTxt); if (id === null) return { error: noEncontrado() } as const;
  const entidadId = await deps.entidadDelReporte(deps.pool(), base.empresa.id, base.entidadIds, id);
  if (entidadId === null) return { error: noEncontrado() } as const;       // reporte ajeno o sin autorización fiscal ≡ inexistente
  const permisos = await permisosEnEntidad(slug, entidadId, deps.guard);
  if (!permisos.has(accion)) return { error: json({ error: "No tienes permiso para esta acción sobre la entidad del reporte.", codigo: "SIN_PERMISO_EXPLICITO" }, 403) } as const;
  const actorAprob: ActorAprob = { usuarioId: base.session.id, empresaId: base.empresa.id, entidadIds: [entidadId], alcanceEntidadIds: base.entidadIds, fiscal: await deps.fiscal(), permisos };
  return { id, empresaId: base.empresa.id, actorAprob, tf, permisos } as const;
}

export async function responderGenerarFactura(slug: string, idTxt: string, req: Request, deps: DepsFactura): Promise<Response> {
  if (!origenPermitido(req)) return json({ error: "Origen no permitido." }, 403);
  const cuerpo = (await leerCuerpo(req)) ?? {};
  const cp = cuerpo.condicionPago; const fe = cuerpo.fechaEmision;
  if (cp !== undefined && cp !== "CREDITO" && cp !== "CONTADO") return json({ error: "Condición de pago no válida.", codigo: "VALIDACION" }, 400);
  if (cp === "CONTADO") return json({ error: "Al contado requiere cuenta bancaria; genera el borrador a crédito y edítalo en Facturación.", codigo: "VALIDACION" }, 400);
  if (fe !== undefined && fe !== null && (typeof fe !== "string" || !FECHA.test(fe))) return json({ error: "Fecha de emisión no válida.", codigo: "VALIDACION" }, 400);
  const r = await resolver(slug, idTxt, "facturar_reportes", "crear", deps); if ("error" in r && r.error) return r.error;
  if (!("tf" in r)) return noEncontrado();
  try {
    const res = await deps.generar({ empresaId: r.empresaId, usuarioId: r.tf.session.id, usuario: r.tf.session.username }, r.id,
      { fiscal: await deps.fiscal(), actorAprob: r.actorAprob, condicionPago: cp as "CREDITO" | undefined, fechaEmision: (fe as string | null | undefined) ?? null });
    if (res.estado === "BLOQUEADA") return json({ error: res.mensaje, codigo: res.codigo, ...(res.lineasSinIva ? { lineasSinIva: res.lineasSinIva } : {}) }, res.status);
    return json({ facturaId: res.facturaId, lineas: res.lineas, reutilizada: res.estado === "REUTILIZADA", estadoFactura: "Borrador" }, res.estado === "CREADA" ? 201 : 200);
  } catch (e) { console.error("[reportes-semanales/factura] generar:", e instanceof Error ? e.message : "error"); return json({ error: "No se pudo completar la operación." }, 500); }
}

export async function responderFacturasDeReporte(slug: string, idTxt: string, deps: DepsFactura): Promise<Response> {
  const r = await resolver(slug, idTxt, "ver_reportes", "ver", deps); if ("error" in r && r.error) return r.error;
  if (!("tf" in r)) return noEncontrado();
  try { return json({ facturas: await deps.consultar(r.empresaId, r.id), puedeGenerar: r.permisos.has("facturar_reportes") }); }
  catch (e) { console.error("[reportes-semanales/factura] consultar:", e instanceof Error ? e.message : "error"); return json({ error: "No se pudo consultar." }, 500); }
}
