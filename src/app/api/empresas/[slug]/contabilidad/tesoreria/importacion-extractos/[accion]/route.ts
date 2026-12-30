import { NextResponse } from "next/server";
import { historialImportacionesHttp, importarMapeadoHttp, previsualizarImportacionHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; accion: string }> };
const no = () => NextResponse.json({ error: "No encontrado." }, { status: 404 });
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return p.accion === "historial" ? historialImportacionesHttp(req, p.slug) : no(); }
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return p.accion === "previsualizar" ? previsualizarImportacionHttp(req, p.slug) : p.accion === "importar" ? importarMapeadoHttp(req, p.slug) : no(); }
