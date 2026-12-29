import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireTenantViaticosPagar } from "@/lib/tenant";
import { obtenerRequerimientoViatico } from "@/lib/tms/viaticos-requerimientos";
import { firmaHistoricaRequerimientoViatico, firmaRequirenteRequerimientoViatico, requerimientoViaticoExcel, requerimientoViaticoPdf } from "@/lib/tms/viaticos-requerimientos-export";
async function GET_b10(req:Request,{params}:{params:Promise<{slug:string;id:string}>}){const p=await params;// El PDF/Excel incluye No. de cuenta y banco: exige el permiso de pago/entrega (viaticos_pagar:ver), no solo viaticos:ver.
const g=await requireTenantViaticosPagar(p.slug,"ver");if(g.error)return g.error;if(!/^[1-9]\d*$/.test(p.id))return Response.json({error:"No encontrado."},{status:404});const d=await obtenerRequerimientoViatico(g.empresa.id,Number(p.id));if(!d)return Response.json({error:"No encontrado."},{status:404});const formato=new URL(req.url).searchParams.get("formato")==="xlsx"?"xlsx":"pdf";const bytes=formato==="xlsx"?await requerimientoViaticoExcel(d):await requerimientoViaticoPdf(d,await firmaHistoricaRequerimientoViatico(g.empresa.id,d.id),await firmaRequirenteRequerimientoViatico(g.empresa.id,d.id));return new Response(new Uint8Array(bytes),{headers:{"Content-Type":formato==="xlsx"?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"application/pdf","Content-Disposition":`inline; filename="${d.codigo}.${formato}"`,"Cache-Control":"private, no-store"}});}

export const GET = protegerSaturacion(GET_b10);
