import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenantProgramacionOTms: vi.fn(), requireTenantProgramacionExportar: vi.fn() }));
vi.mock("@/lib/tms/finanzas-viajes", () => ({ consultarFinanzasPlanes: vi.fn() }));
vi.mock("@/lib/tms/reportes-viajes", () => ({ filtrosReporteDesdeUrl: vi.fn(() => ({})), seleccionarPlanesFinancieros: vi.fn() }));
vi.mock("@/lib/rrhh/export-files", () => ({ tablaAExcel: vi.fn(async () => Buffer.from("excel")), tablaAPdf: vi.fn(async () => Buffer.from("pdf")) }));

import { requireTenantProgramacionOTms, requireTenantProgramacionExportar } from "@/lib/tenant";
import { consultarFinanzasPlanes } from "@/lib/tms/finanzas-viajes";
import { ErrorCobro } from "@/lib/facturacion/cobros";
import * as cobros from "@/lib/facturacion/cobros";
import * as laboratorio from "@/lib/contabilidad/reportes/estados-lab";
import * as acceso from "@/lib/facturacion/anticipos-lab";
import ExcelJS from "exceljs";
import { tablaAPdf } from "@/lib/rrhh/export-files";
import { GET } from "./route";

const ctx = { params: Promise.resolve({ slug: "sintetica" }) };
const guard = { empresa: { id: 1 }, session: { id: 9, username: "actor" } } as never;
const total = [{ moneda: "GTQ", facturas: 1, total: "1000.00", cobrado: "300.00", anticipado: "400.00", pendiente: "300.00" }];

beforeEach(() => {
  vi.stubEnv("MIL06_ESTADOS_LAB", "si");
  vi.mocked(requireTenantProgramacionOTms).mockResolvedValue(guard);
  vi.mocked(requireTenantProgramacionExportar).mockResolvedValue(guard);
  vi.mocked(consultarFinanzasPlanes).mockResolvedValue(total);
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllEnvs(); });

it("utiliza exclusivamente el actor autenticado y devuelve el resumen completo", async () => {
  const res = await GET(new Request("http://localhost/x?entidad=5&usuarioId=999&page=2"), ctx);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ entidad: 5, totales: total, nota: expect.stringContaining("no son necesariamente aditivos") });
  expect(consultarFinanzasPlanes).toHaveBeenCalledWith(1, [], 5, { usuarioId: 9, usuario: "actor" }, expect.any(Function), expect.any(Function));
});

it("devuelve el detalle autorizado sin calcular saldos con flotantes", async () => {
  vi.mocked(consultarFinanzasPlanes).mockImplementationOnce(async (_empresa,_planes,_entidad,_actor,_seleccionar,recibir) => {
    recibir?.([{empresaId:1,entidadId:5,facturaId:10,numeroFactura:"DEMO",moneda:"GTQ",total:"1000.00",cobrado:"300.00",anticipado:"400.00"}]);
    return total;
  });
  const res=await GET(new Request("http://localhost/x?entidad=5"),ctx);
  expect((await res.json()).facturas).toEqual([{numero:"DEMO",moneda:"GTQ",total:"1000.00",cobrado:"300.00",anticipado:"400.00",pendiente:"300.00"}]);
});

it("no propaga propiedades sensibles del lector a JSON, Excel ni PDF", async () => {
  const marcador = "SECRETO-INYECTADO-ANT40";
  vi.mocked(consultarFinanzasPlanes).mockImplementation(async (_empresa,_planes,_entidad,_actor,_seleccionar,recibir) => {
    recibir?.([{empresaId:1,entidadId:5,facturaId:10,numeroFactura:"DEMO",moneda:"GTQ",total:"1000.00",cobrado:"300.00",anticipado:"400.00", secreto:marcador} as never]);
    return [{...total[0], secreto:marcador}];
  });
  const json = await (await GET(new Request("http://localhost/x?entidad=5"),ctx)).json();
  expect(json.totales).toEqual(total);
  expect(json.facturas[0].numero).toBe("DEMO");
  expect(JSON.stringify(json)).not.toContain(marcador);
  const excel = await GET(new Request("http://localhost/x?entidad=5&formato=xlsx"),ctx);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await excel.arrayBuffer() as never);
  expect(JSON.stringify(workbook.model)).not.toContain(marcador);
  expect(workbook.getWorksheet("Finanzas viajes")!.getRow(2).getCell(3).value).toBe(1000);
  await GET(new Request("http://localhost/x?entidad=5&formato=pdf"),ctx);
  expect(JSON.stringify(vi.mocked(tablaAPdf).mock.calls)).not.toContain(marcador);
  expect(vi.mocked(tablaAPdf)).toHaveBeenCalledWith(expect.objectContaining({rows: [["GTQ","1","1000.00","300.00","400.00","300.00"]]}));
});

