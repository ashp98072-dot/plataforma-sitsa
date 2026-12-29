import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantProgramacionExportar } from "@/lib/tenant";
import {
  calcularKpisReporte,
  filtrosReporteDesdeUrl,
  obtenerReporteViajesParaExportar,
  type PlanReporte,
} from "@/lib/tms/reportes-viajes";
import { tablaAExcel, tablaAPdf } from "@/lib/rrhh/export-files";
import { ahoraLocal, formatearTimestampVisible, hoyLocal } from "@/lib/rrhh/dates";
import { filaReporteDiario, filaReporteDiarioOperativo, HEADERS_REPORTE_DIARIO, HEADERS_REPORTE_DIARIO_OPERATIVO, totalValorViajes } from "@/lib/tms/reporte-diario-viajes";
import { reporteViajesHistorialPdf } from "@/lib/tms/reporte-viajes-historial-pdf";
import { ETIQUETA_TC, etiquetaOrigenTc } from "@/lib/tms/tc-viaje-shared";
import { badgeLiquidacion } from "@/lib/tms/liquidacion-viaje-shared";
import { ETIQUETA_SUBTOTAL_COMERCIAL } from "@/lib/tms/resumen-liquidacion-shared";
import { textoPilotos } from "@/lib/tms/piloto-extra-comun";
import { ETIQUETA_VEHICULO_SOLICITADO, textoVehiculoSolicitado } from "@/lib/tms/vehiculo-solicitado";
import { nombreArchivoPlanesViajes, planesViajesAExcel } from "@/lib/tms/planes-viajes-excel";
import { cuadrillaDePlanes } from "@/lib/tms/cuadrilla";
import type { IntegranteCuadrilla } from "@/lib/tms/cuadrilla-contrato";

type Ctx = { params: Promise<{ slug: string }> };

