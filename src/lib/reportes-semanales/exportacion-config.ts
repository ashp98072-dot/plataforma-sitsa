/**
 * REP-SEM-06 (F5) — configuración de exportación por cliente (`rep_plantillas.columnas_json` + `formato_exportacion`). PURA (sin base de datos).
 *
 * Seguridad por construcción: las columnas son una LISTA BLANCA de datos del reporte. No existe ninguna clave para costos operativos, márgenes ni rentabilidad interna, así que
 * ninguna configuración (ni una manipulada) puede ponerlos en un documento destinado al cliente. Las columnas «solo internas» (calculado, ajuste, estado económico…) se omiten
 * siempre de la audiencia CLIENTE. El IVA nunca se asume: la nota depende de `iva_tratamiento` de la plantilla (POR_LINEA ⇒ «pendiente de definición»).
 */
export const CLAVES_COLUMNA = ["numero", "fecha", "viaje", "placa", "piloto", "auxiliar", "puntos", "ruta", "tamano", "km", "precio_unitario", "monto", "monto_calculado", "monto_ajustado", "estado_economico"] as const;
export type ClaveColumna = (typeof CLAVES_COLUMNA)[number];
export type DefColumna = { clave: ClaveColumna; titulo: string; ancho: number; tipo: "texto" | "entero" | "fecha" | "monto"; soloInterna: boolean };

export const CATALOGO: Record<ClaveColumna, DefColumna> = {
  numero: { clave: "numero", titulo: "No.", ancho: 6, tipo: "entero", soloInterna: false },
  fecha: { clave: "fecha", titulo: "FECHA", ancho: 13, tipo: "fecha", soloInterna: false },
  viaje: { clave: "viaje", titulo: "VIAJE", ancho: 14, tipo: "texto", soloInterna: false },
  placa: { clave: "placa", titulo: "PLACA", ancho: 12, tipo: "texto", soloInterna: false },
  piloto: { clave: "piloto", titulo: "NOMBRE DE PILOTO", ancho: 26, tipo: "texto", soloInterna: false },
  auxiliar: { clave: "auxiliar", titulo: "NOMBRE DEL AUXILIAR", ancho: 26, tipo: "texto", soloInterna: false },
  puntos: { clave: "puntos", titulo: "PUNTO QUE VISITA", ancho: 60, tipo: "texto", soloInterna: false },
  ruta: { clave: "ruta", titulo: "RUTA", ancho: 14, tipo: "texto", soloInterna: false },
  tamano: { clave: "tamano", titulo: "TAMAÑO DE CAMIÓN", ancho: 12, tipo: "texto", soloInterna: false },
  km: { clave: "km", titulo: "KILÓMETROS", ancho: 12, tipo: "entero", soloInterna: false },
  precio_unitario: { clave: "precio_unitario", titulo: "PRECIO X KM / TARIFA", ancho: 14, tipo: "monto", soloInterna: false },
  monto: { clave: "monto", titulo: "COSTO", ancho: 15, tipo: "monto", soloInterna: false },
  monto_calculado: { clave: "monto_calculado", titulo: "MONTO CALCULADO", ancho: 16, tipo: "monto", soloInterna: true },
  monto_ajustado: { clave: "monto_ajustado", titulo: "MONTO AJUSTADO", ancho: 16, tipo: "monto", soloInterna: true },
  estado_economico: { clave: "estado_economico", titulo: "ESTADO ECONÓMICO", ancho: 24, tipo: "texto", soloInterna: true },
};

export type FormatoExportacion = "GENERICO" | "QUEDELY" | "ULTRUS";
export const FORMATOS: readonly FormatoExportacion[] = ["GENERICO", "QUEDELY", "ULTRUS"];
export type ConfigExportacion = {
  version: 1;
  titulo: string;
  columnas: { clave: ClaveColumna; titulo?: string }[];
  /** Totales a mostrar bajo la tabla. */
  totales: { km: boolean; monto: boolean; etiquetaMonto: string };
  /** Leyendas fijas del cliente (p. ej. la advertencia de Ultrus) y bloque de firma de revisión. */
  leyendas: string[];
  firma: string | null;
  mostrarNitCliente: boolean;
};

