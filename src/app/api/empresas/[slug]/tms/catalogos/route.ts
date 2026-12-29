import { protegerSaturacion } from "@/lib/saturacion-http";
import { ErrorCB2 } from "@/lib/flota/cb2/model";
import { unidadesTmsVisibles } from "@/lib/tms/unidad-canonica-catalogo";
import { resolverUnidadTms } from "@/lib/tms/unidad-canonica";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { RowDataPacket } from "mysql2";
import { listarVehiculosActivosAccesibles } from "@/lib/flota/acceso";
import {
  asegurarVinculosTmsClientes,
  crearClienteDesdeTms,
  listarClientes,
} from "@/lib/clientes/repository";
import {
  asegurarModulosClientesFacturacion,
  asegurarSchemaClientes,
} from "@/lib/clientes/schema";
import { execute, query } from "@/lib/db";
import { requireTenantModulo, requireTenantProgramacionOTms } from "@/lib/tenant";
import { listarVehiculosSolicitables } from "@/lib/tms/vehiculo-solicitado-db";
import { entidadesRequirentesDisponibles, fondosDiariosInstalado } from "@/lib/tms/fondos-diarios";
import { CATEGORIAS_OTROS_FONDOS, empleadosBeneficiarios, otrosFondosInstalado } from "@/lib/tms/plan-otros-fondos";
import { METODOS_PAGO_GASTO } from "@/lib/tms/gastos";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * OPS-5.2b: GET alimenta el formulario de Programación (clientes/lugares/
 * unidades/personal para armar un plan) — acepta programacion:ver O
 * tms:ver (ver requireTenantProgramacionOTms en tenant.ts). El POST de
 * abajo (alta rápida de cliente/lugar/unidad/personal) sigue exigiendo
 * tms:crear/editar sin cambios: confirmado por lectura que Programación
 * (plan-form.tsx) NUNCA lo llama — solo lo usa la página TMS
 * (crearClienteRapido en tms/page.tsx).
 */
