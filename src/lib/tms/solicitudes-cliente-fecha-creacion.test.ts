import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ execute: vi.fn(), getPool: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/auditoria", () => ({ registrarAuditoria: vi.fn(), registrarAuditoriaTx: vi.fn() }));
vi.mock("@/lib/tms/paradas", () => ({ guardarParadasPlan: vi.fn() }));

import { query } from "@/lib/db";
import { listarSolicitudesCliente } from "@/lib/tms/solicitudes-cliente";
import { listarSolicitudesClienteInterno } from "@/lib/tms/solicitudes-cliente-operaciones";

// H27 (API-16): `creado_en` llega como Date (mysql2 con timezone «local»). `String(Date)` daba «Tue Dec 08 2026 …» y la pantalla (`slice(0,16).replace("T"," ")`) mostraba « ue Dec 08 2026».
// Ahora se normaliza a `AAAA-MM-DD HH:mm:ss` con los componentes LOCALES (= reloj de pared guardado), igual que el resto del TMS (`fmtTs`).
const pantalla = (creadoEn: string) => creadoEn.slice(0, 16).replace("T", " ");   // la misma expresión de la bandeja, el detalle interno y el portal del cliente
const fila = (creado: unknown) => ({ id: 1, cliente_id: 7, cliente_nombre: "Cliente", estado: "SOLICITADA", fecha_solicitada: "2026-12-10", hora_solicitada: null, referencia_cliente: "PSabc", cantidad_entregas: 1, plan_id: null, creado_en: creado, creado_por_usuario_cliente_id: 1, creado_por_nombre: null, plan_codigo: null });

describe("H27 fecha de creación de la solicitud", () => {
  beforeEach(() => { vi.mocked(query).mockReset(); });

  it("una fecha (Date) del pool se muestra como «2026-12-08 08:41», con el reloj de pared guardado y sin importar la zona del proceso", async () => {
    vi.mocked(query).mockResolvedValue([fila(new Date(2026, 11, 8, 8, 41, 12))] as never);   // componentes locales: el valor que MariaDB guardó
    const [interna] = await listarSolicitudesClienteInterno(1);
    expect(interna.creadoEn).toBe("2026-12-08 08:41:12"); expect(pantalla(interna.creadoEn)).toBe("2026-12-08 08:41");
    const [cliente] = await listarSolicitudesCliente(1, 7);
    expect(cliente.creadoEn).toBe("2026-12-08 08:41:12");
  });
  it("regresión: nunca aparece el formato de Date.toString() (« ue Dec 08 2026»)", async () => {
    vi.mocked(query).mockResolvedValue([fila(new Date(2026, 11, 8, 8, 41, 12))] as never);
    const [f] = await listarSolicitudesClienteInterno(1);
    expect(f.creadoEn).not.toMatch(/[A-Za-z]{3} [A-Za-z]{3} \d/); expect(pantalla(f.creadoEn)).not.toMatch(/ue Dec/);
  });
  it("una cadena ya normalizada o ISO local se conserva sin desfase", async () => {
    vi.mocked(query).mockResolvedValue([fila("2026-12-08 08:41:12"), fila("2026-12-08T08:41:12")] as never);
    const filas = await listarSolicitudesClienteInterno(1);
    expect(filas.map((f) => f.creadoEn)).toEqual(["2026-12-08 08:41:12", "2026-12-08 08:41:12"]);
  });
  it("un instante UTC con «Z» se convierte al reloj de Guatemala (UTC−6), sin desplazamientos arbitrarios", async () => {
    vi.mocked(query).mockResolvedValue([fila("2026-12-08T14:41:12Z")] as never);
    const [f] = await listarSolicitudesClienteInterno(1);
    expect(f.creadoEn).toBe("2026-12-08 08:41:12");
  });
});
