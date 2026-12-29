import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "@/lib/contabilidad/ambito";
import { csv, json, manejarError, NO_STORE } from "@/lib/contabilidad/http-comun";
import { balanceJerarquico, csvBalanceJerarquico } from "@/lib/contabilidad/reportes/balance-jerarquico";

/** MIL-CONSOL-02 Bloque C — Balance de comprobación jerárquico (solo lectura, B1 consulta). `?entidad=&desde=&hasta=&raiz=&formato=csv`. */
const PARAMS = ["entidad", "desde", "hasta", "raiz", "formato"];
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  const g = await requireTenantModulo((await ctx.params).slug, "contabilidad", false);
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!PARAMS.includes(k) || sp.getAll(k).length !== 1) throw new AccesoContable("Parámetro no admitido o repetido.", 400);
    const fo = sp.get("formato"); if (fo != null && fo !== "csv") throw new AccesoContable("Formato de salida no admitido.", 400);
    const raiz = sp.get("raiz"); if (raiz != null && !/^[1-9]\d{0,9}$/.test(raiz)) throw new AccesoContable("Cuenta raíz inválida.", 400);
    const b = await balanceJerarquico(g.empresa.id, ambitoDesdeRequest(req, g.session), { desde: sp.get("desde") ?? undefined, hasta: sp.get("hasta") ?? undefined, cuentaRaizId: raiz ? Number(raiz) : undefined });
    return fo === "csv" ? csv(csvBalanceJerarquico(b), "balance-jerarquico.csv") : json({ balance: b });
  } catch (e) { return manejarError(e, "balance-jerarquico"); }
}

export const GET = protegerSaturacion(GET_b10);
