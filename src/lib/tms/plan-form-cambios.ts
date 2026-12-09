import { descripcionReporteDistinta } from "./plan-lugares";

/**
 * PROGRAMACION-PERSISTENCIA — lógica PURA del formulario de Programación para que lo que el usuario edita en ESTE
 * viaje persista y nunca sea pisado por la ruta maestra ni por datos viejos (sin React: se prueba directo).
 *
 * Regla de negocio: la ruta maestra es SOLO una plantilla inicial. Se aplica cuando el usuario ELIGE una ruta distinta
 * de la que ya tiene el viaje; después, hora/destino/paradas/contacto pertenecen al viaje.
 *
 * Contrato del PATCH para snapshots: `undefined` = no tocar, `null` = el usuario lo borró, valor = actualizar.
 */

/** "06:30:00" | "06:30" -> "06:30"; vacío -> "". */
export function normalizarHora(hora: string | null | undefined): string {
  return (hora ?? "").trim().slice(0, 5);
}

/**
 * PS-H12A — hora de carga inicial del formulario. Un viaje NUEVO conserva la sugerencia histórica del TMS (08:00, regla general sin cambios). Un viaje EXISTENTE muestra lo que tiene guardado y, si no tiene hora (p. ej.
 * nació de una solicitud de cliente que solo trae la fecha o la ventana de ENTREGA, que NO es la hora operativa de salida/carga), queda VACÍO: antes se mostraba 08:00 y el PATCH la persistía como si alguien la hubiera elegido.
 */
export function horaCargaInicial(plan: { hora_carga?: string | null } | null | undefined): string {
  if (!plan) return "08:00";
  return normalizarHora(plan.hora_carga);
}

export const MSG_HORA_CARGA_FALTANTE = "Este viaje no tiene hora de salida/carga (la solicitud del cliente no la trae). Elige la hora programada: no se asume ninguna.";
/** Un viaje existente SIN hora guardada exige una decisión explícita del operador antes de guardar cambios de programación (no aplica en modo solo-notas ni bloqueado, donde la hora no se edita). */
export function errorHoraCargaFaltante(esEdicion: boolean, horaGuardada: string | null | undefined, horaActual: string): string | null {
  return esEdicion && !normalizarHora(horaGuardada) && !normalizarHora(horaActual) ? MSG_HORA_CARGA_FALTANTE : null;
}

/** horaCarga del PATCH: solo si cambió contra lo persistido. Vaciarla no se envía (el viaje conserva su hora). */
export function cambioHoraCarga(original: string | null | undefined, actual: string): string | undefined {
  const a = normalizarHora(actual);
  if (!a || a === normalizarHora(original)) return undefined;
  return a;
}

/** Snapshot de texto (destino, contacto, código de ruta): undefined si no cambió; null si el usuario lo borró. */
export function cambioTextoSnapshot(original: string | null | undefined, actual: string): string | null | undefined {
  const o = (original ?? "").trim();
  const a = actual.trim();
  if (a === o) return undefined;
  return a ? a : null;
}

export type ParadaPersistida = { id: number; lugar_nombre: string; tipo: string; requiere_evidencia: boolean };
export type ParadaPayload = {
  id?: number;
  lugarNombre: string;
  tipo: string;
  requiereEvidencia: boolean;
  clienteUbicacionId?: number;
};

/** Mismo mapeo de tipo que usa el formulario al cargar las paradas del viaje. */
export const tipoParadaFormulario = (tipo: string) => (["Carga", "Descarga", "Entrega"].includes(tipo) ? tipo : "Descarga");

/**
 * paradas del PATCH: solo si la lista REALMENTE cambió contra lo persistido (orden, id, lugar, tipo, evidencia, o se
 * eligió una ubicación guardada). Sin cambios => undefined: el backend no toca las paradas (ni re-evalúa evidencias).
 * Una lista vaciada por el usuario sí se envía como [] (eliminación real).
 */
