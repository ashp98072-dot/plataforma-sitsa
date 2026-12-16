import { conciliarIngresoManualHttp, historialConciliacionesIngresoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return historialConciliacionesIngresoHttp(req, p.slug); }
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return conciliarIngresoManualHttp(req, p.slug); }
