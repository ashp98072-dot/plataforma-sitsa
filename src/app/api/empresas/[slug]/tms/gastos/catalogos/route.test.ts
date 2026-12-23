import {readFileSync} from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantGastos: vi.fn() }));
// Contrato vigente: el catálogo de vehículos pasa además por la resolución de alias de fusión / identidad física (lecturas opcionales de esquema). Esta prueba evalúa
// la regla de ACCESO (propios + compartidos, activos, sin duplicados) con el helper real de Flota, así que la resolución de alias se simula sin alias ni fusiones.
vi.mock("@/lib/flota/vehiculos-alias", () => ({ catalogoSinAlias: vi.fn(async (v: unknown[]) => v), canonicosDeAlias: vi.fn(async () => new Map()) }));

import { query } from "@/lib/db";
import { requireTenantGastos } from "@/lib/tenant";
import { GET } from "./route";

const ctx = { params: Promise.resolve({ slug: "kt-monaco" }) };

function datosCatalogos(vehiculos: unknown[] = [{ id: 2, placa: "C-130BQ", marca: "Hino", modelo: "500" }]) {
  vi.mocked(query)
    .mockResolvedValueOnce([
      { id: 1, codigo: "EMP-1", nombre: "Carlos Abel Pineda", puesto: "Piloto", cuenta_bancaria: "123456", telefono: "55551234" },
      { id: 8, codigo: "EMP-8", nombre: "Empleado con cuenta", puesto: "Contador", cuenta_bancaria: "00123456789" },
    ] as never)
    .mockResolvedValueOnce(vehiculos as never)
    .mockResolvedValueOnce([{ id: 3, nombre: "Cliente Uno", nit: "123-4" }] as never)
    .mockResolvedValueOnce([{
      id: 4, codigo: "PLAN-1", cliente_id: 3, cliente_nombre: "Cliente Uno", fecha_plan: "2026-09-09",
      vehiculo_id: 2, placa: "C-130BQ", empleado_id: 1, empleado_nombre: "Carlos Abel Pineda",
      empleado_puesto: "Piloto", empleado_cuenta: "123456",
    }] as never)
    .mockResolvedValueOnce([
      { id: 5, nombre: "Operador Uno", rol_global: "Operaciones" },
      { id: 6, nombre: "Contadora", rol_global: "Contabilidad" },
    ] as never)
    .mockResolvedValueOnce([
      { id: 10, codigo: "KT", nombre: "Kuiqtrans" },
      { id: 11, codigo: "MONACO", nombre: "Logiservicios Mónaco" },
    ] as never);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireTenantGastos).mockResolvedValue({ error: null, empresa: { id: 7 } } as never);
});