/** Presets derivados de los formatos Excel originales (cabeceras y orden de columnas tal como los usa cada cliente). */
export const PRESETS: Record<FormatoExportacion, ConfigExportacion> = {
  GENERICO: { version: 1, titulo: "REPORTE DE SERVICIOS DE TRANSPORTE", columnas: ["numero", "fecha", "viaje", "placa", "piloto", "puntos", "km", "monto"].map((clave) => ({ clave: clave as ClaveColumna })), totales: { km: true, monto: true, etiquetaMonto: "Total" }, leyendas: [], firma: null, mostrarNitCliente: true },
  QUEDELY: { version: 1, titulo: "REPORTE DE SERVICIOS DE FLETE", columnas: [{ clave: "fecha" }, { clave: "placa" }, { clave: "piloto", titulo: "NOMBRE PILOTO" }, { clave: "auxiliar", titulo: "NOMBRE AUXILIAR" }, { clave: "puntos" }, { clave: "km", titulo: "KILOMETROS" }, { clave: "precio_unitario", titulo: "PRECIO X KMS" }, { clave: "monto" }], totales: { km: true, monto: true, etiquetaMonto: "Costo Total de la Semana" }, leyendas: [], firma: null, mostrarNitCliente: true },
  ULTRUS: {
    version: 1, titulo: "ORDEN DE SERVICIO TRANSPORTE",
    columnas: [{ clave: "numero" }, { clave: "fecha", titulo: "FECHA DE MOVIMIENTO" }, { clave: "puntos", titulo: "TIENDAS O ZONA VISITADAS" }, { clave: "tamano" }, { clave: "piloto", titulo: "PILOTO" }, { clave: "placa" }, { clave: "monto", titulo: "TARIFA" }],
    totales: { km: false, monto: true, etiquetaMonto: "MONTO TOTAL" },
    leyendas: ["ATENCIÓN: A este reporte debe adjuntarle la hoja de liquidación de ruta firmada de cada movimiento reportado.", "Si existe diferencia en una tarifa descrita en este detalle el reporte no se aceptará hasta que presente su corrección."],
    firma: "Revisado por: COORDINADOR DE TRANSPORTE", mostrarNitCliente: false,
  },
};

const MAX_TEXTO = 120;
export type ResultadoConfig = { ok: true; config: ConfigExportacion } | { ok: false; errores: string[] };

