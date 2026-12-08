import { reportePilotos,filtrosPiloto,csvPilotos } from "./pilotos-reporte";
import { historialConsumos, filtrosHistorial, cursorHistorial } from "./historial-consumos";
import { consultarFondoCB2, vincularFondoCB2, vincularFondoSchema } from "./fondos";
import { consultarDocumental, consumosDocumentales } from "./conciliacion-documental";
import { estadosDocumentales } from "./conciliacion-documental-model";
import { productos } from "./clasificacion";
import { corregirSchema, corregirAsignacion } from "./asignaciones";
import { vistaIdentificacionSchema, confirmarIdentificacionSchema, recordarIdentificacionSchema, vistaIdentificacion, confirmarIdentificacion, recordarIdentificacion } from "./identificacion-masiva-service";
import { NextResponse } from "next/server";
import { ZodError, z } from "zod";
import { requireTenantFlotaCombustible } from "@/lib/tenant";
import { MAX_UPLOAD_BYTES } from "@/lib/uploads-constants";
import { ErrorArchivoProveedor, validarArchivoImportacion } from "../combustible-importacion-parser";
import { ErrorCB2, confirmar, seleccion, moneda, reanudar, asociar, id } from "./model";
import * as service from "./service";
import { validarOrigenCB2 } from "./origin";
import { diagnosticoErrorSeguro } from "./error-seguro";
import { detectarFormatoCB2 } from "./detectar-formato";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
export async function bodyAcotado(req: Request, max: number) {
    if (!req.body)
        throw new ErrorCB2("Solicitud vacia.", 400);
    const reader = req.body.getReader(), chunks: Uint8Array[] = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done)
                break;
            total += value.length;
            if (total > max) {
                await reader.cancel();
                throw new ErrorCB2("Solicitud demasiado grande.", 413);
            }
            chunks.push(value);
        }
        return Buffer.concat(chunks);
    }
    finally {
        reader.releaseLock();
    }
}
export type Accion = "historial-consumos" | "identificacion-vista" | "identificacion-confirmar" | "identificacion-recordar" | "pilotos-nombres" | "pilotos-reporte" | "fondos" | "vincular-fondo" | "conciliacion-documental" | "consumos-documentales" | "corregir" | "preview" | "confirmar" | "reanudar" | "asociar" | "importaciones" | "consumos" | "facturas" | "filas" | "archivo";
export async function cb2Http(req: Request, slug: string, accion: Accion, rawId?: string) {
    const lectura = ["historial-consumos","pilotos-nombres","pilotos-reporte","fondos","conciliacion-documental", "consumos-documentales", "importaciones", "consumos", "facturas", "filas", "archivo"].includes(accion);
    const g = await requireTenantFlotaCombustible(slug, lectura ? "ver" : "conciliar", { soloLectura: lectura || accion === "preview" });
    if (g.error)
        return g.error;
    try {
        if (["reanudar", "corregir", "identificacion-vista", "identificacion-confirmar", "identificacion-recordar"].includes(accion) && g.session.rol !== "Admin")
            throw new ErrorCB2("Reanudar o corregir requiere Admin hasta disponer de capacidad especifica.", 403);
        if (!lectura)
            validarOrigenCB2(req);
        const ctx = { empresaId: g.empresa.id, proveedorId: 0, actor: { id: g.session.id, username: g.session.username }, autorizar: async () => {
                const actual = await requireTenantFlotaCombustible(slug, "conciliar");
                if (actual.error || actual.session.id !== g.session.id || actual.empresa.id !== g.empresa.id || (["reanudar", "corregir", "identificacion-vista", "identificacion-confirmar", "identificacion-recordar"].includes(accion) && actual.session.rol !== "Admin"))
                    throw new ErrorCB2("Autorizacion cambio; operacion cancelada.", 403);
            } };
        let resultado: unknown;
        if (lectura) {
            const url = new URL(req.url), after = z.coerce.number().int().min(0).max(2147483647).parse(url.searchParams.get("despues") ?? 0), limit = z.coerce.number().int().min(1).max(500).parse(url.searchParams.get("limite") ?? 100);
            const iid = rawId === undefined ? undefined : id.parse(Number(rawId));
            if (accion === "historial-consumos") {
                const f = filtrosHistorial.parse({ desde: url.searchParams.get("desde") || undefined, hasta: url.searchParams.get("hasta") || undefined, piloto: url.searchParams.get("piloto") || undefined, proveedorId: url.searchParams.has("proveedorId") ? Number(url.searchParams.get("proveedorId")) : undefined });
                const tieneCursor = ["corte", "fechaCursor", "idCursor"].some(k => url.searchParams.has(k));
                const cursor = tieneCursor ? cursorHistorial.parse({ corte: Number(url.searchParams.get("corte")), fecha: url.searchParams.get("fechaCursor"), id: Number(url.searchParams.get("idCursor")) }) : undefined;
                return NextResponse.json(await historialConsumos(ctx.empresaId, f, cursor, Math.min(limit, 100)), { headers });
            }
            if(accion==="pilotos-nombres")return NextResponse.json(await service.nombresImportacion(ctx.empresaId,id.parse(iid)),{headers});
            if (accion === "pilotos-reporte") {
                const f=filtrosPiloto.parse(Object.fromEntries(["desde","hasta","nombre","producto","proveedorId","pilotoReportadoId","empleadoId","pilotoExternoId"].filter(k=>url.searchParams.has(k)).map(k=>[k,k.endsWith("Id")?Number(url.searchParams.get(k)):url.searchParams.get(k)])));
                const exportar=url.searchParams.get("exportar")==="csv";
                const reporte=await reportePilotos(ctx.empresaId,f,after,exportar?5000:limit);
                if(exportar){if(reporte.siguiente!==null)throw new ErrorCB2("Exportación supera 5000 consumos; acota los filtros.",413);return new Response(csvPilotos(reporte.items),{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":"attachment; filename=combustible-pilotos.csv"}});}
                return NextResponse.json(reporte,{headers});
            }
            if (accion === "fondos") {
                const proveedor = id.parse(Number(url.searchParams.get("proveedorId")));
                const consumo = id.parse(Number(url.searchParams.get("consumoId")));
                const buscar = z.string().trim().max(100).parse(url.searchParams.get("buscar")??"");
                return NextResponse.json(await consultarFondoCB2(ctx.empresaId,proveedor,consumo,buscar),{headers});
            }
            if (accion === "conciliacion-documental" || accion === "consumos-documentales") {
                const proveedorId = url.searchParams.has("proveedorId") ? id.parse(Number(url.searchParams.get("proveedorId"))) : undefined;
                const maximo = Math.min(limit, 100);
                if (accion === "consumos-documentales") {
                    if (!proveedorId || !iid) throw new ErrorCB2("Factura y proveedor requeridos.", 400);
                    return NextResponse.json(await consumosDocumentales(ctx.empresaId, proveedorId, iid, maximo, after), { headers });
                }
                const filtros = z.object({ proveedorId: id.optional(), desde: z.iso.date().optional(), hasta: z.iso.date().optional(),
                    fecha: z.enum(["TODAS", "CON_FECHA", "SIN_FECHA"]).optional(), estado: z.enum(estadosDocumentales).optional(), buscar: z.string().trim().max(128).optional()
                }).parse({ proveedorId, desde: url.searchParams.get("desde") || undefined, hasta: url.searchParams.get("hasta") || undefined,
                    fecha: url.searchParams.get("fecha") || undefined, estado: url.searchParams.get("estado") || undefined, buscar: url.searchParams.get("buscar") || undefined });
                if (filtros.desde && filtros.hasta && filtros.desde > filtros.hasta) throw new ErrorCB2("Rango documental invalido.", 400);
                if (filtros.fecha === "SIN_FECHA" && (filtros.desde || filtros.hasta)) throw new ErrorCB2("Sin fecha no admite un rango documental.", 400);
                return NextResponse.json(await consultarDocumental(ctx.empresaId, filtros, maximo, after), { headers });
            }

            if (accion === "archivo") {
                const f = await service.archivo(ctx.empresaId, iid!);
                return new Response(new Uint8Array(f.buffer), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="cb2-${iid}.xlsx"` } });
            }
            const filtros = z.object({pilotoExternoId:id.optional(),unidadExternaId:id.optional(),vehiculoId:id.optional(),empleadoId:id.optional(),importacionId:id.optional(),producto:z.enum(productos).optional(),proveedorId:id.optional(),estado:z.enum(["PENDIENTE_FACTURA","FACTURADO","PARCIAL","COMPLETA","SOLO_EVIDENCIA"]).optional(),desde:z.iso.date().optional(),hasta:z.iso.date().optional(),buscar:z.string().trim().max(128).optional(),piloto:z.string().trim().max(160).optional(),vinculo:z.enum(["FLOTA","EXTERNA","AMBIGUA","SIN_VINCULO"]).optional()}).parse({
                pilotoExternoId:url.searchParams.has("pilotoExternoId")?Number(url.searchParams.get("pilotoExternoId")):undefined,
                unidadExternaId:url.searchParams.has("unidadExternaId")?Number(url.searchParams.get("unidadExternaId")):undefined,
                vehiculoId:url.searchParams.has("vehiculoId")?Number(url.searchParams.get("vehiculoId")):undefined,
                empleadoId:url.searchParams.has("empleadoId")?Number(url.searchParams.get("empleadoId")):undefined,
                importacionId:url.searchParams.has("importacionId")?Number(url.searchParams.get("importacionId")):undefined,
                producto:url.searchParams.get("producto")||undefined,
                proveedorId:url.searchParams.has("proveedorId")?Number(url.searchParams.get("proveedorId")):undefined,
                estado:url.searchParams.get("estado")||undefined,desde:url.searchParams.get("desde")||undefined,hasta:url.searchParams.get("hasta")||undefined,buscar:url.searchParams.get("buscar")||undefined,piloto:url.searchParams.get("piloto")||undefined,vinculo:url.searchParams.get("vinculo")||undefined,
            });
            if(filtros.desde && filtros.hasta && filtros.desde>filtros.hasta)throw new ErrorCB2("Rango de fechas invalido.",400);
            const tipo = accion as "importaciones" | "consumos" | "facturas" | "filas";
            resultado = Object.values(filtros).some(v=>v!==undefined) ? await service.consultar(ctx.empresaId,tipo,iid,limit,after,filtros) : await service.consultar(ctx.empresaId,tipo,iid,limit,after);
        }
        else if (accion === "preview" || accion === "confirmar") {
            const type = req.headers.get("content-type") ?? "";
            if (!type.startsWith("multipart/form-data;"))
                throw new ErrorCB2("Se requiere multipart.", 400);
            const b = await bodyAcotado(req, MAX_UPLOAD_BYTES + 65536);
            let form: FormData;
            try {
                form = await new Response(b, { headers: { "Content-Type": type } }).formData();
            }
            catch {
                throw new ErrorCB2("Multipart invalido.", 400);
            }
            const file = form.get("file");
            if (!(file instanceof File))
                throw new ErrorCB2("Archivo requerido.", 400);
            validarArchivoImportacion(file);
            let choices: unknown;
            try {
                choices = JSON.parse(String(form.get("seleccion") ?? "[]"));
            }
            catch {
                throw new ErrorCB2("Seleccion invalida.", 400);
            }
            const common = z.object({ proveedorId: id, perfil: z.enum(["HALEL", "SHELL"]).optional(), moneda, seleccion }).parse({ proveedorId: Number(form.get("proveedorId")), perfil: form.get("perfil") ?? undefined, moneda: form.get("moneda"), seleccion: choices });
            ctx.proveedorId = common.proveedorId;
            const buffer = Buffer.from(await file.arrayBuffer());
            const perfilDetectado = await detectarFormatoCB2(buffer);
            if (common.perfil !== undefined && common.perfil !== perfilDetectado)
                throw new ErrorCB2("El perfil enviado no coincide con el formato detectado en el Excel. Vuelve a analizar el archivo.", 400);
            const entrada = { perfil: perfilDetectado, moneda: common.moneda, seleccion: common.seleccion };
            if (accion === "preview")
                resultado = { ...await service.preview(ctx, buffer, entrada), perfilDetectado };
            else {
                const op = confirmar.parse({ ...common, perfil: perfilDetectado, clave: form.get("clave"), token: form.get("token") });
                resultado = await service.confirmarArchivo(ctx, buffer, file.name, entrada, op.clave, op.token);
            }
        }
        else {
            let json: unknown;
            try {
                json = JSON.parse((await bodyAcotado(req, 512 * 1024)).toString("utf8"));
            }
            catch (e) {
                if (e instanceof ErrorCB2)
                    throw e;
                throw new ErrorCB2("JSON invalido.", 400);
            }
            if (accion === "identificacion-vista") {
                resultado = await vistaIdentificacion(ctx.empresaId, vistaIdentificacionSchema.parse(json));
            } else if (accion === "identificacion-confirmar") {
                const op = confirmarIdentificacionSchema.parse(json); ctx.proveedorId = op.proveedorId; resultado = await confirmarIdentificacion(ctx, op);
            } else if (accion === "identificacion-recordar") {
                const op = recordarIdentificacionSchema.parse(json); ctx.proveedorId = op.proveedorId; resultado = await recordarIdentificacion(ctx, op);
            } else if (accion === "vincular-fondo") {
                const op=vincularFondoSchema.parse(json); ctx.proveedorId=op.proveedorId; resultado=await vincularFondoCB2(ctx,op);
            } else if (accion === "corregir") {
                const op = corregirSchema.parse(json); ctx.proveedorId = op.proveedorId; resultado = await corregirAsignacion(ctx, op);
            }
            else if (accion === "reanudar") {
                const op = reanudar.parse(json);
                ctx.proveedorId = op.proveedorId;
                resultado = await service.reanudarArchivo(ctx, op);
            }
            else {
                const op = asociar.parse(json);
                ctx.proveedorId = op.proveedorId;
                resultado = await service.asociarFactura(ctx, op);
            }
        }
        return NextResponse.json(resultado, { headers });
    }
    catch (e) {
        if (e instanceof ZodError)
            return NextResponse.json({ error: "Datos invalidos. Verifica IDs, campos, precision y limites." }, { status: 400, headers });
        if (e instanceof ErrorCB2 || e instanceof ErrorArchivoProveedor)
            return NextResponse.json({ error: e.message }, { status: e.status, headers });
        console.error(`[combustibles-cb2] Operacion no completada accion=${accion} ${diagnosticoErrorSeguro(e)}`);
        return NextResponse.json({ error: "No se pudo completar la operacion CB2." }, { status: 500, headers });
    }
}