describe("GET catálogos de Gastos/Fondos", () => {
  it("retorna empleados, vehículos, clientes, planes, usuarios y solicitantes con sus datos", async () => {
    datosCatalogos();
    const response = await GET(new Request("http://local"), ctx);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.empleados).toEqual([
      { id: 1, codigo: "EMP-1", nombre: "Carlos Abel Pineda", puesto: "Piloto", cuentaBancaria: "123456", telefono: "55551234" },
      { id: 8, codigo: "EMP-8", nombre: "Empleado con cuenta", puesto: "Contador", cuentaBancaria: "00123456789", telefono: null },
    ]);
    expect(body.vehiculos).toEqual([{ id: 2, placa: "C-130BQ", marca: "Hino", modelo: "500", compartido: false, empresaDuenaId: null, empresaDuenaNombre: null }]);
    expect(body.clientes).toEqual([{ id: 3, codigo: null, nombre: "Cliente Uno", nit: "123-4" }]);
    expect(body.planes).toEqual([{
      id: 4, codigo: "PLAN-1", clienteId: 3, clienteNombre: "Cliente Uno", fechaPlan: "2026-09-09",
      vehiculoId: 2, placa: "C-130BQ", empleadoId: 1, empleadoNombre: "Carlos Abel Pineda",
      empleadoPuesto: "Piloto", empleadoCuenta: "123456", empleadoTelefono: null,
    }]);
    expect(body.usuarios).toHaveLength(2);
    // Contrato vigente (identidad-administrativa.ts, ROLES_SOLICITANTE_FONDOS_GASTOS): en Fondos y Gastos también solicitan Contabilidad, Admin, Facturador, RRHH y coordinadores.
    expect(body.solicitantes).toEqual([{ id: 5, nombre: "Operador Uno" }, { id: 6, nombre: "Contadora" }]);
    expect(body.usuariosOperaciones).toEqual(body.solicitantes);
    expect(body.entidadesRequirentes).toEqual([
      { id: 10, codigo: "KT", nombre: "Kuiqtrans" },
      { id: 11, codigo: "MONACO", nombre: "Logiservicios Mónaco" },
    ]);
  });

  /**
   * FONDOS-GASTOS-METODO-PAGO-1 — Fondos reutiliza este MISMO catálogo
   * compartido (ya usado para empleados/vehículos/clientes/planes) para
   * el selector de método de pago, sin duplicar el catálogo de Gastos.
   */
  it("incluye el catálogo de métodos de pago (mismo que ya usa Gastos)", async () => {
    datosCatalogos();
    const response = await GET(new Request("http://local"), ctx);
    const body = await response.json();
    expect(body.metodosPago).toEqual(["Efectivo", "Transferencia", "Transferencia móvil", "Tarjeta", "Cheque", "Otro"]);
  });

  /**
   * GASTOS-COMPROBANTE-404-1 — Fondos reutiliza este MISMO catálogo
   * compartido para el selector de categoría (antes tenía un arreglo
   * propio hardcodeado y desactualizado en fondos/page.tsx) — incluye
   * "Bonificación" y "Reintegro de gastos", requeridas también en Fondos.
   */
  it("incluye el catálogo de categorías (mismo que ya usa Gastos, con Bonificación y Reintegro de gastos)", async () => {
    datosCatalogos();
    const response = await GET(new Request("http://local"), ctx);
    const body = await response.json();
    expect(body.categorias).toContain("Bonificación");
    expect(body.categorias).toContain("Reintegro de gastos");
    expect(body.categorias[body.categorias.length - 1]).toBe("Otros");
  });

  it("incluye cualquier empleado activo de la empresa sin filtrar por puesto o vínculo TMS", async () => {
    datosCatalogos();
    const response = await GET(new Request("http://local"), ctx);
    const body = await response.json();
    expect(body.empleados.map((e: { puesto: string }) => e.puesto)).toEqual(["Piloto", "Contador"]);
    const sql = String(vi.mocked(query).mock.calls[0][0]);
    expect(sql).toContain("empresa_id = ? AND estado = 'Activo'");
    expect(sql).not.toMatch(/puesto\s*(=|IN)|tms_personal/i);
  });

  it("mantiene empresa_id del tenant en todas las consultas", async () => {
    datosCatalogos();
    await GET(new Request("http://local"), ctx);
    expect(requireTenantGastos).toHaveBeenCalledWith("kt-monaco", "ver");
    for (const llamada of vi.mocked(query).mock.calls) expect(llamada[1]).toContain(7);
  });

  it("la consulta de clientes usa solo columnas reales y no solicita codigo", async () => {
    datosCatalogos();
    await GET(new Request("http://local"), ctx);
    const sql = String(vi.mocked(query).mock.calls[2][0]);
    expect(sql).toContain("SELECT id, nombre, nit FROM tms_clientes");
    expect(sql).not.toMatch(/SELECT[^]*\bcodigo\b[^]*FROM tms_clientes/);
  });

  it("resuelve unidad y piloto del plan mediante sus vínculos reales y por empresa", async () => {
    datosCatalogos();
    await GET(new Request("http://local"), ctx);
    const sql = String(vi.mocked(query).mock.calls[3][0]);
    expect(sql).toContain("u.flota_vehiculo_id");
    expect(sql).toContain("pil.id_empleado");
    expect(sql).toContain("u.empresa_id = p.empresa_id");
    expect(sql).toContain("pil.empresa_id = p.empresa_id");
    expect(sql).toContain("e.empresa_id = p.empresa_id");
  });

  it("si una consulta crítica falla devuelve error claro y registra el catálogo", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(query).mockRejectedValueOnce(new Error("Unknown column"));
    const response = await GET(new Request("http://local"), ctx);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "No se pudo cargar el catálogo de empleados." });
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("empleados"), expect.any(Error));
    spy.mockRestore();
  });
});

