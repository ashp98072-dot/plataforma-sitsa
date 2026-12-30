import { listarCuentasHttp, crearCuentaHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { return listarCuentasHttp(req, (await ctx.params).slug); }
export async function POST(req: Request, ctx: Ctx) { return crearCuentaHttp(req, (await ctx.params).slug); }
