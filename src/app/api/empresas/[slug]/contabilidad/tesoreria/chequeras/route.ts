import { listarChequerasHttp, crearChequeraHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { return listarChequerasHttp(req, (await ctx.params).slug); }
export async function POST(req: Request, ctx: Ctx) { return crearChequeraHttp(req, (await ctx.params).slug); }