/**
 * SOLICITUDES DE FONDO: VEHÍCULOS COMPARTIDOS — el selector ofrece los vehículos PROPIOS + los COMPARTIDOS con la empresa activa
 * (listarVehiculosAccesibles, la regla de Flota), solo activos y sin duplicados. Los campos nuevos son aditivos.
 */
describe("GET catálogos — vehículos propios + compartidos", () => {
  const propio = { id: 1, empresa_id: 7, placa: "M-001MON", marca: "Hino", modelo: "500", activo: 1, compartido: 0, empresa_duena_nombre: "Logiservicios Mónaco" };
  const compartido = { id: 2, empresa_id: 3, placa: "C-091BXF", marca: "Volvo", modelo: "FH", activo: 1, compartido: 1, empresa_duena_nombre: "Frescofresh" };

  it("A/B: incluye el vehículo propio y el compartido, con dueña y bandera `compartido`", async () => {
    datosCatalogos([propio, compartido]);
    const body = await (await GET(new Request("http://local"), ctx)).json();
    expect(body.vehiculos).toEqual([
      { id: 1, placa: "M-001MON", marca: "Hino", modelo: "500", compartido: false, empresaDuenaId: 7, empresaDuenaNombre: "Logiservicios Mónaco" },
      { id: 2, placa: "C-091BXF", marca: "Volvo", modelo: "FH", compartido: true, empresaDuenaId: 3, empresaDuenaNombre: "Frescofresh" },
    ]);
  });

  it("usa la lógica de acceso de Flota con la empresa de la SESIÓN (no un `empresa_id = ?` propio)", async () => {
    datosCatalogos([propio, compartido]);
    await GET(new Request("http://local"), ctx);
    const [sql, params] = vi.mocked(query).mock.calls[1];
    expect(sql).toContain("flota_vehiculo_acceso");
    expect(params).toEqual([7, 7, 7]);
  });

  it("E: los vehículos inactivos no son seleccionables (aunque sean propios o compartidos)", async () => {
    datosCatalogos([propio, { ...compartido, id: 5, placa: "C-INACT", activo: 0 }, { ...propio, id: 6, placa: "M-INACT", activo: 0 }]);
    const body = await (await GET(new Request("http://local"), ctx)).json();
    expect(body.vehiculos.map((v: { placa: string }) => v.placa)).toEqual(["M-001MON"]);
  });

  it("L: sin duplicados (un vehículo propio también presente como acceso aparece una sola vez)", async () => {
    datosCatalogos([propio, { ...propio }, compartido, { ...compartido }]);
    const body = await (await GET(new Request("http://local"), ctx)).json();
    expect(body.vehiculos.map((v: { id: number }) => v.id)).toEqual([1, 2]);
  });

  it("el catálogo de PLANES acepta unidades compartidas, sin ampliar el acceso a planes de otras empresas", async () => {
    datosCatalogos([propio]);
    await GET(new Request("http://local"), ctx);
    const [sql, params] = vi.mocked(query).mock.calls[3];
    expect(sql).toContain("FROM tms_planes_viaje p");
    expect(sql).toContain("p.empresa_id = ?");
    expect(sql).toContain("fva.empresa_id = p.empresa_id");
    expect(sql).not.toContain("fv.empresa_id = p.empresa_id AND");
    expect(params).toEqual([7]);
  });
});

it('sirve Viaticos una sola vez para los dos formularios y los filtros',async()=>{
 datosCatalogos();const body=await (await GET(new Request('http://local'),ctx)).json();
 expect(body.categorias.filter((c:string)=>c==='Viáticos')).toHaveLength(1);
 expect(body.categorias).toEqual(expect.arrayContaining(['Comida','Hospedaje','Transporte','Otros']));
 const fondos=readFileSync('src/app/e/[slug]/fondos/page.tsx','utf8');const gastos=readFileSync('src/app/e/[slug]/gastos/page.tsx','utf8');
 expect(fondos).toContain('categorias: data.categorias ?? []');expect(fondos).toContain('catalogos.categorias.map');
 expect(gastos).toContain('setCategorias(dGastos.categorias ?? [])');expect(gastos.match(/categorias.map/g)?.length).toBeGreaterThanOrEqual(3);
});
