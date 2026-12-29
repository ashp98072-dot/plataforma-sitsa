import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { clearColaboradorSessionCookie } from "@/lib/rrhh/colaborador-session";

async function POST_b10() {
  await clearColaboradorSessionCookie();
  return NextResponse.json({ ok: true });
}

export const POST = protegerSaturacion(POST_b10);