function moneda(v: number | null): string {
  if (v == null) return "Pendiente";
  return `Q${v.toLocaleString("es-GT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * TMS-REPORTES-1 (Fase I/J) — reutiliza los exportadores genéricos ya
 * existentes (tablaAExcel/tablaAPdf, src/lib/rrhh/export-files.ts) en vez
 * de crear un generador nuevo. Columnas base = referencia del Excel real
 * de Operaciones ("REPORTE DE VIAJES...xlsx"), más las columnas
 * adicionales pedidas (código, estado, llegada, km, evidencias,
 * referencia, cierre). "Consumo de combustible" y "Equipo asignado"
 * quedan documentados como limitación de datos — ver reporte del ticket.
 */
function filaExcel(p: PlanReporte): string[] {
  return [
    p.fechaPlan,
    p.cliente ?? "—",
    p.unidadTipo ? `${p.unidadTipo}${p.unidadCapacidad ? ` · ${p.unidadCapacidad}` : ""}` : "—",
    p.placa ?? "—",
    p.tipoTraslado ?? "—",
    p.diasRuta != null ? String(p.diasRuta) : "—",
    p.horaSalida ? p.horaSalida.replace("T", " ") : "—",
    p.kmRecorridos != null ? String(p.kmRecorridos) : "—",
    "—", // Consumo de combustible: sin fuente real por viaje (ver auditoría del ticket)
    // Con piloto extra la celda queda "Principal / Extra"; sin extra, exactamente como antes.
    textoPilotos(p.piloto, p.pilotoExtra) || "—",
    p.auxiliares[0] ?? "—",
    p.auxiliares[1] ?? "—",
    p.tarifaComercial != null ? String(p.tarifaComercial) : "Pendiente",
    // RUTAS-TARIFARIO-MULTIPLE-UNIDAD-RECURRENTE-1 (§3) — ruta y tarifa
    // realmente usada (snapshot del viaje, no la tarifa vigente hoy).
    p.rutaCodigo ?? "—",
    p.tarifaNombre ?? "—",
    p.tarifaMontoSnapshot != null ? String(p.tarifaMontoSnapshot) : "—",
    // Adicionales
    p.codigo,
    p.estado,
    p.horaLlegada ? p.horaLlegada.replace("T", " ") : "—",
    p.kmSalida != null ? String(p.kmSalida) : "—",
    p.kmLlegada != null ? String(p.kmLlegada) : "—",
    String(p.evidencias),
    p.referenciaCliente ?? "—",
    p.cerradoEn ? p.cerradoEn.replace("T", " ") : "—",
    p.cerradoPor ?? "—",
    // FACT-1-TMS-REPORTES (Fase G) — puede repetirse totalFactura/
    // totalPagadoFactura/saldoFactura entre varias filas cuando comparten
    // factura (multiviaje): correcto para lectura visual, ver nota en
    // el encabezado/subtítulo del archivo — NUNCA sumar esta columna
    // directamente para totales (usar el KPI de la pantalla).
    p.estadoFacturacion,
    p.numeroFactura ?? "—",
    (p.montoFacturadoViaje ?? p.montoBorradorViaje) != null ? String(p.montoFacturadoViaje ?? p.montoBorradorViaje) : "—",
    p.estadoFinancieroFactura ?? "—",
    p.totalFactura != null ? String(p.totalFactura) : "—",
    p.totalPagadoFactura != null ? String(p.totalPagadoFactura) : "—",
    p.saldoFactura != null ? String(p.saldoFactura) : "—",
    // TMS-TC-PLANES-REPORTES-1 — al FINAL (no se renombra ni se mueve ninguna columna existente).
    // Sin TC: celda vacía. Placa = snapshot histórico (o texto externo si es Tercerizado).
    p.tcPlaca ?? "",
    etiquetaOrigenTc(p.tcOrigen),
    // PROGRAMACION-VEHICULO-SOLICITADO — al FINAL (no se mueve ninguna columna existente). Separado de
    // "Equipo asignado"/"Identificación vehículo" (la unidad REAL). Sin dato (históricos): "—".
    textoVehiculoSolicitado(p.vehiculoSolicitado),
    // TMS FASE 5 — al FINAL (no se mueve ninguna columna existente). Columnas SEPARADAS: tarifa base («Valor del viaje»,
    // arriba), cargos adicionales vigentes y subtotal comercial ANTES de impuestos (sin IVA; no es total de factura). Los
    // costos internos/gastos no se exportan aquí ni intervienen en el subtotal.
    p.cargosAdicionales?.total ?? "0.00",
    p.subtotalComercial ?? "Pendiente",
    badgeLiquidacion(p.liquidacion, p.estado)?.texto ?? "—",
  ];
}

const HEADERS_EXCEL = [
  "Fecha", "Cliente", "Equipo asignado", "Identificación vehículo", "Tipo viaje",
  "Días ruta", "Hora salida", "Km recorridos", "Consumo combustible",
  "Piloto", "Auxiliar 1", "Auxiliar 2", "Valor del viaje",
  "Ruta", "Tarifa (nombre)", "Monto tarifa usado",
  "Código plan", "Estado", "Hora llegada", "Km salida", "Km llegada",
  "Evidencias", "Referencia cliente", "Fecha cierre", "Cerrado por",
  // Fase G — "Total/Total pagado/Saldo factura" son valores DE LA FACTURA
  // COMPLETA y se repiten en cada viaje que comparte esa factura
  // (multiviaje) — información visual válida, NUNCA una base para sumar
  // totales fila por fila (para eso está el KPI de la pantalla, que
  // cuenta cada factura una sola vez). Nombres de columna explícitos en
  // vez de una fila de nota — tablaAExcel (compartido con otros
  // exportadores) no soporta un subtítulo, y una fila de nota rompería el
  // invariante "exporta exactamente N filas" ya probado.
  "Estado facturación", "Número factura", "Monto facturado viaje",
  "Estado cobro factura", "Total factura", "Total pagado factura", "Saldo factura",
  ETIQUETA_TC, "Origen TC",
  ETIQUETA_VEHICULO_SOLICITADO,
  "Cargos adicionales", ETIQUETA_SUBTOTAL_COMERCIAL, "Estado liquidación",
];

async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantProgramacionExportar(slug);
  if (guard.error) return guard.error;

  const url = new URL(req.url);
  if (process.env.MIL06_ESTADOS_LAB === "si" && (url.searchParams.has("estadoCobro") || url.searchParams.has("estadoFacturacion") || url.searchParams.get("vista") !== "diario")) {
    return NextResponse.json({ error: "La exportación financiera requiere autorización fiscal y todavía no está disponible en el exportador operativo." }, { status: 403 });
  }
  const formato = url.searchParams.get("formato") === "pdf" ? "pdf" : "xlsx";
  const vistaDiario = url.searchParams.get("vista") === "diario";
  const filtros = filtrosReporteDesdeUrl(url);

  // CORRECCIÓN PR #112 (HALLAZGO 3): exporta TODO el rango filtrado — ya
  // no el LIMIT 2000 silencioso. Si el volumen excede el máximo seguro
  // sin un filtro que lo acote, se rechaza con un mensaje claro (nunca
  // se trunca sin avisar).
  const resultado = await obtenerReporteViajesParaExportar(guard.empresa.id, filtros);
  if (!resultado.ok) {
    return NextResponse.json({ error: resultado.error }, { status: 400 });
  }
  const planes = resultado.planes;
  // CORRECCIÓN PR #112 (HALLAZGO 2): fecha/hora de Guatemala explícita —
  // nunca el timezone implícito del proceso del servidor.
  const fecha = hoyLocal();

  if (formato === "pdf") {
    if (vistaDiario) {
      const total = totalValorViajes(planes);
      const lab = process.env.MIL06_ESTADOS_LAB === "si";
      const buffer = await tablaAPdf({
        title: "Reporte diario de viajes",
        subtitle: `${guard.empresa.nombre} · ${filtros.fechaDesde ?? "Inicio"} a ${filtros.fechaHasta ?? "Hoy"} · ${planes.length} viaje(s)${lab ? "" : ` · Total ${moneda(total)}`}`,
        headers: lab ? HEADERS_REPORTE_DIARIO_OPERATIVO : HEADERS_REPORTE_DIARIO,
        rows: planes.map(p => lab ? filaReporteDiarioOperativo(p) : filaReporteDiario(p)),
        layout: "landscape",
        modo: "tabla",
      });
      return new NextResponse(new Uint8Array(buffer), {
        headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="reporte-diario-viajes-${fecha}.pdf"`, "Cache-Control": "private, no-store" },
      });
    }
    const kpi = calcularKpisReporte(planes);
    const buffer = await reporteViajesHistorialPdf({
      empresaNombre: guard.empresa.nombre,
      generadoEn: formatearTimestampVisible(ahoraLocal()),
      filtros,
      kpis: kpi,
      planes,
    });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="reporte-viajes-${fecha}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  // PLANES / VIAJES — libro formateado (una fila por viaje, TODO el filtro) para el botón «Exportar Excel» de Planes / Viajes. El libro de «Reportes»
  // (abajo) no cambia. Misma autorización (programacion:exportar), mismos filtros y mismos límites de volumen que el resto de este exportador.
  if (url.searchParams.get("vista") === "planes") {
    const cuadrillaPorPlan = new Map<number, IntegranteCuadrilla[]>();
    try {
      for (let i = 0; i < planes.length; i += 500) {
        const lote = await cuadrillaDePlanes(guard.empresa.id, planes.slice(i, i + 500).map((p) => p.id));
        for (const [id, c] of lote) cuadrillaPorPlan.set(id, c);
      }
    } catch (e) {
      // Instalación sin la tabla de cuadrilla: la columna sale vacía (no se rompe la exportación).
      if ((e as { code?: string })?.code !== "ER_NO_SUCH_TABLE") throw e;
    }
    const buffer = await planesViajesAExcel(planes, cuadrillaPorPlan);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${nombreArchivoPlanesViajes(filtros, fecha)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  if (vistaDiario) {
    const lab = process.env.MIL06_ESTADOS_LAB === "si";
    const buffer = await tablaAExcel({ sheetName: "Reporte diario", headers: lab ? HEADERS_REPORTE_DIARIO_OPERATIVO : HEADERS_REPORTE_DIARIO, rows: planes.map(p => lab ? filaReporteDiarioOperativo(p) : filaReporteDiario(p)) });
    return new NextResponse(new Uint8Array(buffer), {
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="reporte-diario-viajes-${fecha}.xlsx"`, "Cache-Control": "private, no-store" },
    });
  }

  const buffer = await tablaAExcel({
    sheetName: "Viajes",
    headers: HEADERS_EXCEL,
    rows: planes.map(filaExcel),
  });
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="reporte-viajes-${fecha}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = protegerSaturacion(GET_b10);