/** Valida una configuración cualquiera (JSON de la base o del cliente HTTP). Lista blanca estricta: toda clave desconocida se rechaza. */
export function validarConfig(v: unknown): ResultadoConfig {
  const e: string[] = [];
  if (v === null || typeof v !== "object" || Array.isArray(v)) return { ok: false, errores: ["La configuración debe ser un objeto."] };
  const o = v as Record<string, unknown>;
  const permitidas = new Set(["version", "titulo", "columnas", "totales", "leyendas", "firma", "mostrarNitCliente"]);
  for (const k of Object.keys(o)) if (!permitidas.has(k)) e.push(`Clave no permitida: ${k}.`);
  if (o.version !== 1) e.push("version debe ser 1.");
  const txt = (x: unknown, c: string, max = MAX_TEXTO) => { if (typeof x !== "string" || x.trim().length === 0 || x.length > max || /[\u0000-\u001f]/.test(x.replace(/\n/g, ""))) e.push(`${c} no es válido.`); };
  txt(o.titulo, "titulo");
  const cols: ConfigExportacion["columnas"] = [];
  if (!Array.isArray(o.columnas) || o.columnas.length < 1 || o.columnas.length > 15) e.push("columnas debe tener entre 1 y 15 elementos.");
  else {
    const vistas = new Set<string>();
    for (const c of o.columnas) {
      if (c === null || typeof c !== "object") { e.push("Columna no válida."); continue; }
      const col = c as Record<string, unknown>;
      for (const k of Object.keys(col)) if (k !== "clave" && k !== "titulo") e.push(`Clave de columna no permitida: ${k}.`);
      if (typeof col.clave !== "string" || !(CLAVES_COLUMNA as readonly string[]).includes(col.clave)) { e.push(`Columna desconocida: ${String(col.clave).slice(0, 40)}.`); continue; }
      if (vistas.has(col.clave)) e.push(`Columna repetida: ${col.clave}.`);
      vistas.add(col.clave);
      if (col.titulo !== undefined) txt(col.titulo, `titulo de ${col.clave}`, 60);
      cols.push({ clave: col.clave as ClaveColumna, ...(typeof col.titulo === "string" ? { titulo: col.titulo.trim() } : {}) });
    }
  }
  const t = o.totales as Record<string, unknown> | undefined;
  if (!t || typeof t !== "object" || typeof t.km !== "boolean" || typeof t.monto !== "boolean") e.push("totales no es válido.");
  else { for (const k of Object.keys(t)) if (!["km", "monto", "etiquetaMonto"].includes(k)) e.push(`Clave de totales no permitida: ${k}.`); txt(t.etiquetaMonto, "etiquetaMonto", 60); }
  if (!Array.isArray(o.leyendas) || o.leyendas.length > 6) e.push("leyendas debe ser una lista de hasta 6 textos."); else for (const l of o.leyendas) txt(l, "leyenda", 400);
  if (o.firma !== null) txt(o.firma, "firma", 120);
  if (typeof o.mostrarNitCliente !== "boolean") e.push("mostrarNitCliente debe ser booleano.");
  if (t && typeof t === "object" && t.monto === true && !cols.some((c) => c.clave === "monto")) e.push("Para mostrar el total del monto debe incluirse la columna «monto».");
  if (t && typeof t === "object" && t.km === true && !cols.some((c) => c.clave === "km")) e.push("Para mostrar el total de kilómetros debe incluirse la columna «km».");
  if (e.length) return { ok: false, errores: e };
  return { ok: true, config: { version: 1, titulo: (o.titulo as string).trim(), columnas: cols, totales: { km: (t as { km: boolean }).km, monto: (t as { monto: boolean }).monto, etiquetaMonto: ((t as { etiquetaMonto: string }).etiquetaMonto).trim() }, leyendas: (o.leyendas as string[]).map((x) => x.trim()), firma: o.firma === null ? null : (o.firma as string).trim(), mostrarNitCliente: o.mostrarNitCliente as boolean } };
}

/** Configuración efectiva de una plantilla: la guardada si es válida; si falta o está dañada, el preset del formato (o el genérico). Nunca lanza. */
export function configEfectiva(columnasJson: unknown, formato: string | null): { config: ConfigExportacion; formato: FormatoExportacion; origen: "GUARDADA" | "PRESET" } {
  const f = (FORMATOS as readonly string[]).includes(formato ?? "") ? (formato as FormatoExportacion) : "GENERICO";
  let parsed: unknown = columnasJson;
  if (typeof parsed === "string") { try { parsed = JSON.parse(parsed); } catch { parsed = null; } }
  const r = validarConfig(parsed);
  return r.ok ? { config: r.config, formato: f, origen: "GUARDADA" } : { config: PRESETS[f], formato: f, origen: "PRESET" };
}

/** Columnas efectivas para una audiencia: CLIENTE nunca incluye columnas internas; siempre hay al menos una. */
export function columnasPara(config: ConfigExportacion, audiencia: "CLIENTE" | "INTERNO"): { def: DefColumna; titulo: string }[] {
  return config.columnas.map((c) => ({ def: CATALOGO[c.clave], titulo: c.titulo ?? CATALOGO[c.clave].titulo })).filter((c) => audiencia === "INTERNO" || !c.def.soloInterna);
}
