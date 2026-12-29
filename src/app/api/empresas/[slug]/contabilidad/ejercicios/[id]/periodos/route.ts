import { protegerSaturacion } from "@/lib/saturacion-http";
import { periodosGet } from "@/lib/contabilidad/calendario-http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(req: Request, { params }: Ctx) {
  const { slug, id } = await params;
  return periodosGet(req, slug, id);
}

export const GET = protegerSaturacion(GET_b10);
