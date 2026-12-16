import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest } from '@/lib/contabilidad/ambito';
import { cuerpo, json, manejarError } from '@/lib/contabilidad/http-comun';
import { acreditarVencimiento, consultarCondiciones, guardarCondicion, rectificarVencimiento } from '@/lib/contabilidad/cxc/condiciones';
type Contexto = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Contexto) {
  const g = await requireTenantCxc((await ctx.params).slug, 'cxc_cuentas', 'ver'); if (g.error) return g.error;
  try { return json(await consultarCondiciones(g.empresa.id, ambitoDesdeRequest(req,g.session), new URL(req.url).searchParams.get('clienteId'))); }
  catch (e) { return manejarError(e,'cxc-condiciones'); }
}
export async function POST(req: Request, ctx: Contexto) {
  const g = await requireTenantCxc((await ctx.params).slug, 'cxc_cobros', 'editar'); if (g.error) return g.error;
  try { const d = await cuerpo(req), a = ambitoDesdeRequest(req,g.session);
    if (d.accion === 'condicion') return json(await guardarCondicion(g.empresa.id,a,d),201);
    if (d.accion === 'vencimiento') return json(await acreditarVencimiento(g.empresa.id,a,d),201);
    if (d.accion === 'rectificacion') return json(await rectificarVencimiento(g.empresa.id,a,d),201);
    return json({error:'Acción inválida.'},400);
  } catch (e) { return manejarError(e,'cxc-condiciones'); }
}
