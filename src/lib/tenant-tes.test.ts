import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./session", () => ({ getSession: vi.fn(), createSessionToken: vi.fn(), setSessionCookie: vi.fn() }));
vi.mock("./empresas", () => ({ obtenerEmpresaPorSlug: vi.fn(), empresasParaUsuario: vi.fn() }));
vi.mock("./permisos", async (original) => ({ ...(await original<typeof import("./permisos")>()), permisosEfectivos: vi.fn() }));
import { getSession } from "./session";
import { obtenerEmpresaPorSlug, empresasParaUsuario } from "./empresas";
import { permisosEfectivos } from "./permisos";
import { requireTenantTes } from "./tenant";
import { PERMISOS_TES, PLATAFORMA_PERMISIBLES, moduloEmpresaDelPermiso, modulosPropiosDelRol } from "./permisos-shared";
import { CATALOGO_PERMISOS } from "./permisos-catalogo";

const empresa = { id: 7, slug: "kt", nombre: "KT", activa: true, modulos: ["contabilidad"] };
const fila = (modulo: string, v: boolean, e: boolean) => ({ modulo, puedeVer: v, puedeCrear: false, puedeEditar: e, puedeEliminar: false });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getSession).mockResolvedValue({ id: 3, rol: "Contabilidad", username: "conta", empresaId: 7 } as never);
  vi.mocked(obtenerEmpresaPorSlug).mockResolvedValue(empresa as never);
  vi.mocked(empresasParaUsuario).mockResolvedValue([empresa] as never);
});

describe("permisos propios de Tesorería (MIL-TES-01 T1)", () => {
  it("sin filas propias se niega, incluso con contabilidad:editar (no hay fallback)", async () => {
    vi.mocked(permisosEfectivos).mockResolvedValue([fila("contabilidad", true, true), fila("cxp_pagos", true, true)]);
    for (const f of PERMISOS_TES) {
      expect((await requireTenantTes("kt", f, "ver")).error?.status).toBe(403);
      expect((await requireTenantTes("kt", f, "editar")).error?.status).toBe(403);
    }
  });
  it("ver no permite editar; cada fila es independiente; la matriz V2 respeta denegaciones", async () => {
    vi.mocked(permisosEfectivos).mockResolvedValue([fila("tes_chequeras", true, false), fila("tes_numeros", false, true)]);
    expect((await requireTenantTes("kt", "tes_chequeras", "ver")).error).toBeUndefined();
    expect((await requireTenantTes("kt", "tes_chequeras", "editar")).error?.status).toBe(403);
    expect((await requireTenantTes("kt", "tes_numeros", "editar")).error).toBeUndefined();
    // matriz legacy: editar implica ver (comportamiento general de tienePermiso); con la matriz V2 la denegación explícita se respeta
    expect((await requireTenantTes("kt", "tes_numeros", "ver")).error).toBeUndefined();
    vi.mocked(permisosEfectivos).mockResolvedValue([fila("permisos_acciones_v2", true, false), fila("tes_chequeras", true, false), fila("tes_numeros", false, true)]);
    expect((await requireTenantTes("kt", "tes_numeros", "ver")).error?.status).toBe(403);
    expect((await requireTenantTes("kt", "tes_numeros", "editar")).error).toBeUndefined();
    expect((await requireTenantTes("kt", "tes_bancos", "ver")).error?.status).toBe(403);
    expect((await requireTenantTes("kt", "tes_politica", "editar")).error?.status).toBe(403);
  });
  it("la empresa sin el módulo Contabilidad queda cerrada aunque el usuario tenga la fila", async () => {
    vi.mocked(obtenerEmpresaPorSlug).mockResolvedValue({ ...empresa, modulos: ["tms"] } as never);
    vi.mocked(permisosEfectivos).mockResolvedValue([fila("tes_bancos", true, true)]);
    expect((await requireTenantTes("kt", "tes_bancos", "ver")).error?.status).toBe(403);
  });
  it("catálogo: filas registradas en Contabilidad, ningún rol las trae por defecto, editar exige ver", () => {
    expect(PERMISOS_TES).toEqual(["tes_bancos", "tes_chequeras", "tes_numeros", "tes_politica", "tes_bitacora", "tes_desembolsos", "tes_autorizar", "tes_cheques", "tes_conciliacion"]);
    for (const p of PERMISOS_TES) {
      expect(PLATAFORMA_PERMISIBLES).toContain(p);
      expect(moduloEmpresaDelPermiso(p)).toBe("contabilidad");
      for (const rol of ["Contabilidad", "Visualizador", "Facturacion"]) expect(modulosPropiosDelRol(rol as never)).not.toContain(p);
    }
    const acciones = CATALOGO_PERMISOS.find(x => x.id === "contabilidad")!.acciones;
    expect(acciones.map(a => a.id)).toEqual(expect.arrayContaining(["tes_ver_bancos", "tes_editar_bancos", "tes_ver_chequeras", "tes_editar_chequeras", "tes_numerar_cheques", "tes_ver_politica", "tes_editar_politica", "tes_ver_bitacora"]));
    expect(acciones.map(a => a.id)).toEqual(expect.arrayContaining(["tes_ver_desembolsos", "tes_preparar_desembolsos", "tes_autorizar_desembolsos", "tes_ver_cheques", "tes_gestionar_cheques", "tes_ver_conciliacion", "tes_conciliar"]));
    expect(acciones.find(a => a.id === "tes_editar_chequeras")).toMatchObject({ requiere: "tes_ver_chequeras" });
    expect(acciones.find(a => a.id === "tes_autorizar_desembolsos")).toMatchObject({ requiere: "tes_ver_desembolsos" });   // autorizar no se confunde con preparar
    expect(new Set(acciones.map(a => a.id)).size).toBe(acciones.length);
  });
});
