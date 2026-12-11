import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fiscal = vi.hoisted(() => ({ ids: [1] }));
vi.mock("@/lib/contabilidad/autorizacion-fiscal-b1", () => ({
  AccesoFiscalB1: class extends Error {},
  conAccionFiscalB1: async (_s: unknown, fn: (ids: number[]) => Promise<unknown>) => fn(fiscal.ids),
}));

vi.mock("@/lib/tenant", () => ({ requireTenantFacturacion: vi.fn() }));
vi.mock("@/lib/facturacion/facturas", () => ({ previsualizarFactura: vi.fn() }));
vi.mock("@/lib/facturacion/contexto-factura", () => ({
  fact4Disponible: vi.fn(),
  leerRetencionIvaCliente: vi.fn(),
  listarEntidadesEmisoras: vi.fn(),
  listarCuentasBancarias: vi.fn(),
  MENSAJE_FALTA_MIGRACION_FACT4: "Falta aplicar la migración FACT-4.",
}));

import { requireTenantFacturacion } from "@/lib/tenant";
import { previsualizarFactura } from "@/lib/facturacion/facturas";
import { POST } from "./route";

const ctx = { params: Promise.resolve({ slug: "prueba" }) };
const guardOk = { empresa: { id: 7 }, session: { id: 3, username: "facturador1" } } as Awaited<ReturnType<typeof requireTenantFacturacion>>;

function post(body: unknown) {
  return POST(
    new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    ctx,
  );
}


/** FACT-4: desde esta fase toda creación/edición/vista previa lleva líneas y condición de pago. */
const F4 = {
  lineas: [{ planIds: [1], cantidad: 1, descripcion: "Servicio de transporte", precioUnitario: 100, clasificacion: "SERVICIO", precioIncluyeIva: true }],
  condicionPago: "CREDITO",
};
const DATOS_F4 = { lineas: F4.lineas, entidadId: 1, condicionPago: "CREDITO", cuentaBancariaId: null, retencionIvaPct: 0, retencionIvaClientePct: 0 };
async function fact4Listo() {
  const c = await import("@/lib/facturacion/contexto-factura");
  vi.mocked(c.fact4Disponible).mockResolvedValue(true);
  vi.mocked(c.leerRetencionIvaCliente).mockResolvedValue(0);
  vi.mocked(c.listarEntidadesEmisoras).mockResolvedValue([{ id: 1, codigo: "MON", nombre: "Mónaco" }]);
  return c;
}

const PREVIEW = {
  cliente: { id: 20, nombre: "Cliente X", nit: null, direccion: null },
  cantidadViajes: 1,
  borrador: { moneda: "GTQ", porcentajeIva: 12, precioIncluyeIva: true, lineas: [], subtotal: 892.86, iva: 107.14, total: 1000 },
};

beforeEach(async () => {
  fiscal.ids = [1];
  vi.resetAllMocks();
  vi.mocked(requireTenantFacturacion).mockResolvedValue(guardOk);
  await fact4Listo();
  vi.mocked(previsualizarFactura).mockResolvedValue({ ok: true, preview: PREVIEW } as unknown as Awaited<ReturnType<typeof previsualizarFactura>>);
});
afterEach(() => vi.restoreAllMocks());

describe("POST /facturacion/facturas/preview — permisos", () => {
  it("rechaza una entidad sin gestión fiscal antes de calcular la vista previa", async () => {
    const res = await post({ clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }], ...F4, entidadId: 2 });
    expect(res.status).toBe(403);
    expect(previsualizarFactura).not.toHaveBeenCalled();
  });
  it("15) exige el permiso de CREAR borrador (facturacion:crear) y lo exige ANTES de leer nada", async () => {
    vi.mocked(requireTenantFacturacion).mockResolvedValue({ error: new Response(null, { status: 403 }) } as Awaited<ReturnType<typeof requireTenantFacturacion>>);
    const res = await post({ clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }] });
    expect(res.status).toBe(403);
    expect(requireTenantFacturacion).toHaveBeenCalledWith("prueba", "crear");
    expect(previsualizarFactura).not.toHaveBeenCalled();
  });

  it("solo «ver» NO alcanza: el guard se pide con «crear», nunca con «ver» ni con permisos de TMS", async () => {
    await post({ clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }] });
    expect(requireTenantFacturacion).toHaveBeenCalledTimes(1);
    expect(vi.mocked(requireTenantFacturacion).mock.calls[0][1]).toBe("crear");
  });
});

