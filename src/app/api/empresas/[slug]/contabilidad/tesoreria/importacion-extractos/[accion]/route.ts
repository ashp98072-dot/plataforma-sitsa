import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { historialImportacionesHttp, importarMapeadoHttp, previsualizarImportacionHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; accion: string }> };
const no = () => NextResponse.json({ error: "No encontrado." }, { status: 404 });
async function GET_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return p.accion === "historial" ? historialImportacionesHttp(req, p.slug) : no(); }
async function POST_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return p.accion === "previsualizar" ? previsualizarImportacionHttp(req, p.slug) : p.accion === "importar" ? importarMapeadoHttp(req, p.slug) : no(); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