it("pagina el detalle completo sin cambiar los totales ni perder facturas después de 500", async () => {
  const datos=Array.from({length:551},(_,i)=>({empresaId:1,entidadId:5,facturaId:i+1,numeroFactura:`F-${i+1}`,moneda:"GTQ",total:"1.00",cobrado:"0.00",anticipado:"0.00"}));
  vi.mocked(consultarFinanzasPlanes).mockImplementationOnce(async (_e,_p,_ent,_a,_s,recibir)=>{recibir?.(datos);return total;});
  const res=await GET(new Request("http://localhost/x?entidad=5&paginaDetalle=11"),ctx);
  const body=await res.json();expect(body.totalDetalle).toBe(551);expect(body.facturas).toHaveLength(50);expect(body.facturas[0].numero).toBe("F-501");expect(body.totales).toEqual(total);
  expect((await GET(new Request("http://localhost/x?entidad=5&paginaDetalle=0"),ctx)).status).toBe(400);
});

it("el catálogo fiscal usa el actor de sesión y rechaza permisos revocados", async () => {
  const conexion={query:vi.fn().mockResolvedValue([[{id:5,codigo:"QA",nombre:"Libro"}]])};
  vi.spyOn(cobros,"transaccionCobro").mockImplementation(async fn=>fn(conexion as never));
  vi.spyOn(laboratorio,"exigirLab").mockResolvedValue();
  const permiso=vi.spyOn(acceso,"exigirAccesoTx").mockResolvedValue();
  const res=await GET(new Request("http://localhost/x?catalogo=1&usuarioId=999"),ctx);
  expect(await res.json()).toEqual({entidades:[{id:5,codigo:"QA",nombre:"Libro"}]});
  expect(conexion.query).toHaveBeenCalledWith(expect.any(String),[9,1]);
  expect(permiso).toHaveBeenCalledWith(conexion,{empresaId:1,usuarioId:9,usuario:"actor"},5,false);
  permiso.mockRejectedValueOnce(new ErrorCobro("Permiso revocado",403));
  expect((await GET(new Request("http://localhost/x?catalogo=1"),ctx)).status).toBe(403);
});

it("exige el permiso de exportación y usa la misma lectura fiscal para Excel y PDF", async () => {
  for (const formato of ["xlsx", "pdf"]) {
    const res = await GET(new Request(`http://localhost/x?entidad=5&formato=${formato}`), ctx);
    expect(res.status).toBe(200);
  }
  expect(requireTenantProgramacionExportar).toHaveBeenCalledTimes(2);
  expect(consultarFinanzasPlanes).toHaveBeenCalledTimes(2);
});

it("deniega datos fuera del laboratorio y respeta la revocación fiscal", async () => {
  vi.mocked(consultarFinanzasPlanes).mockRejectedValueOnce(new ErrorCobro("Sin autorización fiscal", 403));
  expect((await GET(new Request("http://localhost/x?entidad=5"), ctx)).status).toBe(403);
  vi.stubEnv("MIL06_ESTADOS_LAB", "no");
  expect((await GET(new Request("http://localhost/x?entidad=5"), ctx)).status).toBe(404);
  expect(consultarFinanzasPlanes).toHaveBeenCalledTimes(1);
});

it("rechaza el límite y no ejecuta consultas cuando falla el permiso de exportar", async () => {
  vi.mocked(consultarFinanzasPlanes).mockRejectedValueOnce(new Error("La consulta supera el máximo de 20000 viajes; reduce el filtro."));
  expect((await GET(new Request("http://localhost/x?entidad=5"), ctx)).status).toBe(400);
  vi.mocked(requireTenantProgramacionExportar).mockResolvedValueOnce({ error: new Response(null, { status: 403 }) } as never);
  expect((await GET(new Request("http://localhost/x?entidad=5&formato=xlsx"), ctx)).status).toBe(403);
  expect(consultarFinanzasPlanes).toHaveBeenCalledTimes(1);
});

it("exporta celdas numéricas con formato y rechaza importes fuera de la precisión de Excel", async () => {
  const res = await GET(new Request("http://localhost/x?entidad=5&formato=xlsx"), ctx);
  expect(res.status).toBe(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await res.arrayBuffer() as never);
  const row = workbook.getWorksheet("Finanzas viajes")!.getRow(2);
  expect([3, 4, 5, 6].map(i => row.getCell(i).value)).toEqual([1000, 300, 400, 300]);
  expect(row.getCell(3).numFmt).toBe("#,##0.00;[Red]-#,##0.00");
  vi.mocked(consultarFinanzasPlanes).mockResolvedValueOnce([{ ...total[0], total: "12345678901234.56" }]);
  const demasiadoGrande = await GET(new Request("http://localhost/x?entidad=5&formato=xlsx"), ctx);
  expect(demasiadoGrande.status).toBe(422);
  expect(await demasiadoGrande.json()).toEqual({ error: "El importe excede la precisión numérica de Excel." });
});