describe("POST /facturacion/facturas/preview — FACT-4: sin fallback silencioso", () => {
  it("migración ausente → 503 explícito y NO se calcula nada (ni con payload FACT-4 ni con el anterior)", async () => {
    const c = await import("@/lib/facturacion/contexto-factura");
    vi.mocked(c.fact4Disponible).mockResolvedValue(false);
    for (const body of [
      { clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }], ...F4 },
      { clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }] },
    ]) {
      const res = await post(body);
      expect(res.status).toBe(503);
      expect((await res.json()).error).toContain("migración FACT-4");
    }
    expect(previsualizarFactura).not.toHaveBeenCalled();
  });

  it("con la migración aplicada, un payload del modelo anterior (sin líneas ni condición de pago) → 400, no se degrada", async () => {
    const res = await post({ clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }] });
    expect(res.status).toBe(400);
    expect(previsualizarFactura).not.toHaveBeenCalled();
  });
});

describe("POST /facturacion/facturas/preview — contrato", () => {
  it("16) la empresa y el usuario salen de la SESIÓN, nunca del cuerpo (un empresaId ajeno enviado se ignora)", async () => {
    const res = await post({ clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }], ...F4, empresaId: 999, usuario: "otro" });
    expect(res.status).toBe(200);
    expect(previsualizarFactura).toHaveBeenCalledWith(
      { empresaId: 7, usuarioId: 3, usuario: "facturador1" },
      { clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }], ...DATOS_F4 },
    );
  });

  it("responde 200 con la vista previa calculada por el servidor y sin caché", async () => {
    const res = await post({ clienteId: 20, planes: [{ planId: 1, montoAsignado: 1000, precioIncluyeIva: true }], ...F4 });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await res.json()).toEqual(PREVIEW);
  });

  it("propaga el rechazo de negocio con su código (p. ej. 409 viaje ya facturado)", async () => {
    vi.mocked(previsualizarFactura).mockResolvedValue({ ok: false, error: "El viaje PLAN-1 ya está vinculado a otra factura.", status: 409 });
    const res = await post({ clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }], ...F4 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("ya está vinculado");
  });

  it("15b) el tratamiento de IVA de CADA línea llega TAL CUAL al cálculo (mezcla incluida)", async () => {
    const planes = [{ planId: 1, precioIncluyeIva: true }, { planId: 2, montoAsignado: 100, precioIncluyeIva: false }];
    await post({ clienteId: 20, planes, ...F4 });
    expect(previsualizarFactura).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ clienteId: 20, planes }));
  });

  it("valida el cuerpo: sin viajes, ids inválidos, montos negativos o JSON roto → 400 sin llamar al servicio", async () => {
    for (const body of [
      { clienteId: 20, planes: [] },
      { clienteId: 0, planes: [{ planId: 1, precioIncluyeIva: true }] },
      { clienteId: 20, planes: [{ planId: -1, precioIncluyeIva: true }] },
      { clienteId: 20, planes: [{ planId: 1, montoAsignado: -5, precioIncluyeIva: true }] },
      { clienteId: "20", planes: [{ planId: 1, precioIncluyeIva: true }] },
      // el tratamiento de IVA es OBLIGATORIO y booleano en CADA línea (nunca se asume ni se infiere)
      { clienteId: 20, planes: [{ planId: 1 }] },
      { clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: true }, { planId: 2 }] },
      { clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: null }] },
      { clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: "true" }] },
      { clienteId: 20, planes: [{ planId: 1, precioIncluyeIva: 1 }] },
      // el campo a nivel de factura ya no existe y no sustituye al de las líneas
      { clienteId: 20, precioIncluyeIva: true, planes: [{ planId: 1 }] },
      null,
    ]) {
      const res = await post(body);
      expect(res.status).toBe(400);
    }
    const rota = await POST(new Request("http://localhost/x", { method: "POST", body: "{no-json" }), ctx);
    expect(rota.status).toBe(400);
    expect(previsualizarFactura).not.toHaveBeenCalled();
  });
});
