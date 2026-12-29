import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from 'next/server';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { AccesoFiscalB1, conAccionFiscalB1 } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { ErrorAntiguedad, listarAntiguedadCxc, listarAntiguedadParaExportar } from '@/lib/facturacion/antiguedad-cxc';
import { filtrosAntiguedadDesdeParams } from '@/lib/facturacion/antiguedad-cxc-shared';
import { antiguedadAExcel } from '@/lib/facturacion/antiguedad-cxc-excel';

const headers = { 'Cache-Control': 'private, no-store' };
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const g = await requireTenantCxc((await ctx.params).slug, 'cxc_cuentas', 'ver');
  if (g.error) return g.error;
  try {
    const entidadId = ambitoDesdeRequest(req, g.session).entidadId;
    const sp = new URL(req.url).searchParams;
    const formatos = sp.getAll('formato');
    if (formatos.length > 1 || (formatos.length && formatos[0] !== 'xlsx')) return NextResponse.json({ error: 'Formato inválido.' }, { status: 400, headers });
    const exportar = formatos[0] === 'xlsx';
    const parsed = filtrosAntiguedadDesdeParams(sp, { permitirCorte: exportar });
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers });
    const filtros = { ...parsed.filtros, entidad: entidadId, entidadesPermitidas: [entidadId] };
    return await conAccionFiscalB1({ empresaId: g.empresa.id, usuarioId: g.session.id, entidadId, accion: 'consulta' }, async () => {
      if (!exportar) return NextResponse.json(await listarAntiguedadCxc(g.empresa.id, filtros), { headers });
      const resultado = await listarAntiguedadParaExportar(g.empresa.id, filtros, parsed.corte);
      if (!resultado.ok) return NextResponse.json({ error: resultado.error }, { status: 400, headers });
      const libro = await antiguedadAExcel(resultado.filas, resultado.totales, resultado.totalesPorMoneda, resultado.fechaCorte);
      return new NextResponse(new Uint8Array(libro), { headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="antiguedad-cxc.xlsx"' } });
    });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: e.message }, { status: 403, headers });
    if (e instanceof ErrorAntiguedad) return NextResponse.json({ error: e.message, codigo: e.codigo }, { status: e.status, headers });
    return errorAmbito(e) ?? NextResponse.json({ error: 'No se pudo consultar la antigüedad.' }, { status: 500, headers });
  }
}

export const GET = protegerSaturacion(GET_b10);
