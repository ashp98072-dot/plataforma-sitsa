import { protegerSaturacion } from "@/lib/saturacion-http";
import { responderEmpresas } from "@/lib/reportes-semanales/http";

async function GET_b10() {
  return responderEmpresas();
}

export const GET = protegerSaturacion(GET_b10);
