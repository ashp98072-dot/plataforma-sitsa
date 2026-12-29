import { protegerSaturacion } from "@/lib/saturacion-http";
import { ejerciciosGet, ejerciciosPost } from "@/lib/contabilidad/calendario-http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, { params }: Ctx) { return ejerciciosGet(req, (await params).slug); }
async function POST_b10(req: Request, { params }: Ctx) { return ejerciciosPost(req, (await params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
