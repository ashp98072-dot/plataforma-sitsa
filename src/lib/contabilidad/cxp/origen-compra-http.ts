import { NextResponse } from "next/server";
import { requireTenantCxp } from "@/lib/tenant";
import { requireComprasRequerimientos } from "@/lib/compras/acceso";
import { ambitoDesdeRequest, errorAmbito, bloquearAmbito, AccesoContable } from "@/lib/contabilidad/ambito";
import { consultarOrigenCompra } from "./origen-compra";
import { listarOrigenesCompra } from "./origen-compra";
import { conTransaccionFactura, previsualizarFacturaTx, registrarFacturaTx } from "./facturas";
import { getPool } from '@/lib/db';
import type {PoolConnection} from 'mysql2/promise';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { autorizacionFiscalLabTx } from '@/lib/contabilidad/autorizacion-fiscal-lab';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import { documentoNormalizado, fechaIso, importe } from "./validacion";
import { ErrorCxp } from "./errores";
import Decimal from "decimal.js";

const json = (value: unknown, status: number) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
async function acceso(slug: string): Promise<Awaited<ReturnType<typeof requireTenantCxp>>> {
  const cxp = await requireTenantCxp(slug, "cxp_facturas", "ver", "Sin permiso para ver facturas de proveedores.");
  if (cxp.error) return cxp;
  const compras = await requireComprasRequerimientos(slug, "ver");
  if (compras.error) return compras;
  if (cxp.empresa.id !== compras.empresa.id || cxp.session.id !== compras.session.id) return { error: json({ error: "Acceso denegado." }, 403) };
  if(process.env.MIL06_ESTADOS_LAB === 'si') return cxp;
  // Fuera del laboratorio permanece bloqueado sin bypass.
  return { error: json({ error: "Preparación no disponible: falta aprobar la autorización individual por entidad.", codigo: "AUTORIZACION_ENTIDAD_PENDIENTE" }, 503) };
}
async function conOrigenLab<T>(req:Request,g:Exclude<Awaited<ReturnType<typeof acceso>>,{error:unknown}>,trabajo:(c:PoolConnection,entidad:number)=>Promise<T>) {
  const a=ambitoDesdeRequest(req,g.session);const c=await getPool().getConnection();
  try { await exigirLab(c); return await conTransaccionFactura(c,async()=>{
    await bloquearAmbito(c,g.empresa.id,a,false);
    if(!await autorizacionFiscalLabTx(c,g.empresa.id,a.entidadId,g.session.id))throw new AccesoContable('Sin autorización fiscal sintética vigente.',403);
    return trabajo(c,a.entidadId);
  }); } finally { c.destroy(); }
}
function error(e: unknown) {
  if (e instanceof ErrorCxp) return json({ error: e.message, codigo: e.codigo }, e.status);
  return errorAmbito(e) ?? json({ error: "No se pudo completar la consulta." }, 500);
}
export async function listarOrigenesCompraHttp(req: Request, slug: string) {
  const g = await acceso(slug); if (g.error) return g.error;
  try {
    const a = ambitoDesdeRequest(req, g.session);
    const params = new URL(req.url).searchParams;
    const q = params.get("q") ?? ""; const raw = params.get("pagina") ?? "1";
    if (params.getAll("q").length > 1 || params.getAll("pagina").length > 1 || q.length > 100 || !/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > 10000) return json({ error: "Búsqueda inválida." }, 400);
    return json(await conOrigenLab(req,g,(c)=>listarOrigenesCompra(g.empresa.id,a.entidadId,q,Number(raw),c)), 200);
  }
  catch (e) { return error(e); }
}
export async function previsualizarOrigenCompraHttp(req: Request, slug: string, requerimiento: string, linea: string) {
  const g = await acceso(slug); if (g.error) return g.error;
  if (![requerimiento, linea].every(s => /^[1-9]\d*$/.test(s) && Number(s) <= 2147483647)) return json({ error: "Origen no encontrado." }, 404);
  try {
    const a = ambitoDesdeRequest(req, g.session);
    const b = await req.json().catch(() => null);
    if (!b || typeof b !== "object" || Array.isArray(b)) return json({ error: "Datos inválidos." }, 400);
    const documento = documentoNormalizado(b.serie, b.numero);
    const fechaDocumento = fechaIso(b.fechaDocumento, "Fecha del documento");
    if (b.fechaVencimiento) { const v = fechaIso(b.fechaVencimiento, "Fecha de vencimiento"); if (v < fechaDocumento) return json({ error: "El vencimiento no puede ser anterior a la fecha del documento." }, 400); }
    const baseNeto = importe(b.baseNeto, "Base neta");
    const ivaMonto = importe(b.ivaMonto, "IVA", { permitirCero: true });
    const result=await conOrigenLab(req,g,async c=>{const origen=await consultarOrigenCompra(g.empresa.id,a.entidadId,Number(requerimiento),Number(linea),c);
      if(!origen)throw new AccesoContable('Origen no encontrado.',404);
      const calculo=await previsualizarFacturaTx(c,g.empresa.id,a.entidadId,{proveedorId:origen.proveedorId,serie:documento.serie,numero:documento.numero,fechaDocumento,baseNeto,ivaMonto});
      return {origen,calculo,diferencia:new Decimal(calculo.totalDocumento).minus(origen.totalReferencia).toFixed(2)};});
    return json(result,200);
  } catch (e) { return error(e); }
}
export async function origenCompraHttp(req: Request, slug: string, requerimiento: string, linea: string) {
  const cxp = await acceso(slug);
  if (cxp.error) return cxp.error;
  const valido = (s: string) => /^[1-9]\d*$/.test(s) && Number(s) <= 2147483647;
  if (!valido(requerimiento) || !valido(linea)) return json({ error: "Origen no encontrado." }, 404);
  try {
    const ambito = ambitoDesdeRequest(req, cxp.session);
    const origen = await conOrigenLab(req,cxp,c=>consultarOrigenCompra(cxp.empresa.id, ambito.entidadId, Number(requerimiento), Number(linea),c));
    return origen ? json({ origen }, 200) : json({ error: "Origen no encontrado." }, 404);
  } catch (e) {
    return errorAmbito(e) ?? json({ error: "No se pudo consultar el origen." }, 500);
  }
}
export async function registrarOrigenCompraLabHttp(req:Request,slug:string,requerimiento:string,linea:string) {
  const g=await acceso(slug);if(g.error)return g.error;
  const edit=await requireTenantCxp(slug,'cxp_facturas','editar');if(edit.error)return edit.error;
  if(edit.session.id!==g.session.id || edit.empresa.id!==g.empresa.id)return json({error:'Acceso denegado.'},403);
  if(![requerimiento,linea].every(s=>/^[1-9]\d*$/.test(s)&&Number(s)<=2147483647))return json({error:'Origen inválido.'},400);
  const body=await req.json().catch(()=>null);if(!body || typeof body!=='object' || Array.isArray(body))return json({error:'Datos inválidos.'},400);
  try {const result=await conOrigenLab(req,g,async(c,entidad)=>{
    const origen=await consultarOrigenCompra(g.empresa.id,entidad,Number(requerimiento),Number(linea),c);if(!origen)throw new AccesoContable('Origen no encontrado.',404);
    const [ya]=await c.query<import('mysql2/promise').RowDataPacket[]>('SELECT factura_id FROM cont_compra_cxp_lab WHERE empresa_id=? AND entidad_id=? AND requerimiento_id=? AND linea_id=? FOR UPDATE',[g.empresa.id,entidad,Number(requerimiento),Number(linea)]);
    if(ya.length)throw new AccesoContable('Esta línea sintética ya tiene factura.',409);
    const factura=await registrarFacturaTx(c,g.empresa.id,entidad,{id:g.session.id,username:g.session.username},{...body,proveedorId:origen.proveedorId});
    await c.execute('INSERT INTO cont_compra_cxp_lab (empresa_id,entidad_id,requerimiento_id,linea_id,factura_id) VALUES (?,?,?,?,?)',[g.empresa.id,entidad,Number(requerimiento),Number(linea),factura.id]);
    await registrarAuditoriaTx(c,{empresaId:g.empresa.id,usuario:g.session.username,modulo:'contabilidad',accion:'cxp_origen_compra_lab',detalle:JSON.stringify({entidadId:entidad,requerimientoId:Number(requerimiento),lineaId:Number(linea),facturaId:factura.id})});return factura;
  });return json(result,200);}catch(e){return error(e);}
}
