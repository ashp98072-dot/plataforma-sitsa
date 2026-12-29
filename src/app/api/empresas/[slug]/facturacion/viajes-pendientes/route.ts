import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { produccionReal } from "@/lib/homologacion/estado";
import { requireTenantFacturacion } from "@/lib/tenant";
import { listarViajesPendientes } from "@/lib/facturacion/facturas";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { asegurarSchemaClientes } from "@/lib/clientes/schema";
import { asegurarVinculosTmsClientes } from "@/lib/clientes/repository";

type Ctx = { params: Promise<{ slug: string }> };

/** Solo devuelve viajes con atribución fiscal vigente dentro del alcance autorizado. */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;
  // La apertura de esta lectura aún no está aprobada para producción (A+B1).
  if (produccionReal()) return NextResponse.json(
    { error: "La consulta de viajes facturables requiere atribución y autorización fiscal por entidad." },
    { status: 503, headers: { "Cache-Control": "private, no-store" } },
  );

  const p = new URL(req.url).searchParams;
  const entero = (nombre: string) => { const n = Number(p.get(nombre)); return Number.isSafeInteger(n) && n > 0 ? n : undefined; };
  const entidad = entero("entidad");
  if (p.has("entidad") && !entidad) return NextResponse.json({ error: "Entidad fiscal inválida." }, { status: 400 });
  const fecha = (nombre: string) => { const v = p.get(nombre); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined; };
  try {
    // Verificar permiso antes de preparar el puente, y revalidarlo después en
    // la transacción que lee. Nunca ejecutar DDL dentro de esa transacción.
    await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId: entidad }, async () => undefined);
    await asegurarSchemaClientes();
    await asegurarVinculosTmsClientes(guard.empresa.id);
    return await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId: entidad }, async entidadesPermitidas => {
      const resultado = await listarViajesPendientes(guard.empresa.id, {
        entidadesPermitidas, clienteId: entero("clienteId"), fechaDesde: fecha("fechaDesde"), fechaHasta: fecha("fechaHasta"),
        ruta: p.get("ruta")?.trim().slice(0, 80) || undefined, page: entero("page"), pageSize: entero("pageSize"),
      });
      return NextResponse.json({ viajes: resultado.items, totalReal: resultado.totalReal, page: resultado.page, pageSize: resultado.pageSize },
        { headers: { "Cache-Control": "private, no-store" } });
    });
  } catch (error) {
    if (error instanceof AccesoFiscalB1) return NextResponse.json({ error: "Sin autorización fiscal." }, { status: 403 });
    return NextResponse.json({ error: "No se pudo consultar los viajes facturables." }, { status: 503 });
  }
}

export const GET = protegerSaturacion(GET_b10);
