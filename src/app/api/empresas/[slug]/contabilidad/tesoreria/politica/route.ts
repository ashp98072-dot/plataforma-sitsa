import { obtenerPoliticaHttp, guardarPoliticaHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { return obtenerPoliticaHttp(req, (await ctx.params).slug); }
export async function PUT(req: Request, ctx: Ctx) { return guardarPoliticaHttp(req, (await ctx.params).slug); }
