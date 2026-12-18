/** Contratos y helpers puros de Programación > Importar Excel (extraídos de la página: una página de Next solo puede exportar `default`). Sin cambio de comportamiento. */
import { formatearHora12 } from "@/lib/tms/hora-formato";

export type DatosResueltosFila = {
  rutaId: number;
  rutaCodigo: string;
  clienteId: number;
  clienteNombre: string;
  pilotoEmpleadoId: number;
  pilotoNombre: string;
  pilotoPersonalId: number | null;
  auxiliares: { empleadoId: number; nombre: string; personalId: number | null }[];
  unidadPlaca: string;
  vehiculoSolicitadoPerfilId?: number;
  vehiculoSolicitadoNombre?: string;
  /** TC INTERNO resuelto por el backend (solo si la fila trae TC). */
  tcVehiculoId?: number;
  tcPlaca?: string;
  unidadId: number | null;
  tarifaVigente: number;
  regresoEstimado: string | null;
  lugarCargaTexto: string | null;
  destinoDescripcion: string | null;
  contactoNombre: string | null;
  contactoCargo: string | null;
  contactoTelefono: string | null;
};

export type EstadoFila = "ok" | "error";

export type FilaValidar = {
  filaExcel: number;
  estado: EstadoFila;
  errores: string[];
  advertencias: string[];
  fechaSalidaExcel: string | null;
  horaSalidaExcel: string | null;
  codigoRutaExcel: string;
  clienteExcel: string;
  pilotoCodigoExcel: string;
  placaExcel: string;
  auxiliar1CodigoExcel: string;
  auxiliar2CodigoExcel: string;
  tipoTrasladoExcel: string;
  tarifaExcel: number | null;
  fechaRegresoExcel: string | null;
  horaRegresoExcel: string | null;
  observacionesExcel: string;
  tcExcel?: string;
  vehiculoSolicitadoExcel?: string;
  resuelto: DatosResueltosFila | null;
};

export type ResumenPreview = { totalFilas: number; filasOk: number; filasConError: number };

export type RespuestaValidar = { accion: "validar"; filas: FilaValidar[]; resumen: ResumenPreview };

export type ResultadoImportar =
  | { resultado: "exitoso"; filasTotales: number; filasImportadas: number; planIds: number[] }
  | { resultado: "error"; mensaje: string; erroresPorFila?: { filaExcel: number; errores: string[] }[] };

export type RespuestaImportar = { accion: "importar"; resultado: ResultadoImportar };

/** Verifica en runtime la forma de la respuesta de accion=validar antes de guardarla en el estado — un contrato roto no debe tumbar la página con un `.map` sobre `undefined`. */
export function respuestaValidarValida(data: Record<string, unknown>): data is RespuestaValidar {
  return (
    data.accion === "validar" &&
    Array.isArray(data.filas) &&
    typeof data.resumen === "object" &&
    data.resumen !== null
  );
}

export function respuestaImportarValida(data: Record<string, unknown>): data is RespuestaImportar {
  return data.accion === "importar" && typeof data.resultado === "object" && data.resultado !== null;
}

/** "YYYY-MM-DDTHH:mm" (mismo contrato que usa el resto de Programación) -> "YYYY-MM-DD hh:mm AM/PM". Nunca usa fmtTs/zona horaria: este valor ya es hora de pared, no un timestamp con zona. */
export function formatearFechaHoraSimple(value: string | null): string {
  if (!value) return "—";
  const [fecha, hora] = value.split("T");
  if (!fecha) return "—";
  const horaFmt = formatearHora12(hora ?? null);
  return horaFmt === "—" ? fecha : `${fecha} ${horaFmt}`;
}

export function formatearSalidaExcel(fecha: string | null, hora: string | null): string {
  if (!fecha) return "—";
  const horaFmt = formatearHora12(hora);
  return horaFmt === "—" ? fecha : `${fecha} ${horaFmt}`;
}

/**
 * Regla "mientras existan errores, NO permitir confirmar" (advertencias
 * SÍ permiten continuar) — extraída a función pura para poder probarla
 * directamente, sin renderizar el componente (este proyecto no tiene
 * harness de componentes React, ver vitest.config.mts: environment
 * "node", solo incluye `*.test.ts`).
 */
export function puedeConfirmarImportacion(preview: { resumen: ResumenPreview } | null): boolean {
  if (!preview) return false;
  return preview.resumen.filasConError === 0 && preview.resumen.filasOk > 0;
}
