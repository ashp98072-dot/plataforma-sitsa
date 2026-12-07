import { NextResponse } from "next/server";
import { requireTenantProgramacionExportar, requireTenantProgramacionOTms } from "@/lib/tenant";
import { filtrosReporteDesdeUrl, seleccionarPlanesFinancieros } from "@/lib/tms/reportes-viajes";
import { consultarFinanzasPlanes } from "@/lib/tms/finanzas-viajes";
import { ErrorCobro } from "@/lib/facturacion/cobros";
import ExcelJS from "exceljs";
import { valorCeldaImporte } from "@/lib/facturacion/antiguedad-cxc-shared";
import { tablaAPdf } from "@/lib/rrhh/export-files";

const nota = "Facturas completas vinculadas a los viajes filtrados. Una factura compartida puede aparecer en distintos conjuntos; sus subtotales no son necesariamente aditivos. Saldos actuales.";

export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const url = new URL(req.url);
  const formato = url.searchParams.get("formato");
  if (formato && formato !== "xlsx" && formato !== "pdf") return NextResponse.json({ error: "Formato inválido." }, { status: 400 });
  const guard = formato ? await requireTenantProgramacionExportar(slug) : await requireTenantProgramacionOTms(slug, "ver");
  if (guard.error) return guard.error;
  if (process.env.MIL06_ESTADOS_LAB !== "si") return NextResponse.json({ error: "Resumen financiero disponible solo en el laboratorio." }, { status: 404 });
  const entidad = Number(url.searchParams.get("entidad"));
  if (!Number.isSafeInteger(entidad) || entidad <= 0) return NextResponse.json({ error: "Selecciona una entidad fiscal válida." }, { status: 400 });
  const filtros = filtrosReporteDesdeUrl(url);
  try {
    const totales = await consultarFinanzasPlanes(guard.empresa.id, [], entidad,
      { usuarioId: guard.session.id, usuario: guard.session.username },
      c => seleccionarPlanesFinancieros(c, guard.empresa.id, filtros));
    if (!formato) return NextResponse.json({ entidad, totales, nota }, { headers: { "Cache-Control": "private, no-store" } });
    const headers = ["Moneda", "Facturas únicas", "Facturado", "Cobros ordinarios", "Anticipos aplicados", "Saldo pendiente", "Alcance"];
    const rows = totales.map(t => [t.moneda, String(t.facturas), t.total, t.cobrado, t.anticipado, t.pendiente, nota]);
    let buffer: Buffer;
    if (formato === "xlsx") {
      const libro = new ExcelJS.Workbook();
      const hoja = libro.addWorksheet("Finanzas viajes");
      hoja.addRow(headers).font = { bold: true };
      for (const t of totales) {
        const importes = [t.total, t.cobrado, t.anticipado, t.pendiente].map(valorCeldaImporte);
        if (importes.some(v => typeof v !== "number")) {
          return NextResponse.json({ error: "El importe excede la precisión numérica de Excel." }, { status: 422 });
        }
        const fila = hoja.addRow([t.moneda, t.facturas, ...importes, nota]);
        for (let i = 3; i <= 6; i++) fila.getCell(i).numFmt = "#,##0.00;[Red]-#,##0.00";
      }
      hoja.columns = [16, 18, 18, 18, 18, 18, 70].map(width => ({ width }));
      buffer = Buffer.from(await libro.xlsx.writeBuffer());
    } else {
      buffer = await tablaAPdf({ title: "Facturas vinculadas a viajes", subtitle: nota, headers, rows, layout: "landscape", modo: "tabla" });
    }
    return new NextResponse(new Uint8Array(buffer), { headers: { "Content-Type": formato === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf", "Content-Disposition": `attachment; filename="finanzas-viajes.${formato}"`, "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof ErrorCobro) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof Error && (/máximo de 20000|filtro de estado de cobro/.test(e.message))) return NextResponse.json({ error: e.message }, { status: 400 });
    return NextResponse.json({ error: "No se pudo obtener el resumen financiero del laboratorio." }, { status: 500 });
  }
}
