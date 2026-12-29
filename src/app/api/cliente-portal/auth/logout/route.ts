import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { clearClienteSessionCookie } from "@/lib/tms/cliente-portal-session";

async function POST_b10() {
  await clearClienteSessionCookie();
  return NextResponse.json({ ok: true });
}

export const POST = protegerSaturacion(POST_b10);
