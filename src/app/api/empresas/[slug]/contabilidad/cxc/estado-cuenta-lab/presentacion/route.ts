import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from 'next/server';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { AccesoFiscalB1, conAccionFiscalB1 } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { esLaboratorioTx } from '@/lib/contabilidad/motor';
import { estadoCuentaLab } from '@/lib/contabilidad/cxc/estado-cuenta-lab';
import { ErrorPresentacion, PLANTILLAS_SINTETICAS, presentacionAExcel, presentarEstadoCuenta } from '@/lib/contabilidad/cxc/estado-cuenta-presentacion-lab';
const headers = { 'Cache-Control': 'private, no-store' };
const fechaValida = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
/** MIL-ACEL-CIERRE-01 P1-A (E09): presentación configurable (vista previa JSON o Excel) del estado de cuenta; mismas guardas que la consulta (tenant, B1 de consulta, laboratorio). Solo lectura. */
async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const g = await requireTenantCxc((await ctx.params).slug, 'cxc_cuentas', 'ver'); if (g.error) return g.error;
  try {
    const entidadId = ambitoDesdeRequest(req, g.session).entidadId;
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== 'object') return NextResponse.json({ error: 'Cuerpo inválido.' }, { status: 400, headers });
    const cliente = Number(b.clienteId), moneda = String(b.moneda ?? '');
    if (!Number.isSafeInteger(cliente) || cliente < 1 || !['GTQ', 'USD'].includes(moneda)) return NextResponse.json({ error: 'Cliente o moneda inválidos.' }, { status: 400, headers });
    if ((b.desde != null && !fechaValida(b.desde)) || (b.hasta != null && !fechaValida(b.hasta)) || (b.formato != null && b.formato !== 'xlsx')) return NextResponse.json({ error: 'Período o formato inválidos.' }, { status: 400, headers });
    const config = typeof b.plantilla === 'string' ? PLANTILLAS_SINTETICAS[b.plantilla] : b.configuracion;
    if (!config) return NextResponse.json({ error: 'Indica una plantilla o una configuración.' }, { status: 400, headers });
    return await conAccionFiscalB1({ empresaId: g.empresa.id, entidadId, usuarioId: g.session.id, accion: 'consulta' }, async (_ids, c) => {
      if (!await esLaboratorioTx(c)) return NextResponse.json({ error: 'Laboratorio no disponible.' }, { status: 404, headers });
      const estado = await estadoCuentaLab(c, g.empresa.id, entidadId, cliente, moneda, { desde: b.desde as string | undefined, hasta: b.hasta as string | undefined });
      const p = presentarEstadoCuenta(estado, config);
      if (b.formato === 'xlsx') return new Response(new Uint8Array(await presentacionAExcel(p, cliente, moneda)), { headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="estado-cuenta-presentacion-laboratorio.xlsx"' } });
      return NextResponse.json(p, { headers });
    });
  } catch (e) {
    if (e instanceof ErrorPresentacion) return NextResponse.json({ error: e.message, codigo: e.codigo }, { status: 400, headers });
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: e.message }, { status: 403, headers });
    return errorAmbito(e) ?? NextResponse.json({ error: 'No se pudo presentar el estado de cuenta.' }, { status: 500, headers });
  }
}

export const POST = protegerSaturacion(POST_b10);
