import { NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { permisosEnEntidad, responderAutorizarAjustes, responderConfigurarPolitica, responderOperacion, responderPolitica, responderReemplazo, responderRevision, type DepsAprobacion } from "./http-aprobacion";
import { proveedorFiscalBloqueado } from "./fiscal-tx";

const sesion = { id: 7, rol: "Admin" };
/** Guard: acciones concedidas y las entidades de cada una; con entidad concreta solo responde si está concedida (como el puerto real). */
const guardPorAccion = (m: Record<string, number[]>) => (async (_s: string, accion?: string, entidadId?: number | null) => {
  if (!accion || !(accion in m)) return { error: NextResponse.json({ error: "no", codigo: "SIN_PERMISO_EXPLICITO" }, { status: 403 }) };
  if (entidadId) return m[accion].includes(entidadId) ? { session: sesion, empresa: { id: 3 }, entidadIds: [entidadId] } : { error: NextResponse.json({ error: "no", codigo: "SIN_AUTORIZACION_ENTIDAD" }, { status: 403 }) };
  return { session: sesion, empresa: { id: 3 }, entidadIds: m[accion] };
}) as unknown as DepsAprobacion["guard"];
const todas = (ents = [5]) => guardPorAccion(Object.fromEntries(["ver_reportes", "ver_tarifas", "gestionar_borradores", "enviar_revision", "revisar_reportes", "aprobar_reportes", "anular_aprobados", "autorizar_ajustes", "configurar_politica"].map((a) => [a, ents])));
const mk = (guard: DepsAprobacion["guard"], entidad: number | null = 5) => {
  const servicio = {
    operarReporte: vi.fn(async () => ({ ok: true, resumen: { reporteId: 1, operacion: "ENVIAR", estado: "EN_REVISION", version: 2, huella: "h", total: "1.00", repetido: false } })),
    autorizarAjustes: vi.fn(async () => ({ ok: true, autorizados: 1, repetidos: 0 })),
    estadoRevision: vi.fn(async () => ({ ok: true, revision: { estado: "EN_REVISION" } })),
    entidadDelReporte: vi.fn(async (_p: unknown, _e: number, ents: number[]) => (entidad !== null && ents.includes(entidad) ? entidad : null)),
    crearReemplazo: vi.fn(async () => ({ ok: true, reporte: { reporteId: 9 } })),
    obtenerPolitica: vi.fn(async () => ({ ok: true, politica: { version: 0 }, historial: [] })),
    configurarPolitica: vi.fn(async () => ({ ok: true, politica: { version: 1 } })),
  };
  return { deps: { guard, pool: () => ({}) as never, servicio: servicio as never, fiscal: async () => proveedorFiscalBloqueado } satisfies DepsAprobacion, servicio };
};
const post = (body: unknown, headers: Record<string, string> = {}) => new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", host: "app.test", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const op = { operacion: "APROBAR", clave: "clave-0001", versionEsperada: 3 };

describe("http-aprobacion", () => {
  it("el actor sale de la SESIÓN y de la entidad del reporte: usuario, empresa y entidad del cuerpo se ignoran; los permisos se evalúan sobre ESA entidad", async () => {
    const m = mk(todas());
    expect((await responderOperacion("e", "1", post({ ...op, usuarioId: 999, empresaId: 999, entidadIds: [999], permisos: ["x"] }), m.deps)).status).toBe(200);
    const [, actor, , id, operacion, entrada] = (m.servicio.operarReporte as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [unknown, { usuarioId: number; empresaId: number; entidadIds: number[]; permisos: Set<string> }, unknown, number, string, unknown];
    expect(actor).toMatchObject({ usuarioId: 7, empresaId: 3, entidadIds: [5] }); expect([...actor.permisos].sort()).toEqual(["anular_aprobados", "aprobar_reportes", "autorizar_ajustes", "configurar_politica", "enviar_revision", "gestionar_borradores", "revisar_reportes", "ver_reportes", "ver_tarifas"]);
    expect(id).toBe(1); expect(operacion).toBe("APROBAR"); expect(entrada).toEqual({ clave: "clave-0001", versionEsperada: 3, motivo: undefined });
  });
  it("permisos por ENTIDAD: un permiso concedido solo sobre otra entidad no cuenta para la del reporte", async () => {
    const ps = await permisosEnEntidad("e", 5, guardPorAccion({ ver_reportes: [5], aprobar_reportes: [6], ver_tarifas: [5, 6], enviar_revision: [5, 6] }));
    expect([...ps].sort()).toEqual(["enviar_revision", "ver_reportes", "ver_tarifas"]);
  });
  it("sin ver_reportes ⇒ 403 y el servicio no se invoca; reporte de una entidad que el usuario no tiene ⇒ 404 indistinguible", async () => {
    let m = mk(guardPorAccion({ aprobar_reportes: [5] }));
    expect((await responderOperacion("e", "1", post(op), m.deps)).status).toBe(403); expect(m.servicio.operarReporte).not.toHaveBeenCalled(); expect((await responderRevision("e", "1", m.deps)).status).toBe(403);
    m = mk(todas([6]), 5);
    const r = await responderOperacion("e", "1", post(op), m.deps); expect(r.status).toBe(404); expect((await r.json()).codigo).toBe("NO_ENCONTRADO"); expect(m.servicio.operarReporte).not.toHaveBeenCalled();
    m = mk(todas(), null); expect((await responderRevision("e", "1", m.deps)).status).toBe(404);
  });
  it("origen ajeno ⇒ 403; cuerpo inválido/enorme o operación inválida ⇒ 400; id inválido ⇒ 404; nada invoca al servicio", async () => {
    const m = mk(todas());
    expect((await responderOperacion("e", "1", post(op, { origin: "https://evil.test" }), m.deps)).status).toBe(403);
    for (const b of ["{no json", "[1]", JSON.stringify({ ...op, operacion: "BORRAR" }), JSON.stringify({}), JSON.stringify({ ...op, x: "a".repeat(70_000) })]) expect((await responderOperacion("e", "1", post(b), m.deps)).status).toBe(400);
    for (const id of ["0", "-1", "abc", "1.5", "99999999999"]) expect((await responderOperacion("e", id, post(op), m.deps)).status).toBe(404);
    expect(m.servicio.operarReporte).not.toHaveBeenCalled();
  });
  it("los fallos del servicio conservan código, estado HTTP, impedimentos, roles y versión actual; las excepciones no filtran detalles (500 genérico)", async () => {
    const m = mk(todas());
    (m.servicio.operarReporte as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce({ ok: false, codigo: "NO_APROBABLE", status: 422, mensaje: "x", impedimentos: [{ codigo: "IMPORTE_PENDIENTE", mensaje: "m" }] });
    let r = await responderOperacion("e", "1", post(op), m.deps); expect(r.status).toBe(422); expect(await r.json()).toMatchObject({ codigo: "NO_APROBABLE", impedimentos: [{ codigo: "IMPORTE_PENDIENTE" }] });
    (m.servicio.operarReporte as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce({ ok: false, codigo: "CONFLICTO_VERSION", status: 409, mensaje: "x", versionActual: 8 });
    r = await responderOperacion("e", "1", post(op), m.deps); expect(await r.json()).toMatchObject({ versionActual: 8 });
    (m.servicio.operarReporte as unknown as { mockRejectedValueOnce: (v: unknown) => void }).mockRejectedValueOnce(new Error("SELECT secreto FROM tabla"));
    r = await responderOperacion("e", "1", post(op), m.deps); expect(r.status).toBe(500); expect(JSON.stringify(await r.json())).not.toMatch(/SELECT|secreto/);
  });
  it("la revisión devuelve los indicadores de acción por permiso EN LA ENTIDAD (para la interfaz); sin caché", async () => {
    const m = mk(guardPorAccion({ ver_reportes: [5], ver_tarifas: [5], revisar_reportes: [5], aprobar_reportes: [6] }));
    const r = await responderRevision("e", "1", m.deps); expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect((await r.json()).permisos).toMatchObject({ enviar: false, devolver: true, aprobar: false, anularRevision: true, anularAprobado: false, autorizarAjustes: false, verImportes: true });
  });
  it("autorizar ajustes y reemplazo: sesión, entidad, origen y cuerpo; el servicio recibe lo validado", async () => {
    const m = mk(todas());
    expect((await responderAutorizarAjustes("e", "1", post({ historialIds: [1, 2], motivo: "Autorizado por prueba" }), m.deps)).status).toBe(200);
    expect((m.servicio.autorizarAjustes as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][4]).toEqual({ historialIds: [1, 2], motivo: "Autorizado por prueba" });
    expect((await responderAutorizarAjustes("e", "1", post({}, { origin: "https://evil.test" }), m.deps)).status).toBe(403);
    expect((await responderReemplazo("e", "1", post({ clave: "clave-0001", motivo: "Reemplazo de prueba" }), m.deps)).status).toBe(201);
    // REP-SEM-09: el reemplazo (que crea un borrador) lleva el puerto fiscal en el actor; antes iba sin él y la atribución no se comprobaba
    expect(((m.servicio.crearReemplazo as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1] as { fiscal?: unknown }).fiscal).toBe(proveedorFiscalBloqueado);
    expect((await responderReemplazo("e", "1", post("{no"), m.deps)).status).toBe(400);
  });
  it("política: ver exige ver_reportes (e indica si puede configurar); configurar exige configurar_politica y origen propio", async () => {
    let m = mk(guardPorAccion({ ver_reportes: [5] }));
    const v = await responderPolitica("e", m.deps); expect(v.status).toBe(200); expect((await v.json()).puedeConfigurar).toBe(false);
    expect((await responderConfigurarPolitica("e", post({ segregarPreparadorAprobador: true, ajustesAutorizacionIndependiente: true, ratificar: false, motivo: "prueba", versionEsperada: 0 }), m.deps)).status).toBe(403); expect(m.servicio.configurarPolitica).not.toHaveBeenCalled();
    m = mk(todas()); expect((await (await responderPolitica("e", m.deps)).json()).puedeConfigurar).toBe(true);
    expect((await responderConfigurarPolitica("e", post({ segregarPreparadorAprobador: false, ajustesAutorizacionIndependiente: true, ratificar: false, motivo: "prueba de política", versionEsperada: 0, usuarioId: 99 }), m.deps)).status).toBe(200);
    const [, actor] = (m.servicio.configurarPolitica as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [unknown, { usuarioId: number; empresaId: number }];
    expect(actor).toMatchObject({ usuarioId: 7, empresaId: 3 });
    expect((await responderConfigurarPolitica("e", post({}, { origin: "https://evil.test" }), m.deps)).status).toBe(403);
  });
});
