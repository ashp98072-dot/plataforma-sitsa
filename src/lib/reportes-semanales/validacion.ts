/**
 * REP-SEM-04 (F2) — validación en SERVIDOR de los filtros de recuperación de viajes. Nada del cliente se asume válido:
 * ids enteros positivos, fechas reales, rango acotado, listas cerradas y paginación con tope. Un valor inválido se RECHAZA
 * (400); no se corrige en silencio.
 */
export const ESTADOS_FILTRABLES = ["Programado", "Cargado", "En ruta", "Descargado", "Cerrado"] as const;
export const FILTROS_REPORTE = ["todos", "sin_reporte", "en_reporte"] as const;
export const FILTROS_FACTURACION = ["todos", "sin_facturar", "borrador", "facturado", "inconsistente"] as const;
export const MAX_DIAS_RANGO = 92;
export const PAGE_SIZE_DEFECTO = 25;
export const PAGE_SIZE_MAXIMO = 100;
export const PAGINA_MAXIMA = 10_000;
export const MAX_LARGO_BUSQUEDA = 80;

export type FiltrosViajes = {
  clienteId: number;
  fechaDesde: string;
  fechaHasta: string;
  estado: (typeof ESTADOS_FILTRABLES)[number] | null;
  reporte: (typeof FILTROS_REPORTE)[number];
  facturacion: (typeof FILTROS_FACTURACION)[number];
  q: string;
  page: number;
  pageSize: number;
};

export type ErrorCampo = { campo: string; mensaje: string };
export type ResultadoValidacion = { ok: true; filtros: FiltrosViajes } | { ok: false; errores: ErrorCampo[] };

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Fecha de calendario REAL (rechaza 2026-02-30). Devuelve días desde época o null. */
export function diaDeFecha(texto: string): number | null {
  if (!FECHA_RE.test(texto)) return null;
  const [a, m, d] = texto.split("-").map(Number);
  const t = Date.UTC(a, m - 1, d);
  const f = new Date(t);
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null;
  return Math.floor(t / 86_400_000);
}

const entero = (v: string | null): number | null => (v !== null && /^\d{1,9}$/.test(v.trim()) ? Number(v.trim()) : null);

export function validarFiltrosViajes(params: URLSearchParams): ResultadoValidacion {
  const errores: ErrorCampo[] = [];
  const err = (campo: string, mensaje: string) => errores.push({ campo, mensaje });

  const clienteId = entero(params.get("clienteId"));
  if (clienteId === null || clienteId <= 0) err("clienteId", "Selecciona un cliente.");

  const desde = params.get("fechaDesde")?.trim() ?? "";
  const hasta = params.get("fechaHasta")?.trim() ?? "";
  const dDesde = desde ? diaDeFecha(desde) : null;
  const dHasta = hasta ? diaDeFecha(hasta) : null;
  if (dDesde === null) err("fechaDesde", "Indica una fecha inicial válida (AAAA-MM-DD).");
  if (dHasta === null) err("fechaHasta", "Indica una fecha final válida (AAAA-MM-DD).");
  if (dDesde !== null && dHasta !== null) {
    if (dHasta < dDesde) err("fechaHasta", "La fecha final no puede ser anterior a la inicial.");
    else if (dHasta - dDesde + 1 > MAX_DIAS_RANGO) err("fechaHasta", `El rango no puede superar ${MAX_DIAS_RANGO} días.`);
  }

  const estadoRaw = params.get("estado")?.trim() ?? "";
  let estado: FiltrosViajes["estado"] = null;
  if (estadoRaw && estadoRaw !== "todos") {
    if ((ESTADOS_FILTRABLES as readonly string[]).includes(estadoRaw)) estado = estadoRaw as FiltrosViajes["estado"];
    else err("estado", "Estado no permitido.");
  }

  const lista = <T extends string>(campo: string, valores: readonly T[], defecto: T): T => {
    const v = params.get(campo)?.trim() ?? "";
    if (!v) return defecto;
    if ((valores as readonly string[]).includes(v)) return v as T;
    err(campo, "Valor no permitido.");
    return defecto;
  };
  const reporte = lista("reporte", FILTROS_REPORTE, "todos");
  const facturacion = lista("facturacion", FILTROS_FACTURACION, "todos");

  const q = (params.get("q") ?? "").trim();
  if (q.length > MAX_LARGO_BUSQUEDA) err("q", `La búsqueda no puede superar ${MAX_LARGO_BUSQUEDA} caracteres.`);

  let page = 1;
  const pageRaw = params.get("page");
  if (pageRaw !== null && pageRaw !== "") {
    const p = entero(pageRaw);
    if (p === null || p < 1 || p > PAGINA_MAXIMA) err("page", "Página no válida."); else page = p;
  }
  let pageSize = PAGE_SIZE_DEFECTO;
  const sizeRaw = params.get("pageSize");
  if (sizeRaw !== null && sizeRaw !== "") {
    const s = entero(sizeRaw);
    if (s === null || s < 1 || s > PAGE_SIZE_MAXIMO) err("pageSize", `El tamaño de página debe estar entre 1 y ${PAGE_SIZE_MAXIMO}.`); else pageSize = s;
  }

  if (errores.length) return { ok: false, errores };
  return { ok: true, filtros: { clienteId: clienteId as number, fechaDesde: desde, fechaHasta: hasta, estado, reporte, facturacion, q, page, pageSize } };
}
