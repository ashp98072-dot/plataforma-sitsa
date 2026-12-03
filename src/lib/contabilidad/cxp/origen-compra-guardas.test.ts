import { beforeEach, expect, it, vi } from "vitest";
const lab = vi.hoisted(() => ({ session: true, allowed: true, compras: true, cxp: true, query: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession: async () => lab.session ? { id: 12, username: "qa", rol: "Contabilidad", empresaId: 101 } : null, createSessionToken: vi.fn(), setSessionCookie: vi.fn() }));
vi.mock("@/lib/empresas", () => ({ obtenerEmpresaPorSlug: async () => ({ id: 101, slug: "qa", activa: true, modulos: ["contabilidad", "tms"] }), empresasParaUsuario: async () => lab.allowed ? [{ id: 101 }] : [] }));
vi.mock("@/lib/db", () => ({ query: lab.query, getPool: () => { throw new Error("pool no permitido"); } }));
import { origenCompraHttp } from "./origen-compra-http";
const req = () => new Request("http://localhost/x?entidad=5");
beforeEach(() => {
  lab.session = lab.allowed = lab.compras = lab.cxp = true;
  lab.query.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes("usuario_modulo")) return [
      { modulo: "cxp_facturas", puede_ver: +lab.cxp, puede_crear: 0, puede_editar: 0, puede_eliminar: 0 },
      { modulo: "compras_requerimientos", puede_ver: +lab.compras, puede_crear: 0, puede_editar: 0, puede_eliminar: 0 },
      { modulo: "permisos_acciones_v2", puede_ver: 1, puede_crear: 0, puede_editar: 0, puede_eliminar: 0 },
    ];
    if (sql.includes("FROM compras_requerimientos r")) return [];
    throw new Error(`Consulta inesperada: ${sql}`);
  });
});
it.each(["session", "allowed", "compras", "cxp"] as const)("guardas reales bloquean %s ausente", async clave => {
  lab[clave] = false;
  const response = await origenCompraHttp(req(), "qa", "3", "7");
  expect([401, 403]).toContain(response.status);
  expect(lab.query.mock.calls.some(([sql]) => String(sql).includes("FROM compras_requerimientos r"))).toBe(false);
});
it("ambos permisos no suplen la autorización individual", async () => {
  const response = await origenCompraHttp(req(), "qa", "3", "7");
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ codigo: "AUTORIZACION_ENTIDAD_PENDIENTE" });
  expect(lab.query.mock.calls.some(([sql]) => String(sql).includes("FROM compras_requerimientos r") || String(sql).includes("cont_entidad_usuarios"))).toBe(false);
});
