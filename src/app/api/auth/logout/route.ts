import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/session";

async function POST_b10() {
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}

export const POST = protegerSaturacion(POST_b10);
