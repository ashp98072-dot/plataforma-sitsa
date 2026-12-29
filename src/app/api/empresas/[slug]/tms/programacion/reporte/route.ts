import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { errorRangoProgramacion } from "@/lib/tms/programacion-rango";
import type { RowDataPacket } from "mysql2";
import { query } from "@/lib/db";
import { cuadrillaDePlanes } from "@/lib/tms/cuadrilla";
import { textoCuadrilla } from "@/lib/tms/cuadrilla-contrato";
import { requireTenantModulo } from "@/lib/tenant";
import { listarParadasDePlanes } from "@/lib/tms/paradas";
import { tablaAExcel, tablaAPdf } from "@/lib/rrhh/export-files";
import { formatearCuadrillaExcel } from "@/lib/tms/programacion-excel-cuadrilla";
import { textoCuadrillaPdf } from "@/lib/tms/programacion-cuadrilla-pdf";
import { formatearHora12 } from "@/lib/tms/hora-formato";
import { configuracionPdfProgramacion } from "@/lib/tms/programacion-pdf-anchos";
import { pilotoExtraDePlanes, textoPilotos } from "@/lib/tms/piloto-extra";

type Ctx = { params: Promise<{ slug: string }> };

// VIAT-4b: abreviatura de 3 letras, confirmado contra el Excel real
// (Libro1.xlsx / hoja PROGRAMACIÓN usa "AGO", no "Agosto").
const MESES = [
  "ENE", "FEB", "MAR", "ABR", "MAY", "JUN",
  "JUL", "AGO", "SEP", "OCT", "NOV", "DIC",
];

type AuxiliarOrdenado = { plan_id: number; nombre: string; orden: number };

/**
 * VIAT-4/VIAT-4b (puntos 8-10) — reporte TRADICIONAL de Programación, en
 * el orden EXACTO del Excel operativo actual: Mes, Día, Placa, Piloto,
 * Auxiliar 1, Auxiliar 2, Código, Cliente, Lugar de Carga, Hora, Lugar de
 * Descarga. A propósito NO incluye tarifa comercial, viáticos, datos
 * bancarios, contactos internos ni estados técnicos — este es el reporte
 * "tradicional"; una versión ampliada, si Operaciones la pide después, es
 * un endpoint/columnas aparte, no se mezcla aquí.
 *
 * "Código" sale de ruta_codigo_historico (fotografía histórica de la
 * ruta usada, no el código interno del viaje). Si el viaje no usó una
 * ruta del catálogo, la celda queda vacía (no se inventa un código).
 *
 * "Lugar de Descarga" sale de lugar_descarga_historico (VIAT-4b —
 * corrección tras revisar el Excel real: la columna H de "CODIGOS DATA"
 * es una descripción operativa completa de texto libre (formato tipo
 * "RUTA-X - punto1-punto2-punto3"), NO una lista de paradas). NUNCA se toma de
 * "primera parada" — las paradas estructuradas (tms_plan_paradas) siguen
 * existiendo intactas para seguimiento operativo/evidencia, pero esta
 * columna no depende de ellas.
 *
 * "Lugar de Carga" sí sigue viniendo de la parada tipo Carga
 * (tms_plan_paradas, texto congelado en el momento de guardar el viaje,
 * no un JOIN en vivo) — no tenía el mismo problema que Descarga.
 *
 * PROGRAMACION-REPORTES-FILTROS-1 — corrección: antes este endpoint SOLO
 * aceptaba fecha/fechaDesde/fechaHasta, así que el Excel/PDF "traicionaba"
 * cualquier otro filtro activo en el tablero de Programación (Estado,
 * Piloto, Unidad, Cliente) — programacion-client.tsx solo enviaba las
 * fechas del propio widget de reporte. Ahora acepta también estado/
 * piloto/unidad/cliente, con EXACTAMENTE el mismo criterio que
 * programacion-client.tsx usa para calcular `visibles` (el tablero) —
 * mismos nombres de filtro rápido, mismo match exacto por nombre/placa —
 * para que el archivo exportado sea siempre el mismo conjunto de viajes
 * que el usuario tiene filtrado en pantalla. "PendienteCierre" replica el
 * mismo criterio SQL que tms/planes?pendienteCierre=1 y
 * src/lib/tms/reportes-viajes.ts (SQL_PENDIENTE_CIERRE) — y, como en
 * ambos, ignora el rango de fechas a propósito (un pendiente antiguo
 * nunca debe desaparecer del reporte por quedar fuera del rango elegido).
 *
 * PROGRAMACION-EXPORT-PROGRAMADOS-FIX-1 — dos correcciones más:
 *   1) El cliente (programacion-client.tsx) ya no calcula fechaDesde/
 *      fechaHasta desde un eje de fecha propio del widget de exportación
 *      (podía quedar desincronizado del rango Hoy/Mañana/Semana
 *      realmente visible en el tablero — causa real del bug reportado:
 *      "la pantalla mostraba 2 Programados, el Excel devolvió otro
 *      conjunto"). Este endpoint no cambió su forma de recibir fecha/
 *      estado/piloto/unidad/cliente — el fix fue en quién arma esos
 *      query params, no en cómo se interpretan aquí.
 *   2) Columna "Código" (ruta_codigo_historico): se omite POR COMPLETO
 *      del Excel/PDF ÚNICAMENTE cuando estado=Programado — un viaje
 *      recién programado normalmente aún no tiene ruta de catálogo
 *      asociada. Para cualquier otro valor de estado (o sin estado) la
 *      columna se conserva exactamente igual que siempre.
 */
