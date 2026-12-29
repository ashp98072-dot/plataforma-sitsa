import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { servicioReconciliacionFiscal } from "@/lib/facturacion/servicio-reconciliacion-fiscal";

type Ctx = { params: Promise<{ slug: string; ruta?: string[] }> };
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * D11/D12 (MIL-CONSOL-11, laboratorio): reconciliación fiscal con el proveedor SIMULADO. GET = facturacion:ver; POST = facturacion:emitir.
 * Empresa y usuario salen de la sesión; la entidad solo filtra dentro de la empresa. Sin servicio registrado (producción, sin bandera de laboratorio) responde 503.
 */
async function manejar(req: Request, ctx: Ctx, metodo: "GET" | "POST") {
  const { slug, ruta = [] } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, metodo === "GET" ? "ver" : "emitir");
  if (guard.error) return guard.error;
  const svc = servicioReconciliacionFiscal();
  if (!svc) return NextResponse.json({ error: "La reconciliación fiscal simulada no está disponible en este entorno." }, { status: 503, headers: NO_STORE });
  const empresaId = guard.empresa.id, actor = { empresaId, usuarioId: guard.session.id, usuario: guard.session.username };
  const sp = new URL(req.url).searchParams, ent = sp.get("entidad"), entidadId = ent == null || ent === "" ? null : Number(ent);
  if (entidadId !== null && (!Number.isSafeInteger(entidadId) || entidadId < 1)) return NextResponse.json({ error: "Entidad inválida." }, { status: 400, headers: NO_STORE });
  const cuerpo = metodo === "POST" ? ((await req.json().catch(() => ({}))) as Record<string, unknown>) : {};
  try {
    const [a] = ruta;
    let r: unknown;
    if (metodo === "GET" && a === "historial") r = { historial: await svc.historial(empresaId, { entidadId }) };
    else if (metodo === "GET" && a === "inciertos") r = await svc.inciertos(empresaId, entidadId);
    else if (metodo === "GET" && a === "programa") r = { programa: await svc.programa(empresaId) };
    else if (metodo === "GET" && a === "numeracion") { if (entidadId === null) return NextResponse.json({ error: "Indica la entidad." }, { status: 400, headers: NO_STORE }); r = { series: await svc.numeracion(empresaId, entidadId) }; }
    else if (metodo === "POST" && a === "ejecutar") r = await svc.ejecutar(actor, { limite: cuerpo.limite, entidadId });
    else if (metodo === "POST" && a === "programa") r = { programa: await svc.guardarPrograma(actor, { intervaloMinutos: cuerpo.intervaloMinutos, limite: cuerpo.limite, habilitado: cuerpo.habilitado }) };
    else if (metodo === "POST" && a === "planificada") r = await svc.ejecutarSiCorresponde(actor);
    else return NextResponse.json({ error: "Ruta no encontrada." }, { status: 404, headers: NO_STORE });
    return NextResponse.json(r, { headers: NO_STORE });
  } catch (e) {
    const x = e as { codigo?: string; status?: number; message?: string };
    return NextResponse.json({ error: x.status ? x.message : "No se pudo completar la operación.", codigo: x.codigo }, { status: x.status ?? 500, headers: NO_STORE });
  }
}
const GET_b10 = (req: Request, ctx: Ctx) => manejar(req, ctx, "GET");
const POST_b10 = (req: Request, ctx: Ctx) => manejar(req, ctx, "POST");

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
