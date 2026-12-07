import sharp from "sharp";

/**
 * API-16 — control de calidad de fotografías de evidencia (PROPUESTA, no cableado a ninguna ruta todavía).
 *
 * Hallazgo: `guardarUpload` solo valida extensión y tamaño (>0 y ≤50 MB); una foto negra, vacía o de 1×1 píxel se acepta.
 * Este análisis NO bloquea por sí solo: devuelve advertencias para que la interfaz pida confirmar o repetir la foto, y deja la
 * marca para Operaciones. Un error de decodificación se informa como «ILEGIBLE» (el archivo no es una imagen válida).
 */
export type AdvertenciaFoto = "ILEGIBLE" | "DIMENSIONES_MINIMAS" | "MUY_OSCURA" | "SIN_CONTRASTE";
export interface CalidadFoto { ok: boolean; advertencias: AdvertenciaFoto[]; ancho: number | null; alto: number | null; luminanciaMedia: number | null; contraste: number | null }

export const UMBRALES_FOTO = Object.freeze({ anchoMin: 320, altoMin: 240, luminanciaOscura: 12, contrasteMin: 6 });

export async function analizarCalidadFoto(buffer: Buffer): Promise<CalidadFoto> {
  try {
    const img = sharp(buffer, { failOn: "error" }); const meta = await img.metadata(); const st = await img.stats();
    const canales = st.channels.slice(0, 3); const n = canales.length || 1;
    const media = canales.reduce((a, c) => a + c.mean, 0) / n; const desv = canales.reduce((a, c) => a + c.stdev, 0) / n;
    const ancho = meta.width ?? 0; const alto = meta.height ?? 0; const adv: AdvertenciaFoto[] = [];
    if (ancho < UMBRALES_FOTO.anchoMin || alto < UMBRALES_FOTO.altoMin) adv.push("DIMENSIONES_MINIMAS");
    if (media < UMBRALES_FOTO.luminanciaOscura) adv.push("MUY_OSCURA");
    if (desv < UMBRALES_FOTO.contrasteMin) adv.push("SIN_CONTRASTE");
    return { ok: adv.length === 0, advertencias: adv, ancho, alto, luminanciaMedia: Math.round(media * 10) / 10, contraste: Math.round(desv * 10) / 10 };
  } catch {
    return { ok: false, advertencias: ["ILEGIBLE"], ancho: null, alto: null, luminanciaMedia: null, contraste: null };
  }
}
