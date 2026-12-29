import { protegerSaturacion } from "@/lib/saturacion-http";
import { readFile } from "fs/promises";
import { existsSync } from "fs";
import { extname } from "path";
import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { execute, query } from "@/lib/db";
import { requireTenantGastos } from "@/lib/tenant";
import {
  borrarUpload,
  contentTypeFor,
  guardarUpload,
  getUploadsRoot,
  UploadValidationError,
  validarRutaArchivoEmpresa,
} from "@/lib/uploads";

type Ctx = { params: Promise<{ slug: string; id: string }> };
type ArchivoRow = RowDataPacket & {
  activo: number;
  factura_ruta_relativa: string | null;
  factura_nombre_original: string | null;
  factura_mime: string | null;
  factura_tamano: number | null;
};

const EXTENSIONES = new Set([".pdf", ".jpg", ".jpeg", ".png"]);
const MIMES = new Set(["application/pdf", "image/jpeg", "image/png"]);

async function obtener(empresaId: number, gastoId: number) {
  const rows = await query<ArchivoRow[]>(
    `SELECT activo, factura_ruta_relativa, factura_nombre_original, factura_mime, factura_tamano
     FROM tms_gastos_operativos WHERE id = ? AND empresa_id = ? LIMIT 1`,
    [gastoId, empresaId],
  );
  return rows[0] ?? null;
}

function idValido(raw: string) {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function borrarArchivoDeEmpresa(empresaId: number, ruta: string | null) {
  if (ruta && validarRutaArchivoEmpresa(empresaId, ruta)) borrarUpload(ruta);
}

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id: raw } = await ctx.params;
  const guard = await requireTenantGastos(slug, "ver");
  if (guard.error) return guard.error;
  const id = idValido(raw);
  if (!id) return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  const gasto = await obtener(guard.empresa.id, id);
  if (!gasto?.factura_ruta_relativa || !gasto.factura_nombre_original) {
    return NextResponse.json({ error: "Comprobante no encontrado." }, { status: 404 });
  }
  let rutaAbsolutaCalculada: string | null = null;
  let etapa = "resolucion_ruta";
  try {
    const rutaSegura = validarRutaArchivoEmpresa(guard.empresa.id, gasto.factura_ruta_relativa);
    if (!rutaSegura) return NextResponse.json({ error: "Ruta de comprobante inválida." }, { status: 404 });
    rutaAbsolutaCalculada = rutaSegura;
    etapa = "lectura";
    const contenido = await readFile(rutaSegura);
    etapa = "construccion_respuesta";
    const nombre = gasto.factura_nombre_original.replace(/["\r\n]/g, "");
    const nombreAscii = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_").replace(/\\/g, "_") || "comprobante";
    const nombreUtf8 = encodeURIComponent(nombre).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return new NextResponse(contenido, { headers: {
      "Content-Type": gasto.factura_mime || contentTypeFor(nombre),
      "Content-Disposition": `inline; filename="${nombreAscii}"; filename*=UTF-8''${nombreUtf8}`,
      "Cache-Control": "private, no-store",
    } });
  } catch (error) {
    try {
      console.error("[gastos-comprobante-diagnostico]", {
        uploadsRoot: getUploadsRoot(),
        imagenRuta: gasto.factura_ruta_relativa,
        rutaAbsolutaCalculada,
        existsSync: rutaAbsolutaCalculada ? existsSync(rutaAbsolutaCalculada) : false,
        cwd: process.cwd(),
        uploadDirDefinida: Boolean(process.env.UPLOAD_DIR?.trim()),
        codigoError: error && typeof error === "object" && "code" in error ? String(error.code) : null,
        etapa,
        nombreError: error instanceof Error ? error.name : null,
        mensajeError: error instanceof Error ? error.message : null,
      });
    } catch { /* El diagnóstico nunca modifica la respuesta existente. */ }
    return NextResponse.json({ error: "Comprobante no encontrado en disco." }, { status: 404 });
  }
}

async function POST_b10(req: Request, ctx: Ctx) {
  const { slug, id: raw } = await ctx.params;
  const guard = await requireTenantGastos(slug, "editar");
  if (guard.error) return guard.error;
  const id = idValido(raw);
  if (!id) return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  const gasto = await obtener(guard.empresa.id, id);
  if (!gasto) return NextResponse.json({ error: "Gasto no encontrado." }, { status: 404 });
  if (!gasto.activo) return NextResponse.json({ error: "El gasto ya no puede editarse." }, { status: 409 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Archivo requerido." }, { status: 400 });
  if (!EXTENSIONES.has(extname(file.name).toLowerCase()) || !MIMES.has(file.type)) {
    return NextResponse.json({ error: "Formato no permitido. Usa PDF, JPG, JPEG o PNG." }, { status: 400 });
  }
  let guardado: Awaited<ReturnType<typeof guardarUpload>>;
  try {
    guardado = await guardarUpload(guard.empresa.id, "documentos", `gasto${id}-factura`, file);
  } catch (error) {
    if (error instanceof UploadValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "No se pudo guardar el comprobante." }, { status: 500 });
  }
  try {
    await execute(
      `UPDATE tms_gastos_operativos
       SET factura_ruta_relativa = ?, factura_nombre_original = ?, factura_mime = ?, factura_tamano = ?, tiene_factura = 1
       WHERE id = ? AND empresa_id = ? AND activo = 1`,
      [guardado.relative, guardado.original, file.type, guardado.size, id, guard.empresa.id],
    );
  } catch (error) {
    borrarUpload(guardado.relative);
    throw error;
  }
  borrarArchivoDeEmpresa(guard.empresa.id, gasto.factura_ruta_relativa);
  return NextResponse.json({ mensaje: gasto.factura_ruta_relativa ? "Comprobante reemplazado." : "Comprobante adjuntado.", nombre: guardado.original, tamano: guardado.size });
}

async function DELETE_b10(_req: Request, ctx: Ctx) {
  const { slug, id: raw } = await ctx.params;
  const guard = await requireTenantGastos(slug, "editar");
  if (guard.error) return guard.error;
  const id = idValido(raw);
  if (!id) return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  const gasto = await obtener(guard.empresa.id, id);
  if (!gasto) return NextResponse.json({ error: "Gasto no encontrado." }, { status: 404 });
  if (!gasto.activo) return NextResponse.json({ error: "El gasto ya no puede editarse." }, { status: 409 });
  await execute(
    `UPDATE tms_gastos_operativos SET factura_ruta_relativa = NULL, factura_nombre_original = NULL,
       factura_mime = NULL, factura_tamano = NULL, tiene_factura = 0
     WHERE id = ? AND empresa_id = ? AND activo = 1`,
    [id, guard.empresa.id],
  );
  borrarArchivoDeEmpresa(guard.empresa.id, gasto.factura_ruta_relativa);
  return NextResponse.json({ mensaje: "Comprobante eliminado." });
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
export const DELETE = protegerSaturacion(DELETE_b10);
