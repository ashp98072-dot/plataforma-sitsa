/**
 * MIL-ACEL-HOSTINGER-02 — Estado SÍNCRONO del perfil «homologacion-servidor».
 * El único modo de que `homologacionActiva()` sea verdadero es que `verificar.ts` complete TODAS las comprobaciones (artefacto horneado + entorno + identidad
 * de MariaDB + marca persistida en la base + esquema) y llame a `activar`. Sin ese latch todo se comporta exactamente como antes (producción incluida).
 * Sin importaciones: es seguro en cualquier runtime.
 */
const CLAVE = Symbol.for("novalvion.homologacion.verificada");
type Almacen = Record<symbol, { verificadoEn: number } | undefined>;
const almacen = globalThis as unknown as Almacen;

export const HOM = Object.freeze({
  perfil: "homologacion-servidor",
  db: "hom_sintetico",
  usuario: "hom_app",
  versionMariaDb: "11.8.9",
  /** Base de CONTROL: contiene solo la marca; `hom_app` tiene únicamente SELECT sobre ella (HOSTINGER-03). */
  dbControl: "hom_control",
  usuarioVerif: "hom_verif",
  tablaMarca: "hom_control.hom_perfil_origen",
  hostsApp: Object.freeze(["127.0.0.1", "localhost", "::1"]),
});

/** ¿El proceso ya superó la verificación completa del perfil? */
export function homologacionActiva(): boolean { return almacen[CLAVE] !== undefined; }
/** Solo para `verificar.ts`. */
export function activarHomologacion(): void { almacen[CLAVE] = { verificadoEn: Date.now() }; }
export function desactivarHomologacion(): void { delete almacen[CLAVE]; }
/**
 * «Producción real»: NODE_ENV=production y NO verificado como homologación. Las guardas de laboratorio que prohibían producción usan esto: en una instalación
 * productiva (artefacto sin marca) es idéntico a `NODE_ENV === "production"`.
 */
export function produccionReal(): boolean { return process.env.NODE_ENV === "production" && !homologacionActiva(); }
