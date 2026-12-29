import { protegerSaturacion } from "@/lib/saturacion-http";
import { calendarioOpcionesGet } from "@/lib/contabilidad/calendario-http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(_req: Request, { params }: Ctx) { return calendarioOpcionesGet((await params).slug); }

export const GET = protegerSaturacion(GET_b10);