async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantProgramacionOTms(slug);
  if (guard.error) return guard.error;
  const eid = guard.empresa.id;
  // Puente ligero: mantiene tms_clientes (FK de planes) y alinea catálogo compartido.
  try {
    await asegurarSchemaClientes();
    await asegurarModulosClientesFacturacion(eid);
    await asegurarVinculosTmsClientes(eid);
  } catch {
    /* TMS sigue aunque clientes aún no esté migrado */
  }

  const [shared, tmsClientes, lugares, unidades, personal, flotaVehiculos, vehiculosSolicitables] = await Promise.all([
    listarClientes(eid).catch(() => []),
    query<RowDataPacket[]>(
      "SELECT id, nombre, nit, telefono, estado FROM tms_clientes WHERE empresa_id = ? ORDER BY nombre",
      [eid],
    ),
    query<RowDataPacket[]>(
      "SELECT id, nombre, tipo, direccion FROM tms_lugares WHERE empresa_id = ? ORDER BY nombre",
      [eid],
    ),
    query<RowDataPacket[]>(
      "SELECT id, placa, tipo, marca, modelo, estado, flota_vehiculo_id FROM tms_unidades WHERE empresa_id = ? ORDER BY placa",
      [eid],
    ),
    query<RowDataPacket[]>(
      "SELECT id, id_empleado, codigo, nombre, tipo, telefono, estado FROM tms_personal WHERE empresa_id = ? ORDER BY nombre",
      [eid],
    ),
    // RUTAS-TARIFARIO-MULTIPLE-UNIDAD-RECURRENTE-1 (§4) — flota ACCESIBLE desde ESTA
    // empresa (propia + compartida, regla única de Flota) para el selector de
    // "unidad recurrente" de las rutas; solo activas y sin duplicados.
    listarVehiculosActivosAccesibles(eid).catch(() => [] as RowDataPacket[]),
    // PROGRAMACION-VEHICULO-SOLICITADO — perfiles ACTIVOS de costeo (Cotizaciones) de ESTA empresa: id/código/nombre.
    listarVehiculosSolicitables(eid),
  ]);

  // Preferir datos del módulo Clientes cuando hay vínculo TMS.
  const byTms = new Map(
    shared
      .filter((c) => c.tmsClienteId != null)
      .map((c) => [c.tmsClienteId!, c]),
  );
  // VIAT-0 (punto 1): se agrega `codigo` — solo existe en el maestro
  // compartido `clientes` (tms_clientes no tiene esa columna). Sin vínculo
  // (cliente creado directo en TMS, aún sin código en el catálogo
  // compartido) queda null; la búsqueda cae a nombre/NIT como ya hacía.
  const clientes = tmsClientes.map((t) => {
    const s = byTms.get(Number(t.id));
    return {
      id: Number(t.id),
      codigo: s?.codigo ?? null,
      nombre: s?.nombre ?? String(t.nombre),
      nit: s?.nit ?? (t.nit != null ? String(t.nit) : null),
      telefono: s?.telefono ?? (t.telefono != null ? String(t.telefono) : null),
      estado: s?.estado ?? String(t.estado ?? "Activo"),
    };
  });

  // FONDOS DIARIOS — empresas requirentes (KT / Mónaco) para elegirla por viaje; sin la migración el selector no se ofrece.
  const fondosDiarios = await fondosDiariosInstalado();
  const entidadesRequirentes = fondosDiarios ? await entidadesRequirentesDisponibles(eid).catch(() => []) : [];
  // Fase 3 — «Otros fondos del viaje»: categorías (catálogo compartido sin Viáticos), métodos de pago y beneficiarios (empleados activos, SIN datos bancarios: la cuenta se sugiere bajo demanda).
  const otrosFondos = fondosDiarios && (await otrosFondosInstalado())
    ? { categorias: CATEGORIAS_OTROS_FONDOS, metodosPago: [...METODOS_PAGO_GASTO], empleados: await empleadosBeneficiarios(eid).catch(() => []) }
    : null;

  return NextResponse.json(
    {
      fondosDiarios,
      otrosFondos,
      entidadesRequirentes,
      clientes,
      lugares,
      unidades: unidadesTmsVisibles(unidades as (RowDataPacket & {id:number})[],flotaVehiculos as (RowDataPacket & {id:number})[]),
      personal,
      vehiculosSolicitables,
      flotaVehiculos: flotaVehiculos.map((v) => ({
        id: Number(v.id),
        placa: String(v.placa),
        marca: v.marca != null ? String(v.marca) : null,
        modelo: v.modelo != null ? String(v.modelo) : null,
        // Aditivos: unidad compartida con la empresa activa y su empresa dueña (rótulo «Frescofresh · Compartido»).
        compartido: Number(v.compartido ?? 0) === 1,
        empresaDuenaNombre: v.empresa_duena_nombre != null ? String(v.empresa_duena_nombre) : null,
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

const schema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("cliente"),
    nombre: z.string().min(1),
    nit: z.string().optional(),
    telefono: z.string().optional(),
  }),
  z.object({
    kind: z.literal("lugar"),
    nombre: z.string().min(1),
    tipo: z.enum(["Carga", "Descarga"]).default("Carga"),
    direccion: z.string().optional(),
  }),
  z.object({
    kind: z.literal("unidad"),
    placa: z.string().min(1),
    tipo: z.string().default("Camion"),
    marca: z.string().optional(),
    modelo: z.string().optional(),
  }),
  z.object({
    kind: z.literal("personal"),
    nombre: z.string().min(1),
    tipo: z.enum(["Piloto", "Auxiliar"]).default("Piloto"),
    telefono: z.string().optional(),
    codigo: z.string().optional(),
    idEmpleado: z.number().int().positive().optional(),
  }),
]);

async function POST_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantModulo(slug, "tms", true);
  if (guard.error) return guard.error;
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  const d = parsed.data;
  const eid = guard.empresa.id;

  if (d.kind === "cliente") {
    try {
      const created = await crearClienteDesdeTms(eid, {
        nombre: d.nombre,
        nit: d.nit,
        telefono: d.telefono,
      });
      return NextResponse.json({
        id: created.tmsClienteId,
        clienteId: created.clienteId,
        mensaje: "Cliente creado.",
      });
    } catch {
      const r = await execute(
        "INSERT INTO tms_clientes (empresa_id, nombre, nit, telefono) VALUES (?, ?, ?, ?)",
        [eid, d.nombre, d.nit ?? null, d.telefono ?? null],
      );
      return NextResponse.json({ id: r.insertId, mensaje: "Cliente creado." });
    }
  }
  if (d.kind === "lugar") {
    const r = await execute(
      "INSERT INTO tms_lugares (empresa_id, nombre, tipo, direccion) VALUES (?, ?, ?, ?)",
      [eid, d.nombre, d.tipo, d.direccion ?? null],
    );
    return NextResponse.json({ id: r.insertId, mensaje: "Lugar creado." });
  }
  if (d.kind === "unidad") {
    try{const id=await resolverUnidadTms(eid,d.placa,null,d.tipo);return NextResponse.json({id,mensaje:"Unidad resuelta sin duplicar ni reescribir históricos."});}catch(e){return NextResponse.json({error:e instanceof ErrorCB2?e.message:"No se pudo resolver la unidad."},{status:e instanceof ErrorCB2?e.status:503});}
  }
  let idEmpleadoValido: number | null = null;
  if (d.idEmpleado != null) {
    const emp = await query<RowDataPacket[]>(
      "SELECT id FROM empleados WHERE id = ? AND empresa_id = ? LIMIT 1",
      [d.idEmpleado, eid],
    );
    if (!emp[0]) {
      return NextResponse.json(
        { error: "El empleado indicado no pertenece a esta empresa." },
        { status: 400 },
      );
    }
    idEmpleadoValido = d.idEmpleado;
  }
  const r = await execute(
    "INSERT INTO tms_personal (empresa_id, id_empleado, codigo, nombre, tipo, telefono) VALUES (?, ?, ?, ?, ?, ?)",
    [eid, idEmpleadoValido, d.codigo ?? null, d.nombre, d.tipo, d.telefono ?? null],
  );
  return NextResponse.json({ id: r.insertId, mensaje: "Personal creado." });
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