export function cambioParadas(originales: ParadaPersistida[], actuales: ParadaPayload[]): ParadaPayload[] | undefined {
  const base = originales.map((p) => ({ id: p.id, lugarNombre: p.lugar_nombre.trim(), tipo: tipoParadaFormulario(p.tipo), requiereEvidencia: Boolean(p.requiere_evidencia) }));
  const iguales =
    base.length === actuales.length &&
    actuales.every((a, i) =>
      a.id === base[i].id &&
      a.lugarNombre.trim() === base[i].lugarNombre &&
      a.tipo === base[i].tipo &&
      a.requiereEvidencia === base[i].requiereEvidencia &&
      a.clienteUbicacionId == null,
    );
  return iguales ? undefined : actuales;
}

/**
 * ¿Aplicar los defaults de la ruta elegida? Solo si es una ruta DISTINTA a la que el viaje ya tiene: volver a elegir
 * la misma ruta (o un Enter accidental sobre ella) nunca debe pisar lo editado para este viaje.
 */
export function debeAplicarRuta(rutaIdActual: number, rutaIdElegida: number): boolean {
  return rutaIdElegida > 0 && rutaIdElegida !== rutaIdActual;
}

/**
 * RutaSelect: Enter elige la primera opción SOLO si el usuario está buscando (escribió algo distinto del valor que ya
 * muestra el campo). Con el campo precargado con la ruta actual, Enter no re-aplica la ruta.
 */
export function enterEligeRuta(o: { texto: string; valor: string; abierto: boolean; hayOpciones: boolean }): boolean {
  return o.abierto && o.hayOpciones && o.texto.trim() !== "" && o.texto.trim() !== o.valor.trim();
}

/**
 * Secuencia de cargas de Programación: cada consulta (sondeo pasivo o recarga explícita tras guardar) toma un turno, y
 * solo la MÁS RECIENTE puede aplicar su resultado. Evita que un sondeo que leyó la BD ANTES de guardar responda DESPUÉS
 * de la recarga y vuelva a mostrar los valores viejos del viaje.
 */
export function crearSecuenciaCargas() {
  let ultima = 0;
  return {
    iniciar: () => ++ultima,
    esVigente: (turno: number) => turno === ultima,
  };
}

export type TipoParadaForm = "Carga" | "Descarga" | "Entrega";

/**
 * PROGRAMACION-PARADAS-FUENTE — «descripción distinta en el reporte» al ABRIR un viaje: solo si lo guardado difiere de la
 * primera Descarga/Entrega de sus paradas (o el viaje histórico no tiene paradas). Si coincide, el campo queda vacío y el
 * servidor la sigue derivando de las paradas — no se muestra dos veces el mismo destino.
 */
export function descripcionReporteInicial(historico: string | null | undefined, paradas: ParadaPersistida[] | undefined): string {
  const lista = (paradas ?? []).map((p) => ({ lugarNombre: p.lugar_nombre, tipo: p.tipo }));
  return descripcionReporteDistinta(historico, lista) ? (historico ?? "").trim() : "";
}
export type ParadaFormulario = { id?: number; lugarNombre: string; tipo: TipoParadaForm; requiereEvidencia: boolean; clienteUbicacionId?: number | null };

/** Paradas del formulario al ABRIR un viaje guardado: exactamente las del viaje (con su id), nunca las de la ruta. */
export function paradasFormularioDesdePlan(paradas: ParadaPersistida[] | undefined): ParadaFormulario[] {
  return paradas?.length
    ? paradas.map((p) => ({
        id: p.id,
        lugarNombre: p.lugar_nombre,
        tipo: tipoParadaFormulario(p.tipo) as TipoParadaForm,
        requiereEvidencia: p.requiere_evidencia,
      }))
    : [
        { lugarNombre: "", tipo: "Carga", requiereEvidencia: true },
        { lugarNombre: "", tipo: "Descarga", requiereEvidencia: true },
      ];
}

/** Lo que la ruta maestra aporta como PLANTILLA (subconjunto de RutaOpt de ruta-select.tsx). */
export type RutaPlantilla = {
  id: number;
  codigo: string;
  horaHabitual: string | null;
  destinoDescripcion: string | null;
  lugarCargaTexto: string | null;
  ubicacionCargaId: number | null;
  paradas: { lugarNombre: string; tipo: string; clienteUbicacionId: number | null }[];
};

