import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireTenantRrhh } from "@/lib/tenant";
import {
  calcularCuadre,
  listarLineas,
  obtenerPeriodo,
} from "@/lib/rrhh/planillas";
import {
  etiquetaFormaPago,
  etiquetaTipoContrato,
} from "@/lib/rrhh/contratos-pago";

type Ctx = { params: Promise<{ slug: string; id: string }> };

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantRrhh(slug, "planillas", "ver");
  if (guard.error) return guard.error;
  const periodoId = Number(id);
  if (!Number.isFinite(periodoId)) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }
  const periodo = await obtenerPeriodo(guard.empresa.id, periodoId);
  if (!periodo) {
    return NextResponse.json({ error: "Periodo no encontrado." }, { status: 404 });
  }
  const lineas = await listarLineas(guard.empresa.id, periodoId);
  const cuadre = calcularCuadre(lineas);

  const wb = new ExcelJS.Workbook();
  wb.creator = "SITSA Plataforma";
  const ws = wb.addWorksheet("Planilla");
  ws.addRow([
    "Empresa",
    guard.empresa.nombre,
    "Periodo",
    periodo.codigo,
    `${periodo.fechaInicio} → ${periodo.fechaFin}`,
    periodo.estado,
    periodo.autorizadoEn ? "PLANILLA AUTORIZADA" : "PLANILLA NO AUTORIZADA",
    periodo.autorizadoPor ?? "",
    periodo.autorizadoEn ?? "",
  ]);
  ws.addRow([]);
  ws.addRow([
    "Código",
    "Nombre",
    "DPI",
    "Tipo contrato",
    "Forma pago",
    "Sueldo base",
    "Bono incentivo",
    "Bono herramientas",
    "Otros ingresos",
    "IGSS laboral 4.83%",
    "Aporte patronal est. IGSS+IRTRA+INTECAP 12.67%",
    "Descuentos",
    "ISR",
    "Neto a pagar",
    "Estado pago",
    "Ref. pago",
    "Días pagados",
  ]);
  ws.getRow(3).font = { bold: true };
  for (const l of lineas) {
    ws.addRow([
      l.codigoEmpleado,
      l.nombreEmpleado,
      l.dpi,
      etiquetaTipoContrato(l.tipoContrato),
      etiquetaFormaPago(l.formaPago),
      l.sueldoBase,
      l.bonoIncentivo,
      l.bonoHerramientas,
      l.otrosIngresos,
      l.igssLaboral,
      l.igssPatronal,
      l.descuentos,
      l.isr,
      l.neto,
      l.estadoPago,
      l.refPago,
      l.devengo ? l.devengo.diasDevengados : "",
    ]);
  }

  const cu = wb.addWorksheet("Cuadre");
  cu.addRow(["Cuadre de nómina — Guatemala (operativo)"]);
  cu.addRow([]);
  cu.addRow(["Forma de pago", "Cantidad", "Neto", "Pagado", "Pendiente"]);
  cu.getRow(3).font = { bold: true };
  for (const forma of ["transferencia", "cheque", "efectivo"] as const) {
    const b = cuadre.porFormaPago[forma];
    cu.addRow([
      etiquetaFormaPago(forma),
      b.cantidad,
      b.neto,
      b.pagado,
      b.pendiente,
    ]);
  }
  cu.addRow([]);
  cu.addRow(["Totales", "", ""]);
  cu.addRow(["Empleados", cuadre.totales.empleados]);
  cu.addRow(["Formales (IGSS)", cuadre.totales.formales]);
  cu.addRow(["Outsourcing", cuadre.totales.outsourcing]);
  cu.addRow(["Sueldos base", cuadre.totales.sueldoBase]);
  cu.addRow(["Bonos", cuadre.totales.bonos]);
  cu.addRow(["Otros ingresos (prestaciones del periodo)", cuadre.totales.otrosIngresos]);
  cu.addRow(["IGSS laboral retenido", cuadre.totales.igssLaboral]);
  cu.addRow(["Aporte patronal estimado IGSS + IRTRA + INTECAP (costo empresa)", cuadre.totales.igssPatronal]);
  cu.addRow(["Descuentos", cuadre.totales.descuentos]);
  cu.addRow(["ISR", cuadre.totales.isr]);
  cu.addRow(["Neto a pagar", cuadre.totales.neto]);
  cu.addRow(["Ya pagado", cuadre.totales.pagado]);
  cu.addRow(["Pendiente de pago", cuadre.totales.pendiente]);
  cu.addRow([]);
  cu.addRow([
    "Notas",
    "IGSS laboral 4.83% y aporte patronal estimado 12.67% (IGSS patronal 10.67% + IRTRA 1% + INTECAP 1%) sobre sueldo ordinario (sin bono incentivo). Outsourcing no calcula IGSS. ISR se calcula automáticamente (proyección anual SAT) y es ajustable manualmente por línea si hace falta. En periodos de Quincena 1/Quincena 2 el sueldo, los bonos y el IGSS se calculan por los días realmente devengados (base 30 días/mes; ingreso o baja a mitad de período = proporcional; ver «Días pagados») y el ISR se aplica una vez al mes. Exportar y cruzar con planilla electrónica IGSS.",
  ]);

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const filename = `planilla-${periodo.codigo.replace(/[^\w.-]+/g, "_")}.xlsx`;
  return new NextResponse(buf, {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = protegerSaturacion(GET_b10);
