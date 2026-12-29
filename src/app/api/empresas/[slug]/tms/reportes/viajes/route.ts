import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantProgramacionOTms } from "@/lib/tenant";
import {
  contarReporteViajes,
  filtrosReporteDesdeUrl,
  obtenerKpisReporte,
  obtenerReporteViajes,
  LIMITE_PAGINA_DEFECTO,
  LIMITE_PAGINA_MAXIMO,
} from "@/lib/tms/reportes-viajes";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * TMS-REPORTES-1 — lectura: mismo permiso ya usado por TMS/Programación
 * (programacion:ver O tms:ver, requireTenantProgramacionOTms) — no se
 * crea un permiso nuevo. Los filtros se parsean en
 * src/lib/tms/reportes-viajes.ts (filtrosReporteDesdeUrl) para que este
 * endpoint y su exportador (export/route.ts) apliquen EXACTAMENTE el
 * mismo criterio.
 *
 * CORRECCIÓN PR #112 (HALLAZGO 3): el listado ya NO trae todo el
 * histórico filtrado a memoria (antes: LIMIT 2000 fijo, que podía
 * truncar la tabla, el Excel/PDF y el KPI sin avisar). Ahora:
 *   - el listado de la tabla es paginado server-side (page/pageSize) y
 *     devuelve totalReal para que la UI muestre "X–Y de Z";
 *   - el KPI se calcula con agregación SQL sobre TODO el filtro
 *     (obtenerKpisReporte), independiente de la página visible;
 *   - la exportación (export/route.ts) usa una función aparte que trae
 *     TODO el filtro, sin este límite de página.
 */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantProgramacionOTms(slug, "ver");
  if (guard.error) return guard.error;

  const url = new URL(req.url);
  const laboratorio = process.env.MIL06_ESTADOS_LAB === "si";
  if (laboratorio && (url.searchParams.has("estadoCobro") || url.searchParams.has("estadoFacturacion"))) {
    return NextResponse.json({ error: "Los filtros financieros requieren autorización fiscal y todavía no están disponibles en este listado." }, { status: 403 });
  }
  const filtros = filtrosReporteDesdeUrl(url);
  const pageRaw = Number(url.searchParams.get("page"));
  const pageSizeRaw = Number(url.searchParams.get("pageSize"));
  const page = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const pageSize =
    Number.isInteger(pageSizeRaw) && pageSizeRaw > 0
      ? Math.min(pageSizeRaw, LIMITE_PAGINA_MAXIMO)
      : LIMITE_PAGINA_DEFECTO;

  const [planes, kpi, totalReal] = await Promise.all([
    obtenerReporteViajes(guard.empresa.id, filtros, { limit: pageSize, offset: (page - 1) * pageSize }),
    obtenerKpisReporte(guard.empresa.id, filtros),
    contarReporteViajes(guard.empresa.id, filtros),
  ]);

  // Contrato cerrado: un campo nuevo no sale hasta que se revise expresamente.
  const camposOperativos = ["id", "codigo", "fechaPlan", "horaCarga", "estado", "pendienteCierre", "cerradoPor", "cerradoEn", "clienteId", "cliente", "rutaCodigo", "lugarDescargaHistorico", "referenciaCliente", "tipoTraslado", "regresoEstimado", "placa", "unidadTipo", "unidadCapacidad", "tcPlaca", "tcOrigen", "tcVehiculoId", "vehiculoSolicitado", "vehiculoSolicitadoPerfilId", "pilotoId", "piloto", "pilotoExtra", "auxiliares", "paradas", "evidencias", "horaSalida", "horaLlegada", "regresoReal", "cierreManual", "liquidacion", "kmSalida", "kmLlegada", "kmRecorridos", "diasRuta"];
  const kpiOperativo = ["totalViajes", "cerrados", "pendientesCierre", "enRuta", "cancelados", "totalEvidencias", "totalKmRecorridos"];
  const soloCampos = (valor: object, campos: string[]) => Object.fromEntries(campos.filter(clave => {
    if (!Object.hasOwn(valor, clave)) return false;
    const v=(valor as Record<string,unknown>)[clave];
    return v===null || typeof v==="string" || typeof v==="number" || typeof v==="boolean";
  }).map(clave => [clave, (valor as Record<string, unknown>)[clave]]));
  const planOperativo = (p: typeof planes[number]) => ({
    ...soloCampos(p, camposOperativos),
    auxiliares: Array.isArray(p.auxiliares) ? p.auxiliares.filter((v):v is string=>typeof v==="string") : [],
    paradas: Array.isArray(p.paradas) ? p.paradas.filter(v=>v!==null&&typeof v==="object"&&!Array.isArray(v)).map(parada => soloCampos(parada, ["id", "plan_id", "orden", "lugar_id", "lugar_nombre", "tipo", "requiere_evidencia", "evidencias"])) : [],
    liquidacion: p.liquidacion && typeof p.liquidacion==="object" && !Array.isArray(p.liquidacion) ? soloCampos(p.liquidacion, ["estado", "version", "reporteRecibido"]) : null,
  });
  return NextResponse.json(
    { planes: laboratorio ? planes.map(planOperativo) : planes, kpi: laboratorio ? soloCampos(kpi, kpiOperativo) : kpi, totalReal, page, pageSize },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = protegerSaturacion(GET_b10);
