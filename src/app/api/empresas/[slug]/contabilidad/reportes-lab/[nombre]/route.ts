import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "@/lib/contabilidad/ambito";
import { csv, json, manejarError, NO_STORE } from "@/lib/contabilidad/http-comun";
import { csvReporteAnticipos, reporteAnticipos } from "@/lib/contabilidad/reportes/anticipos-clientes";
import { csvComprasVentas, reporteComprasVentas } from "@/lib/contabilidad/reportes/compras-ventas";
import { bancosVsMayor, csvBancosMayor, csvProveedoresMayor, proveedoresVsMayor } from "@/lib/contabilidad/reportes/auxiliares-mayor";
import { proyeccionFlujoAExcel, proyeccionFlujoLab } from "@/lib/contabilidad/reportes/flujo-efectivo-lab";
import { diferenciaCarteraMayor } from "@/lib/contabilidad/notas/diferencia-cartera-mayor";
import { conciliacionCarteraContable } from "@/lib/contabilidad/cxc/conciliacion-cartera-contable-lab";

/** MIL-CONSOL-02 Bloque B — reportes de conciliación auxiliar-vs-Mayor (solo lectura, B1 consulta): `anticipos-clientes` y `cartera-mayor`. */
const PARAMS = ["entidad", "hasta", "desde", "cliente", "formato", "corte", "granularidad", "periodos"];
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string; nombre: string }> }): Promise<NextResponse> {
  const { slug, nombre } = await ctx.params;
  const g = await requireTenantModulo(slug, "contabilidad", false);
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!PARAMS.includes(k) || sp.getAll(k).length !== 1) throw new AccesoContable("Parámetro no admitido o repetido.", 400);
    const fo = sp.get("formato"); if (fo != null && fo !== "csv" && !(fo === "xlsx" && nombre === "flujo-efectivo")) throw new AccesoContable("Formato de salida no admitido.", 400);
    const cli = sp.get("cliente"); if (cli != null && !/^[1-9]\d{0,9}$/.test(cli)) throw new AccesoContable("Cliente inválido.", 400);
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id;
    if (nombre === "anticipos-clientes") {
      const r = await reporteAnticipos(e, ambito, { hasta: sp.get("hasta") ?? undefined, clienteId: cli ? Number(cli) : undefined });
      return fo === "csv" ? csv(csvReporteAnticipos(r), "anticipos-clientes.csv") : json({ reporte: r });
    }
    if (nombre === "cartera-mayor") {
      const r = await diferenciaCarteraMayor(e, ambito);
      if (fo === "csv") return csv(["# Cartera (auxiliar) vs Mayor de Clientes (laboratorio)", "concepto,monto", `auxiliar_cartera,${r.auxiliarCartera}`, `mayor_clientes,${r.mayorClientes ?? ""}`, `diferencia,${r.diferencia ?? ""}`, `efecto_neto_notas,${r.efectoNetoNotas}`, `residuo_no_explicado,${r.residuoNoExplicado ?? ""}`, `estado,${r.estado}`].join("\n"), "cartera-vs-mayor.csv");
      return json({ reporte: r });
    }
    if (nombre === "cartera-contable") {
      const r = await conciliacionCarteraContable(e, ambito);
      if (fo === "csv") return csv(["# Cartera contabilizada vs Mayor de Clientes y exposición pendiente (laboratorio)", "concepto,documentos,saldo", ...r.porClase.map(x => `${x.clase},${x.documentos},${x.saldo}`), `cartera_contabilizada,,${r.carteraContabilizada}`, `mayor_clientes,,${r.mayorClientes ?? ""}`, `diferencia,,${r.diferencia ?? ""}`, `notas_sin_asiento,,${r.notasSinAsiento}`, `residuo_no_explicado,,${r.residuoNoExplicado ?? ""}`, `exposicion_comercial_pendiente,,${r.exposicionComercialPendiente}`, `estado,,${r.estado}`].join("\n"), "cartera-contable.csv");
      return json({ reporte: r });
    }
    if (nombre === "compras-ventas") {
      const hasta = sp.get("hasta") ?? new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10), desde = sp.get("desde") ?? `${hasta.slice(0, 4)}-01-01`;
      const r = await reporteComprasVentas(e, ambito, { desde, hasta }); return fo === "csv" ? csv(csvComprasVentas(r), "compras-ventas.csv") : json({ reporte: r });
    }
    if (nombre === "flujo-efectivo") {
      const per = sp.get("periodos"); if (per != null && !/^[1-9]\d?$/.test(per)) throw new AccesoContable("Períodos inválidos.", 400);
      const r = await proyeccionFlujoLab(e, ambito, { corte: sp.get("corte") ?? undefined, granularidad: sp.get("granularidad") ?? undefined, periodos: per ? Number(per) : undefined });
      if (fo === "xlsx") return new NextResponse(new Uint8Array(await proyeccionFlujoAExcel(r)), { headers: { ...NO_STORE, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="flujo-efectivo.xlsx"' } });
      return json({ reporte: r });
    }
    if (nombre === "proveedores-mayor") { const r = await proveedoresVsMayor(e, ambito); return fo === "csv" ? csv(csvProveedoresMayor(r), "proveedores-mayor.csv") : json({ reporte: r }); }
    if (nombre === "bancos-mayor") {
      const hasta = sp.get("hasta") ?? new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10), desde = sp.get("desde") ?? `${hasta.slice(0, 4)}-01-01`;
      const r = await bancosVsMayor(e, ambito, { desde, hasta }); return fo === "csv" ? csv(csvBancosMayor(r), "bancos-mayor.csv") : json({ reporte: r });
    }
    throw new AccesoContable("Reporte no encontrado.", 404);
  } catch (err) { return manejarError(err, "reportes-lab"); }
}

export const GET = protegerSaturacion(GET_b10);
