import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantProgramacionExportar, requireTenantProgramacionOTms } from "@/lib/tenant";
import { filtrosReporteDesdeUrl, seleccionarPlanesFinancieros } from "@/lib/tms/reportes-viajes";
import { consultarFinanzasPlanes, type FacturaViajeFinanciera } from "@/lib/tms/finanzas-viajes";
import Decimal from "decimal.js";
import { ErrorCobro, transaccionCobro } from "@/lib/facturacion/cobros";
import { exigirLab } from "@/lib/contabilidad/reportes/estados-lab";
import { exigirAccesoTx } from "@/lib/facturacion/anticipos-lab";
import type { RowDataPacket } from "mysql2/promise";
import ExcelJS from "exceljs";
import { valorCeldaImporte } from "@/lib/facturacion/antiguedad-cxc-shared";
import { tablaAPdf } from "@/lib/rrhh/export-files";

const nota = "Facturas completas vinculadas a los viajes filtrados. Una factura compartida puede aparecer en distintos conjuntos; sus subtotales no son necesariamente aditivos. Saldos actuales.";

async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const url = new URL(req.url);
  const formato = url.searchParams.get("formato");
  if (formato && formato !== "xlsx" && formato !== "pdf") return NextResponse.json({ error: "Formato inválido." }, { status: 400 });
  const guard = formato ? await requireTenantProgramacionExportar(slug) : await requireTenantProgramacionOTms(slug, "ver");
  if (guard.error) return guard.error;
  if (process.env.MIL06_ESTADOS_LAB !== "si") return NextResponse.json({ error: "Resumen financiero disponible solo en el laboratorio." }, { status: 404 });
  if (url.searchParams.get("catalogo") === "1") {
    try {
      const entidades = await transaccionCobro(async c => {
        await exigirLab(c);
        const [rows] = await c.query<RowDataPacket[]>(`SELECT e.id,e.codigo,e.nombre FROM cont_entidades e
          JOIN cont_fiscal_autorizacion_lab a ON a.empresa_id=e.empresa_id AND a.entidad_id=e.id AND a.usuario_id=? AND a.vigente=1
          WHERE e.empresa_id=? AND e.activa=1 ORDER BY e.codigo`, [guard.session.id,guard.empresa.id]);
        for (const e of rows) await exigirAccesoTx(c,{empresaId:guard.empresa.id,usuarioId:guard.session.id,usuario:guard.session.username},Number(e.id),false);
        return rows.map(e=>({id:Number(e.id),codigo:String(e.codigo),nombre:String(e.nombre)}));
      });
      return NextResponse.json({entidades},{headers:{"Cache-Control":"private, no-store"}});
    } catch(e) {if(e instanceof ErrorCobro)return NextResponse.json({error:e.message},{status:e.status});return NextResponse.json({error:"No se pudieron consultar los libros autorizados."},{status:500});}
  }
  const entidad = Number(url.searchParams.get("entidad"));
  if (!Number.isSafeInteger(entidad) || entidad <= 0) return NextResponse.json({ error: "Selecciona una entidad fiscal válida." }, { status: 400 });
  const paginaDetalle = Number(url.searchParams.get("paginaDetalle") ?? "1");
  if (!Number.isSafeInteger(paginaDetalle) || paginaDetalle < 1 || paginaDetalle > 400) return NextResponse.json({ error: "Página de detalle inválida." }, { status: 400 });
  const filtros = filtrosReporteDesdeUrl(url);
  try {
    let facturas:FacturaViajeFinanciera[]=[];
    const resultado = await consultarFinanzasPlanes(guard.empresa.id, [], entidad,
      { usuarioId: guard.session.id, usuario: guard.session.username },
      c => seleccionarPlanesFinancieros(c, guard.empresa.id, filtros), f => { facturas=f; });
    // No propagar propiedades adicionales del lector a ninguna representación.
    const totales = resultado.map(t => ({ moneda:t.moneda, facturas:t.facturas, total:t.total, cobrado:t.cobrado, anticipado:t.anticipado, pendiente:t.pendiente }));
    if (!formato) {
      facturas.sort((a,b)=>a.facturaId-b.facturaId);
      const tamanoDetalle=50, totalDetalle=facturas.length;
      return NextResponse.json({ entidad, totales, nota, paginaDetalle, tamanoDetalle, totalDetalle, facturas:facturas.slice((paginaDetalle-1)*tamanoDetalle,paginaDetalle*tamanoDetalle).map(f=>({numero:f.numeroFactura??`Factura #${f.facturaId}`,moneda:f.moneda?.trim()||"SIN MONEDA",total:f.total,cobrado:f.cobrado,anticipado:f.anticipado,pendiente:new Decimal(f.total).minus(f.cobrado).minus(f.anticipado).toFixed(2)})) }, { headers: { "Cache-Control": "private, no-store" } });
    }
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
      // El alcance completo se imprime como subtítulo con ancho de página;
      // repetirlo en una columna estrecha recorta la advertencia.
      buffer = await tablaAPdf({ title: "Facturas vinculadas a viajes", subtitle: nota, headers: headers.slice(0, -1), rows: rows.map(row => row.slice(0, -1)), layout: "landscape", modo: "tabla" });
    }
    return new NextResponse(new Uint8Array(buffer), { headers: { "Content-Type": formato === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf", "Content-Disposition": `attachment; filename="finanzas-viajes.${formato}"`, "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof ErrorCobro) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof Error && (/máximo de 20000|filtro de estado de cobro/.test(e.message))) return NextResponse.json({ error: e.message }, { status: 400 });
    return NextResponse.json({ error: "No se pudo obtener el resumen financiero del laboratorio." }, { status: 500 });
  }
}

export const GET = protegerSaturacion(GET_b10);
