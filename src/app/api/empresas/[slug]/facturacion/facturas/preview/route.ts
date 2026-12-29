import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantFacturacion } from "@/lib/tenant";
import { previsualizarFactura } from "@/lib/facturacion/facturas";
import { fact4CamposSchema, resolverEntradaFact4 } from "@/lib/facturacion/entrada-fact4";
import { listarCuentasBancarias } from "@/lib/facturacion/contexto-factura";
import { AccesoFiscalB1, conAccionFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

type Ctx = { params: Promise<{ slug: string }> };

const previewSchema = z.object({
  clienteId: z.number().int().positive(),
  planes: z
    .array(
      z.object({
        planId: z.number().int().positive(),
        montoAsignado: z.number().nonnegative().optional(),
        // Tratamiento de IVA de ESTA línea, explícito (true = incluido en la tarifa, false = se agrega). Sin valor por defecto.
        precioIncluyeIva: z.boolean(),
      }),
    )
    .min(1)
    .max(200),
  ...fact4CamposSchema,
});

/**
 * FACT-2 — vista previa del borrador. Es un POST solo porque recibe la selección en el cuerpo: NO escribe nada
 * (sin transacción, sin auditoría, sin reservar viajes). El servidor revalida y recalcula todo; empresa, cliente,
 * estado, tarifa y ruta salen de la base de datos, nunca del payload. Mismo permiso que crear el borrador
 * (`facturacion:crear`), porque expone el cálculo previo a su creación.
 */
async function POST_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "crear");
  if (guard.error) return guard.error;

  const parsed = previewSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }

  try {
  return await conAccionFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, accion: "gestion" }, async ids => {
  const fact4 = await resolverEntradaFact4({
    slug,
    empresaId: guard.empresa.id,
    clienteId: parsed.data.clienteId,
    entrada: parsed.data,
  });
  if (!fact4.ok) return NextResponse.json({ error: fact4.error }, { status: fact4.status });
  const destino = fact4.datos.entidadId ?? (fact4.datos.cuentaBancariaId == null ? null :
    (await listarCuentasBancarias(guard.empresa.id)).find(c => c.id === fact4.datos.cuentaBancariaId)?.entidadId ?? null);
  if (destino == null || !ids.includes(destino)) throw new AccesoFiscalB1();

  const resultado = await previsualizarFactura(
    { empresaId: guard.empresa.id, usuarioId: guard.session.id, usuario: guard.session.username },
    { clienteId: parsed.data.clienteId, planes: parsed.data.planes, ...fact4.datos, entidadId: destino },
  );
  if (!resultado.ok) {
    return NextResponse.json({ error: resultado.error }, { status: resultado.status });
  }
  return NextResponse.json(resultado.preview, { headers: { "Cache-Control": "private, no-store" } });
  });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: "Sin autorización fiscal." }, { status: 403 });
    return NextResponse.json({ error: "No se pudo generar la vista previa." }, { status: 503 });
  }
}

export const POST = protegerSaturacion(POST_b10);