const ESTADOS_FILTRO_VALIDOS = new Set([
  "Programado",
  "En ruta",
  "Cerrado",
  "PendienteCierre",
  "sin_piloto",
  "sin_unidad",
  "sin_auxiliares",
]);

async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantModulo(slug, "tms");
  if (guard.error) return guard.error;

  const url = new URL(req.url);
  const formato = url.searchParams.get("formato") === "pdf" ? "pdf" : "xlsx";
  const fechaExacta = url.searchParams.get("fecha") || undefined;
  const fechaDesde = fechaExacta || url.searchParams.get("fechaDesde") || undefined;
  const fechaHasta = fechaExacta || url.searchParams.get("fechaHasta") || undefined;
  const rangoExplicito = url.searchParams.get("rango") === "1";
  if (rangoExplicito) {
    const error = errorRangoProgramacion(fechaDesde ?? "", fechaHasta ?? "");
    if (error) return NextResponse.json({ error }, { status: 400 });
  }

  const estadoRaw = url.searchParams.get("estado") || undefined;
  const estado = estadoRaw && ESTADOS_FILTRO_VALIDOS.has(estadoRaw) ? estadoRaw : undefined;
  const piloto = url.searchParams.get("piloto")?.trim() || undefined;
  const unidad = url.searchParams.get("unidad")?.trim() || undefined;
  const cliente = url.searchParams.get("cliente")?.trim() || undefined;

  // "PendienteCierre" ignora el rango de fechas a propósito (mismo
  // criterio que soloPendientesCierre en reportes-viajes.ts) — en
  // cualquier otro caso, sigue siendo obligatorio indicar fecha o rango.
  if (estado !== "PendienteCierre" && (!fechaDesde || !fechaHasta)) {
    return NextResponse.json(
      { error: "Indica una fecha específica o un rango (fechaDesde/fechaHasta)." },
      { status: 400 },
    );
  }

  const condiciones = ["p.empresa_id = ?"];
  const params: (string | number)[] = [guard.empresa.id];
  // En Rango el reporte replica el tablero activo (Cerrados siguen en Planes / Viajes).
  if (rangoExplicito) condiciones.push("p.estado <> 'Cerrado'");
  if (estado === "PendienteCierre") {
    condiciones.push(
      `(p.estado NOT IN ('Cerrado', 'Cancelado') AND EXISTS (
         SELECT 1 FROM flota_viajes fv
         WHERE fv.plan_id = p.id AND fv.empresa_id = p.empresa_id AND fv.estado = 'cerrado'
       ))`,
    );
  } else if (fechaDesde && fechaHasta) {
    condiciones.push("p.fecha_plan BETWEEN ? AND ?");
    params.push(fechaDesde, fechaHasta);
  }
  if (rangoExplicito && estado === "PendienteCierre") {
    condiciones.push("p.fecha_plan BETWEEN ? AND ?");
    params.push(fechaDesde!, fechaHasta!);
  }
  if (estado === "Programado" || estado === "En ruta" || estado === "Cerrado") {
    condiciones.push("p.estado = ?");
    params.push(estado);
  } else if (estado === "sin_piloto") {
    // Mismo criterio que el tablero: un viaje Tercerizado con piloto externo SÍ tiene piloto.
    condiciones.push("(p.piloto_id IS NULL AND (p.tipo_viaje <> 'Tercerizado' OR COALESCE(TRIM(p.piloto_externo_nombre), '') = ''))");
  } else if (estado === "sin_unidad") {
    condiciones.push("p.unidad_id IS NULL");
  } else if (estado === "sin_auxiliares") {
    // Un Tercerizado con auxiliares externos SÍ tiene auxiliares.
    condiciones.push("(NOT EXISTS (SELECT 1 FROM tms_plan_auxiliares pa WHERE pa.plan_id = p.id) AND (p.tipo_viaje <> 'Tercerizado' OR COALESCE(TRIM(p.auxiliares_externos), '') = ''))");
  }
  if (piloto) {
    // El filtro por piloto incluye los viajes donde esa persona es piloto EXTRA (además de principal).
    condiciones.push(
      `(pil.nombre = ? OR EXISTS (
         SELECT 1 FROM tms_plan_pilotos_adicionales x
         INNER JOIN tms_personal xp ON xp.id = x.personal_id
         WHERE x.plan_id = p.id AND xp.nombre = ?))`,
    );
    params.push(piloto, piloto);
  }
  if (unidad) {
    condiciones.push("u.placa = ?");
    params.push(unidad);
  }
  if (cliente) {
    condiciones.push("c.nombre = ?");
    params.push(cliente);
  }

  const rows = await query<RowDataPacket[]>(
    `SELECT p.id, DATE_FORMAT(p.fecha_plan, '%Y-%m-%d') AS fecha_plan,
            p.hora_carga, p.ruta_codigo_historico, p.lugar_descarga_historico,
            c.nombre AS cliente, u.placa, pil.nombre AS piloto,
            -- PROGRAMACION-VIAJES-TERCERIZADOS-1 — un viaje Tercerizado no
            -- tiene placa/piloto/auxiliares internos (u.placa/pil.nombre
            -- salen NULL de los JOIN de arriba, porque unidad_id/piloto_id
            -- son NULL a propósito): se completan con su propio snapshot
            -- de texto más abajo, nunca se dejan vacíos.
            p.tipo_viaje, p.piloto_externo_nombre, p.auxiliares_externos, p.unidad_externa_placa,
            -- PROGRAMACION-TC-CAJA-REMOLQUE-1 — TC del viaje, mismo concepto para
            -- ambos tipos: Tercerizado = snapshot externo; Propio = placa del TC
            -- interno (o su fotografía si el vehículo ya no existe).
            CASE WHEN p.tipo_viaje = 'Tercerizado' THEN p.tc_externo_placa
                 ELSE COALESCE(tcv.placa, p.tc_placa_historica) END AS tc
     FROM tms_planes_viaje p
     LEFT JOIN tms_clientes c ON c.id = p.cliente_id
     LEFT JOIN tms_unidades u ON u.id = p.unidad_id
     LEFT JOIN flota_vehiculos tcv ON tcv.id = p.tc_vehiculo_id
     LEFT JOIN tms_personal pil ON pil.id = p.piloto_id
     WHERE ${condiciones.join(" AND ")}
     ORDER BY p.fecha_plan, p.hora_carga, p.id`,
    params,
  );

  const planIds = rows.map((r) => Number(r.id));
  const [paradasMap, extraMap, auxRows] = await Promise.all([
    listarParadasDePlanes(planIds),
    // Piloto extra de todos los planes del reporte en UNA consulta.
    pilotoExtraDePlanes(planIds),
    planIds.length
      ? query<RowDataPacket[]>(
          `SELECT a.plan_id, per.nombre, a.orden
           FROM tms_plan_auxiliares a
           INNER JOIN tms_personal per ON per.id = a.personal_id
           WHERE a.plan_id IN (${planIds.map(() => "?").join(",")})
           ORDER BY a.plan_id, a.orden, a.id`,
          planIds,
        ).catch(() => [] as RowDataPacket[])
      : Promise.resolve([] as RowDataPacket[]),
  ]);

  const auxPorPlan = new Map<number, AuxiliarOrdenado[]>();
  for (const r of auxRows) {
    const pid = Number(r.plan_id);
    const list = auxPorPlan.get(pid) ?? [];
    list.push({ plan_id: pid, nombre: String(r.nombre), orden: Number(r.orden) });
    auxPorPlan.set(pid, list);
  }

  // PROGRAMACION-EXPORT-PROGRAMADOS-FIX-1 (punto 2): Operaciones pidió
  // que, ÚNICAMENTE cuando estado=Programado, la columna "Código" (ruta_
  // codigo_historico) se quite por completo del reporte — un viaje recién
  // programado normalmente todavía no tiene ruta de catálogo asociada, así
  // que esa columna casi siempre sale vacía y solo agrega ruido a esta
  // vista puntual. Para cualquier otro estado (Cerrado/En ruta/Cargado/
  // todos/etc.) la columna se conserva exactamente igual que antes — el
  // recorte es ESTRICTAMENTE por valor de `estado`, nunca global.
  const ocultarCodigo = estado === "Programado";
  const cuadrillaMap = await cuadrillaDePlanes(guard.empresa.id, planIds);
  const headers = ocultarCodigo
    ? ["Mes", "Día", "Placa", "TC", "Piloto", "Auxiliar 1", "Auxiliar 2", "Cliente", "Lugar de Carga", "Hora", "Lugar de Descarga"]
    : ["Mes", "Día", "Placa", "TC", "Piloto", "Auxiliar 1", "Auxiliar 2", "Código", "Cliente", "Lugar de Carga", "Hora", "Lugar de Descarga"];
  const mostrarCuadrilla = [...cuadrillaMap.values()].some((integrantes) => integrantes.length > 0);
  if (mostrarCuadrilla) headers.push("Cuadrilla");

  const dataRows = rows.map((r) => {
    const id = Number(r.id);
    const [anio, mes, dia] = String(r.fecha_plan).split("-").map(Number);
    void anio;
    const paradas = paradasMap.get(id) ?? [];
    const lugarCarga = paradas.find((p) => p.tipo === "Carga")?.lugar_nombre ?? "";
    // VIAT-4b: NUNCA "primera parada" — siempre el histórico congelado del viaje.
    const lugarDescarga = r.lugar_descarga_historico ? String(r.lugar_descarga_historico) : "";
    const hora = r.hora_carga ? String(r.hora_carga).slice(0, 5) : "";

    // PROGRAMACION-VIAJES-TERCERIZADOS-1 — un viaje Tercerizado nunca
    // tiene placa/piloto/auxiliares internos (unidad_id/piloto_id/
    // tms_plan_auxiliares quedan vacíos a propósito): se completan con su
    // propio snapshot de texto, nunca se dejan vacíos solo porque no
    // tengan id interno. Marca "(Tercerizado)" en Piloto — discreta,
    // agregada a la celda existente, sin una columna nueva que altere el
    // formato que Operaciones ya conoce.
    const esTercerizado = String(r.tipo_viaje ?? "Propio") === "Tercerizado";
    const placa = esTercerizado ? (r.unidad_externa_placa ? String(r.unidad_externa_placa) : "") : r.placa ? String(r.placa) : "";
    // Con piloto extra la celda queda "Principal / Extra"; sin extra, exactamente como antes.
    const piloto = esTercerizado
      ? `${r.piloto_externo_nombre ? String(r.piloto_externo_nombre) : ""}${r.piloto_externo_nombre ? " (Tercerizado)" : ""}`
      : textoPilotos(r.piloto ? String(r.piloto) : "", extraMap.get(id)?.nombre);
    const auxiliaresExternos = esTercerizado
      ? String(r.auxiliares_externos ?? "").split(/\r?\n/).map((n) => n.trim()).filter(Boolean)
      : [];
    const auxiliares = auxPorPlan.get(id) ?? [];
    const auxiliar1 = esTercerizado ? (auxiliaresExternos[0] ?? "") : (auxiliares[0]?.nombre ?? "");
    const auxiliar2 = esTercerizado ? (auxiliaresExternos[1] ?? "") : (auxiliares[1]?.nombre ?? "");

    const fila = [
      MESES[(mes ?? 1) - 1] ?? "",
      String(dia ?? ""),
      placa,
      // PROGRAMACION-TC-CAJA-REMOLQUE-1: columna compacta justo después de Placa; vacía si el viaje no lleva TC.
      r.tc ? String(r.tc) : "",
      piloto,
      auxiliar1,
      auxiliar2,
    ];
    if (!ocultarCodigo) fila.push(r.ruta_codigo_historico ? String(r.ruta_codigo_historico) : "");
    fila.push(r.cliente ? String(r.cliente) : "", lugarCarga, hora, lugarDescarga);
    if (mostrarCuadrilla) fila.push(textoCuadrilla(cuadrillaMap.get(id) ?? []));
    return fila;
  });

  const rango =
    estado === "PendienteCierre"
      ? "Pendientes de cierre (todas las fechas)"
      : fechaDesde === fechaHasta
        ? fechaDesde
        : `${fechaDesde} a ${fechaHasta}`;
  const filtrosAplicados = [
    estado ? `Estado: ${estado === "PendienteCierre" ? "Pendiente de cierre" : estado}` : null,
    piloto ? `Piloto: ${piloto}` : null,
    unidad ? `Unidad: ${unidad}` : null,
    cliente ? `Cliente: ${cliente}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const fecha = new Date().toISOString().slice(0, 10);

  if (formato === "pdf") {
    // PROGRAMACION-PDF-LEGIBILIDAD-1 — ajuste ÚNICAMENTE de esta salida (Excel
    // sigue igual, ver tablaAExcel más abajo con `dataRows` sin tocar): Hora
    // en 12h con AM/PM en una copia de las filas.
    // PROGRAMACION-PDF-ANCHOS-1 — el ancho se reparte como CONJUNTO (ver
    // programacion-pdf-anchos.ts): columnas compactas (Mes/Día/Placa/TC/Hora)
    // con ancho fijo suficiente y una sola línea, y el resto para las
    // columnas de texto con wrap controlado. Un `minWeight` aislado por
    // columna le quitaba ancho a las demás (Mes salía "SE…", Cliente
    // "SAUZALIT…"), por eso se reemplazó.
    const idxHora = headers.indexOf("Hora");
    const pdfCfg = configuracionPdfProgramacion(headers);
    const rowsPdf = dataRows.flatMap((fila) => {
      const copia = [...fila];
      if (idxHora >= 0 && copia[idxHora]) copia[idxHora] = formatearHora12(copia[idxHora]);
      const idxCuadrilla = headers.indexOf("Cuadrilla");
      if (idxCuadrilla < 0 || !copia[idxCuadrilla]) return [copia];
      // Una fila por integrante en PDF: evita una celda gigante que no cabe en una página.
      return copia[idxCuadrilla].split("\n").map((nombre, i) => {
        const continuacion = i === 0 ? [...copia] : copia.map(() => "");
        continuacion[idxCuadrilla] = textoCuadrillaPdf(nombre);
        return continuacion;
      });
    });
    const buf = await tablaAPdf({
      title: "PROGRAMACIÓN",
      subtitle: `${guard.empresa.nombre} · ${rango}${filtrosAplicados ? ` · ${filtrosAplicados}` : ""} · Generado ${new Date().toLocaleString("es-GT")}`,
      headers,
      rows: rowsPdf,
      layout: "landscape",
      modo: "tabla",
      weight: pdfCfg.weight,
      preserveSingleLine: pdfCfg.preserveSingleLine,
      maxLinesPorColumna: pdfCfg.maxLinesPorColumna,
    });
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="programacion-${fecha}.pdf"`,
      },
    });
  }

  const original = await tablaAExcel({ sheetName: "Programacion", headers, rows: dataRows });
  const buf = headers.includes("Cuadrilla") ? await formatearCuadrillaExcel(original) : original;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="programacion-${fecha}.xlsx"`,
    },
  });
}

export const GET = protegerSaturacion(GET_b10);
