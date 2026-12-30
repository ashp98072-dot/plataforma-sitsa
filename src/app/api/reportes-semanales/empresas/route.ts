import { responderEmpresas } from "@/lib/reportes-semanales/http";

export async function GET() {
  return responderEmpresas();
}