/**
 * Copia de la plantilla de la ruta (hora, destino, código, paradas) — se llama SOLO al elegir una ruta distinta.
 * Las paradas generadas son NUEVAS (sin id): la ruta nunca se enlaza "en vivo" con el viaje. `paradas` = null cuando
 * la ruta no trae nada que sugerir (se conservan las del formulario).
 */
export function plantillaDesdeRuta(
  ruta: RutaPlantilla,
  actual: { horaCarga: string; lugarDescargaHistorico: string },
): { rutaId: number; rutaCodigo: string; horaCarga: string; lugarDescargaHistorico: string; paradas: ParadaFormulario[] | null } {
  const paradas: ParadaFormulario[] = [];
  if (ruta.lugarCargaTexto) {
    paradas.push({ lugarNombre: ruta.lugarCargaTexto, tipo: "Carga", requiereEvidencia: true, clienteUbicacionId: ruta.ubicacionCargaId });
  }
  if (ruta.paradas.length) {
    for (const p of ruta.paradas) {
      paradas.push({ lugarNombre: p.lugarNombre, tipo: tipoParadaFormulario(p.tipo) as TipoParadaForm, requiereEvidencia: true, clienteUbicacionId: p.clienteUbicacionId });
    }
  } else if (ruta.destinoDescripcion) {
    // Respaldo solo para el tablero/seguimiento — el reporte tradicional lee lugar_descarga_historico.
    paradas.push({ lugarNombre: ruta.destinoDescripcion, tipo: "Descarga", requiereEvidencia: true, clienteUbicacionId: null });
  }
  // PROGRAMACION-PARADAS-FUENTE — el destino de la ruta alimenta las PARADAS; solo se conserva aparte como «descripción
  // distinta» cuando difiere de la primera descarga (VIAT-4b: texto libre tipo «RUTA-A - punto1-punto2»). Si coincide
  // (caso común) no se duplica en el formulario: el servidor la deriva de las paradas.
  const destino = ruta.destinoDescripcion?.trim() ?? "";
  return {
    rutaId: ruta.id,
    rutaCodigo: ruta.codigo,
    horaCarga: normalizarHora(ruta.horaHabitual) || actual.horaCarga,
    // Sin destino en la ruta no se pisa lo que el formulario ya tenía (igual que la hora).
    lugarDescargaHistorico: destino ? (descripcionReporteDistinta(destino, paradas) ? destino : "") : actual.lugarDescargaHistorico,
    paradas: paradas.length ? paradas : null,
  };
}

/**
 * API-16 H16 — motivo del cambio de recursos.
 * Una ASIGNACIÓN INICIAL (el plan no tenía piloto, unidad, auxiliares ni piloto extra) no es un reemplazo: se registra como
 * «Asignación inicial» y NUNCA como «Piloto indispuesto». Cuando sí hay un cambio real, ya no se preselecciona ningún motivo:
 * el operador debe elegirlo (el servidor lo sigue exigiendo igual; no cambia ninguna regla del TMS).
 */
export const MOTIVO_ASIGNACION_INICIAL = "Asignación inicial";
export const MOTIVO_SIN_SELECCIONAR = "";

export interface RecursosDelPlan {
  piloto?: string | null;
  placa?: string | null;
  auxiliares?: readonly string[] | null;
  auxiliaresDetalle?: readonly unknown[] | null;
  pilotoExtraNombre?: string | null;
}

export function esAsignacionInicial(plan: RecursosDelPlan | null | undefined): boolean {
  if (!plan) return false;   // plan nuevo: el formulario no pide motivo (cambioSensible exige edición)
  const vacio = (v: string | null | undefined) => !v || !v.trim();
  return vacio(plan.piloto) && vacio(plan.placa) && vacio(plan.pilotoExtraNombre)
    && !(plan.auxiliares?.some((a) => !vacio(a))) && !(plan.auxiliaresDetalle?.length);
}

