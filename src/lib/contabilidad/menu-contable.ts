/**
 * MIL-ACEL-UAT-01 (P1-4/5) — ÚNICA fuente del menú de Contabilidad: la barra superior y el índice de módulos de la portada salen de aquí (sin enlaces duplicados ni dispersos).
 * `permiso` solo oculta un enlace cuando la pantalla destino ya exige ese mismo permiso; el servidor sigue exigiéndolo en cada endpoint (esto es comodidad, no seguridad).
 */
export type ItemMenu = { href: string; texto: string; lab?: boolean; permiso?: readonly string[] };
export type GrupoMenu = { id: string; titulo: string; items: readonly ItemMenu[] };

export const MENU_CONTABLE: readonly GrupoMenu[] = [
  { id: "libro", titulo: "Libro y partidas", items: [
    { href: "", texto: "Cuentas y asientos" }, { href: "/reportes", texto: "Reportes (Diario, Mayor, Balance)", permiso: ["contabilidad_diario", "contabilidad_mayor", "contabilidad_balance"] },
    { href: "/estados", texto: "Estados financieros, cierre y saldos iniciales", lab: true }, { href: "/reportes-financieros", texto: "Reportes financieros: jerarquía, anticipos y cartera", lab: true },
    { href: "/estados-entre-entidades", texto: "Estados entre entidades", lab: true }, { href: "/flujo-efectivo", texto: "Proyección de flujo de efectivo", lab: true }] },
  { id: "cartera", titulo: "Cartera y proveedores", items: [
    { href: "/cxc", texto: "Cuentas por cobrar", permiso: ["cxc_cuentas"] }, { href: "/cxp", texto: "Cuentas por pagar", permiso: ["cxp_facturas"] },
    { href: "/notas-fiscales", texto: "Notas de crédito y débito", lab: true }, { href: "/devoluciones-compra", texto: "Devoluciones de compra", lab: true }, { href: "/operaciones", texto: "Operaciones → Contabilidad", lab: true }] },
  { id: "tesoreria", titulo: "Tesorería y bancos", items: [
    { href: "/tesoreria", texto: "Tesorería", lab: true }, { href: "/bancos", texto: "Consultar cuentas bancarias contables" }, { href: "/importacion-extractos", texto: "Importación de extractos bancarios", lab: true },
    { href: "/tesoreria-adjuntos", texto: "Adjuntos financieros", lab: true }] },
  { id: "fiscal", titulo: "Fiscal y análisis", items: [
    { href: "/reportes-fiscales", texto: "Reportes fiscales", lab: true }, { href: "/reconciliacion-fiscal", texto: "Reconciliación y numeración fiscal", lab: true }, { href: "/ajustes", texto: "Ajustes contables", lab: true },
    { href: "/activos-presupuestos", texto: "Activos fijos y presupuestos", lab: true }, { href: "/centros-costo", texto: "Centros de costo", lab: true }, { href: "/monedas", texto: "Multimoneda", lab: true }] },
  { id: "config", titulo: "Configuración", items: [
    { href: "/calendario", texto: "Calendario contable" }, { href: "/periodos", texto: "Control de períodos" }, { href: "/configuracion", texto: "Configuración contable" }, { href: "/entidades", texto: "Configurar libros contables" },
    { href: "/numeraciones", texto: "Numeraciones configurables", lab: true }, { href: "/catalogo-grupos", texto: "Catálogo por grupos 1–5", lab: true }, { href: "/roles-cuentas", texto: "Cuentas por rol", lab: true }] },
  { id: "migracion", titulo: "Migración", items: [
    { href: "/migracion", texto: "Herramientas de migración", lab: true }, { href: "/migracion-neutral", texto: "Migración operativa: formatos neutrales", lab: true }] },
];

export const rutaContable = (slug: string, href: string) => `/e/${encodeURIComponent(slug)}/contabilidad${href}`;
/** ¿Ve el usuario este enlace? Sin `permiso` siempre; con `permiso` basta uno de los listados (Admin ve todo). */
export const itemVisible = (i: ItemMenu, puede: (fila: string) => boolean, admin: boolean) => admin || !i.permiso || i.permiso.some(puede);
/** Marca activo el elemento cuya ruta coincide EXACTAMENTE o es prefijo por segmento más largo (para que «/cxc» no active «/cxc-algo» ni la portada active todo). */
export function itemActivo(slug: string, pathname: string, href: string, todos: readonly string[]): boolean {
  const base = rutaContable(slug, href), p = pathname.replace(/\/+$/, "");
  if (p === base) return true;
  if (href === "") return false;
  if (!p.startsWith(`${base}/`)) return false;
  return !todos.some(h => h !== href && h.length > href.length && (p === rutaContable(slug, h) || p.startsWith(`${rutaContable(slug, h)}/`)));
}
