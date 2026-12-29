import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireClientesOFacturacion } from "@/lib/clientes/acceso";
import {
  crearCliente,
  listarClientes,
} from "@/lib/clientes/repository";

type Ctx = { params: Promise<{ slug: string }> };

async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireClientesOFacturacion(slug, "clientes");
  if (guard.error) return guard.error;

  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? undefined;
  const estado = url.searchParams.get("estado") ?? undefined;
  const clientes = await listarClientes(guard.empresa.id, { q, estado });
  return NextResponse.json(
    { clientes },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

const schema = z.object({
  codigo: z.string().optional().nullable(),
  nombre: z.string().min(1),
  razonSocial: z.string().optional().nullable(),
  nit: z.string().optional().nullable(),
  rtu: z.string().optional().nullable(),
  telefono: z.string().optional().nullable(),
  email: z.string().optional().nullable(),
  direccion: z.string().optional().nullable(),
  contactoNombre: z.string().optional().nullable(),
  contactoTelefono: z.string().optional().nullable(),
  tipo: z
    .enum(["transporte", "reciclaje", "tarimas", "comercial", "mixto", "otro"])
    .optional(),
  estado: z.enum(["Activo", "Inactivo"]).optional(),
  condicionCredito: z.string().optional().nullable(),
  notas: z.string().optional().nullable(),
});

async function POST_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireClientesOFacturacion(slug, "clientes", true);
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  const cliente = await crearCliente(guard.empresa.id, parsed.data);
  return NextResponse.json({ mensaje: "Cliente creado.", cliente });
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