/** Motivo efectivo a enviar: preset elegido + detalle; en asignación inicial sin elección explícita, «Asignación inicial». */
export function motivoCambioEfectivo(preset: string, detalle: string, asignacionInicial: boolean): string {
  const t = detalle.trim();
  if (!preset) return asignacionInicial ? [MOTIVO_ASIGNACION_INICIAL, t].filter(Boolean).join(" — ") : "";
  return preset === "Otro" ? t : [preset, t].filter(Boolean).join(" — ");
}

/**
 * API-16 H21 — el aviso «En ruta: no se puede modificar» solo aplica a un viaje En ruta SIN llegada registrada. Con la llegada
 * registrada (pendiente de cierre) la revisión de cierre SÍ permite corregir tarifa, ruta, recursos y paradas: no se muestran ambos.
 */
export const mostrarAvisoEnRutaBloqueado = (soloNotas: boolean, pendienteCierre: boolean): boolean => soloNotas && !pendienteCierre;

/**
 * API-16 H24/H25 — la confirmación de cierre debe distinguir lo PERSISTIDO de lo editado sin guardar. El servidor cierra con la
 * tarifa GUARDADA (sin tarifa guardada no cierra; Q0.00 guardada sí cuenta). Nunca se presenta como vigente un valor sin guardar.
 */
export interface EstadoTarifaCierre {
  persistida: string | null;       // texto de la tarifa guardada, o null si no hay
  editadaSinGuardar: boolean;      // el formulario difiere de lo guardado
  puedeCerrar: boolean;            // hay tarifa guardada y no hay edición pendiente
  mensaje: string | null;
}
const numeroTarifa = (v: string | number | null | undefined): number | null => {
  if (v == null) return null; const t = String(v).trim(); if (t === "") return null; const n = Number(t); return Number.isFinite(n) ? n : null;
};
export function estadoTarifaCierre(persistida: string | number | null | undefined, enFormulario: string): EstadoTarifaCierre {
  const p = numeroTarifa(persistida); const f = numeroTarifa(enFormulario);
  const editada = p !== f;
  const textoPersistida = p == null ? null : `Q${p}`;
  if (p == null) {
    return { persistida: null, editadaSinGuardar: editada, puedeCerrar: false,
      mensaje: f != null ? `La tarifa Q${f} está escrita pero SIN GUARDAR: guarda el viaje antes de cerrarlo (el cierre exige una tarifa guardada).` : "El viaje no tiene tarifa guardada: asigna y guarda una tarifa antes de cerrarlo." };
  }
  if (editada) {
    return { persistida: textoPersistida, editadaSinGuardar: true, puedeCerrar: false,
      mensaje: f == null ? `Borraste la tarifa en pantalla (sin guardar). La tarifa guardada es ${textoPersistida}: guarda o descarta el cambio antes de cerrar.` : `La tarifa en pantalla (Q${f}) NO está guardada. La tarifa guardada es ${textoPersistida}: guarda el viaje antes de cerrar.` };
  }
  return { persistida: textoPersistida, editadaSinGuardar: false, puedeCerrar: true, mensaje: null };
}

/**
 * H22 (API-16): nombres de auxiliares para el RESUMEN de cierre. El formulario se precarga con auxiliares recién cuando el catálogo RRHH termina de cargar;
 * mientras tanto el resumen mostraba "—" (auxiliar ausente) aunque el plan ya los tuviera guardados. Mientras `cargandoCatalogos` y el formulario aún no trae
 * ninguno, se muestran los guardados en el plan. Con el catálogo ya cargado manda el formulario (si el usuario quitó a todos, se muestra vacío).
 */
export function auxiliaresParaResumenCierre(
  delFormulario: readonly string[],
  guardadosEnPlan: readonly string[] | null | undefined,
  cargandoCatalogos: boolean,
): string[] {
  if (delFormulario.length > 0) return [...delFormulario];
  if (!cargandoCatalogos) return [];
  return (guardadosEnPlan ?? []).map((n) => n.trim()).filter(Boolean);
}
