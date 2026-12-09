"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import type {
  DisponibilidadPersonal,
  EstadoDisponibilidad,
} from "@/lib/operaciones/disponibilidad-personal";
import { formatearFechaHora12, formatearHora12 } from "@/lib/tms/hora-formato";
import { resumenRegreso } from "@/lib/tms/regreso-viaje";
import { useEmpresaSession } from "@/lib/empresa-session";
import { tienePermiso } from "@/lib/permisos-shared";
import { exportarProgramacionComoImagen } from "./programacion-exportar-imagen";
import { celdaPilotoImagen, mesDia, type FilaProgramacionImagen } from "@/lib/tms/programacion-imagen";
import { auxiliaresDeVista, pilotosDeVista, tieneAuxiliaresVista, tienePilotoVista } from "@/lib/tms/programacion-personal-vista";
import { textoCuadrilla } from "@/lib/tms/cuadrilla-presentacion";
import type { FilaEdicionRapidaEntrada } from "./edicion-rapida";
import { confirmarPerdida, MSG_CAMBIOS_PENDIENTES, puedeUsarEdicionRapida, type TarifaRutaEdicion } from "./edicion-rapida-helpers";
import { ETIQUETA_VEHICULO_SOLICITADO, textoVehiculoSolicitado } from "@/lib/tms/vehiculo-solicitado";
import { crearSecuenciaCargas } from "@/lib/tms/plan-form-cambios";
import { errorRangoProgramacion, urlRangoProgramacion, type IntervaloProgramacion } from "@/lib/tms/programacion-rango";

const PlanForm = dynamic(() => import("./plan-form"), {
  loading: () => <p>Cargando formulario…</p>,
});
const EdicionRapida = dynamic(() => import("./edicion-rapida").then((m) => m.EdicionRapida), {
  loading: () => <p>Cargando edición rápida…</p>,
});

/**
 * OPERACIONES-UX-PLANES-SIMPLIFICADO-1 — tras CERRAR un viaje, Programación
 * ya NO se queda mostrando el plan cerrado: redirige a Planes / Viajes
 * (historial oficial), enfocando el plan recién cerrado y con el aviso
 * "Plan cerrado correctamente." (?cerrado=1). Helper puro para probar el
 * destino sin renderizar (mismo criterio que rangoQueContiene).
 */
export function destinoTrasCerrarPlan(slug: string, planId: number): string {
  return `/e/${slug}/planes?plan=${planId}&cerrado=1`;
}

/**
 * OPERACIONES-UX-PLANES-SIMPLIFICADO-1 — Programación es trabajo activo y
 * próximo, no historial: los planes Cerrados dejan de ser parte del
 * tablero (se consultan en Planes / Viajes). No se elimina ningún dato ni
 * el estado "Cerrado" del backend — solo deja de pintarse aquí.
 */
export function perteneceAlTableroProgramacion(estado: string): boolean {
  return estado !== "Cerrado";
}

/**
 * API-16 H23 — «En ruta» = el viaje sigue en camino. Un plan que conserva el estado «En ruta» pero YA tiene llegada registrada
 * (`pendiente_cierre`) está esperando el cierre de Operaciones: se cuenta y filtra SOLO como «Pendiente de cierre», nunca en ambos.
 */
export function esEnRutaSinLlegada(p: { estado: string; pendiente_cierre?: number | boolean | null }): boolean {
  return p.estado === "En ruta" && !p.pendiente_cierre;
}

/**
 * Operaciones → Programación — pantalla operativa principal para crear y
 * gestionar viajes (antes Fase P3, solo lectura).
 *
 * Consume tal cual GET /api/empresas/[slug]/tms/planes (el mismo endpoint
 * que ya usa la pantalla TMS existente). El tablero/resumen/filtros siguen
 * siendo de solo lectura y se calculan en el cliente a partir de lo que el
 * GET ya entrega; la creación/edición real vive en ./plan-form.tsx (mismos
 * endpoints POST/PATCH que ya usaba TMS, sin modelo ni tabla nuevos).
 *
 * Fase P4.2: además consume GET /api/empresas/[slug]/operaciones/
 * disponibilidad-personal?fecha=YYYY-MM-DD (envuelve listarDisponibilidadPersonal,
 * que sí vive en servidor — nunca se importa esa lib aquí).
 *
 * Fase P4.3: el cruce plan↔persona es por personalId (pilotoId /
 * auxiliaresDetalle[].personalId), IDs reales que el GET de planes ya
 * expone de forma aditiva. Ya NO se cruza por nombre — si un plan legado no
 * trae un id válido, se muestra el nombre sin badge de disponibilidad
 * ("Sin información de disponibilidad"), nunca se asocia por coincidencia
 * de texto con otra persona.
 */

/** Solo `import type` — tipos, no código; no arrastra mysql2 al bundle del cliente. */
type AdvertenciaPersonal = DisponibilidadPersonal["advertencias"][number];

type ParadaPlan = {
  id: number;
  orden: number;
  lugar_nombre: string;
  tipo: string;
  requiere_evidencia: boolean;
  evidencias: number;
};

/** Auxiliar de un plan con su id real de tms_personal (Fase P4.3). */
type AuxiliarPlan = {
  personalId: number;
  empleadoId: number | null;
  nombre: string;
  telefono: string | null;
};

export type Plan = {
  cuadrilla?: import("@/lib/tms/cuadrilla-contrato").IntegranteCuadrilla[];
  id: number;
  codigo: string;
  fecha_plan: string;
  hora_carga: string | null;
  estado: string;
  /** OPS-1: cierre administrativo. Null hasta que se cierra. */
  cerrado_por: string | null;
  cerrado_en: string | null;
  /**
   * OPS-1 (corregido): calculado en el backend (GET /tms/planes) — no es
   * un valor de estado. true cuando el plan no está Cerrado/Cancelado Y
   * ya existe un registro de llegada real en flota_viajes. MySQL lo
   * devuelve como 0/1, no como boolean nativo.
   */
  pendiente_cierre: number;
  /**
   * OPS-4.2e: indicador derivado (GET /tms/planes) — true cuando el plan
   * está "En ruta"/"Cargado", su regreso_estimado ya venció y TODAVÍA no
   * hay llegada técnica en flota_viajes. Mutuamente excluyente con
   * pendiente_cierre por diseño del backend (si ya hay llegada, es
   * pendiente_cierre, nunca atrasado) — no se revalida aquí. MySQL lo
   * devuelve como 0/1, no como boolean nativo. Opcional: si el GET no lo
   * trae (compatibilidad), se trata como ausente/false, sin romper la UI.
   */
  atrasado?: number;
  tipo_traslado: string | null;
  /** Dato OPCIONAL de planificación: puede ser null. */
  regreso_estimado: string | null;
  /** Regreso REAL: flota_viajes.hora_llegada (llegada física). Null si aún no hubo llegada o el cierre fue manual sin llegada. */
  regreso_real?: string | null;
  /** El cierre fue manual (sin llegada física). Solo aplica a planes Cerrado. */
  cierre_manual?: boolean;
  tarifa_comercial: number | null;
  /**
   * RUTAS-TARIFARIO-MULTIPLE-UNIDAD-RECURRENTE-1 — snapshot de la tarifa
   * del catálogo usada en este viaje. `tarifa_id` es informativo; los
   * `tarifa_*_historico` son la fotografía del nombre/monto/moneda al
   * armar el viaje (no cambian si la tarifa maestra cambia después).
   */
  tarifa_id: number | null;
  tarifa_nombre_historico: string | null;
  tarifa_monto_historico: number | null;
  tarifa_moneda_historico: string | null;
  /**
   * PROGRAMACION-REPORTES-FILTROS-1: `costo_operativo_referencia`,
   * `referencia_cliente` y `notas` ya no se muestran ni se capturan desde
   * esta pantalla (Programación) — "ya no se utilizan en el proceso". Se
   * conservan en el tipo únicamente porque el GET /tms/planes sigue
   * devolviéndolos (dato histórico, sin DROP de columna ni migración) —
   * ningún componente de esta carpeta los lee ya.
   */
  costo_operativo_referencia: number | null;
  referencia_cliente: string | null;
  /**
   * PROGRAMACION-VIAJES-TERCERIZADOS-1 — 'Propio' (default, comportamiento
   * de siempre) | 'Tercerizado' (recursos externos, snapshot de texto en
   * los 5 campos siguientes — piloto_id/auxiliar_id/placa quedan vacíos a
   * propósito, no hay FK hacia un recurso externo). Opcional en el tipo
   * por compatibilidad con cualquier consumidor que no lo espere — el GET
   * ya lo devuelve siempre.
   */
  tipo_viaje?: string;
  /**
   * PROGRAMACION-TC-CAJA-REMOLQUE-1 — TC/caja/remolque del viaje. `tc` es el
   * valor a mostrar (Tercerizado: snapshot externo; Propio: placa del TC
   * interno). tc_vehiculo_id/tc_externo_placa se mantienen separados: un id
   * interno y un texto externo nunca comparten campo.
   */
  tc?: string | null;
  tc_vehiculo_id?: number | null;
  tc_placa_historica?: string | null;
  tc_externo_placa?: string | null;
  /**
   * PROGRAMACION-VEHICULO-SOLICITADO — vehículo/capacidad solicitado por el cliente (perfil de costeo de Cotizaciones
   * + fotografía de su nombre). Independiente de la unidad real y de la tarifa. Ausente/null en viajes históricos.
   */
  vehiculo_solicitado_perfil_id?: number | null;
  vehiculo_solicitado_nombre?: string | null;
  piloto_externo_nombre?: string | null;
  /** Un nombre por línea — mismo criterio que notas/condiciones_adicionales (texto con saltos de línea, no un arreglo). */
  auxiliares_externos?: string | null;
  unidad_externa_placa?: string | null;
  unidad_externa_descripcion?: string | null;
  transportista_externo?: string | null;
  costo_tercerizado?: number | null;
  /** VIAT-4/VIAT-4b: fotografía histórica de la ruta usada al armar el viaje. */
  ruta_id: number | null;
  ruta_codigo_historico: string | null;
  lugar_descarga_historico: string | null;
  contacto_nombre_historico: string | null;
  contacto_cargo_historico: string | null;
  contacto_telefono_historico: string | null;
  notas: string | null;
  cliente: string | null;
  /**
   * BUGFIX-PROGRAMACION-CLIENTE-1 — id REAL persistido (p.cliente_id), expuesto de forma ADITIVA por el GET además
   * de `cliente` (nombre, ya existente). Antes PlanForm resolvía el id buscando `cliente` por NOMBRE contra el
   * catálogo de clientes (fragil: nombres repetidos/con espacios distintos podían resolver mal o no resolver) — con
   * este campo, la edición precarga clienteId directo del dato persistido, sin adivinar. Null si el plan no tiene
   * cliente asignado.
   */
  clienteId: number | null;
  placa: string | null;
  piloto: string | null;
  auxiliar: string | null;
  auxiliares: string[];
  /** Aditivo (Fase P4.3): id real del piloto, cuando el plan lo tiene. */
  pilotoId: number | null;
  pilotoEmpleadoId: number | null;
  pilotoTelefono: string | null;
  /** PILOTO EXTRA (aditivo): co-piloto real de RRHH (máximo 1). El principal sigue siendo `piloto`/`pilotoId`. null/ausente = no tiene. */
  pilotoExtraId?: number | null;
  pilotoExtraEmpleadoId?: number | null;
  pilotoExtraNombre?: string | null;
  pilotoExtraTelefono?: string | null;
  /** Aditivo (Fase P4.3): auxiliares con su personal_id real. */
  auxiliaresDetalle: AuxiliarPlan[];
  /** Aditivo (Edición rápida PR-3): flota_vehiculos.id de la unidad (snapshot `esperado`). */
  flotaVehiculoId?: number | null;
  /** Aditivo (Edición rápida PR-3): auxiliares SOLO de tms_plan_auxiliares, en orden (snapshot `esperado`). */
  auxiliarPersonalIds?: number[];
  /** Aditivo (Edición rápida PR-355): viáticos del viaje por tms_personal.id (snapshot `esperado`). */
  viaticos?: { personalId: number; rol: string; montoSugerido: number; montoAsignado: number; estado: string }[];
  paradas: ParadaPlan[];
  paradasPendientes: number;
  evidencias: number;
};

/** Estado real por placa (Ajuste 2) — mismos valores que EstadoDisponibilidad
 * de src/lib/operaciones/disponibilidad.ts, expuestos ahora por el GET. */
type EstadoVehiculo = {
  /** flota_vehiculos.id (lo usa Edición rápida como valor de Unidad/TC). */
  id?: number;
  tipoUnidad?: string;
  placa: string;
  estadoDisponibilidad: "disponible" | "en_taller" | "en_ruta" | "inactivo";
  motivoNoDisponible: string | null;
};

// PROGRAMACION-FILTRO-FECHA-ESPECIFICA-1 — "fecha" es un cuarto modo,
// junto a los 3 de siempre: un solo día elegido libremente (pasado o
// futuro, sin restricción), guardado aparte en `fechaSeleccionada` (no
// se puede derivar de `hoy` como los otros 3). `rangoQueContiene` (más
// abajo) NUNCA devuelve "fecha" — sigue siendo estrictamente Hoy/Mañana/
// Semana, ver su propio comentario.
export type Rango = "hoy" | "manana" | "semana" | "fecha" | "rango";

const ESTADO_LABEL: Record<string, string> = {
  Programado: "Programado",
  // OPS-5.2d: "Cargado" = el vehículo ya fue cargado/preparado, pero
  // TODAVÍA no ha salido (definición aprobada del negocio) — sin label
  // propio antes, caía al fallback genérico (p.estado crudo). Marcarlo
  // sigue siendo opcional: un plan puede pasar directo de Programado a
  // En ruta sin pasar por aquí.
  Cargado: "Cargado",
  "En ruta": "En ruta",
  // Compatibilidad: planes históricos que ya quedaron en "Descargado" con
  // el flujo anterior. Ya no se genera para viajes nuevos.
  Descargado: "Pendiente de cierre",
  Cerrado: "Cerrado",
  Cancelado: "Cancelado",
};

// Mismas etiquetas/colores que ya usa Disponibilidad flota
// (src/components/operaciones/disponibilidad-client.tsx), para consistencia
// visual entre las dos pantallas de Operaciones.
const ESTADO_VEHICULO_LABEL: Record<EstadoVehiculo["estadoDisponibilidad"], string> = {
  disponible: "Disponible",
  en_taller: "En taller",
  en_ruta: "En ruta",
  inactivo: "Inactiva",
};

const ESTADO_VEHICULO_BADGE: Record<EstadoVehiculo["estadoDisponibilidad"], string> = {
  disponible: "bg-emerald-900/50 text-emerald-200",
  en_taller: "bg-amber-900/50 text-amber-200",
  en_ruta: "bg-sky-900/50 text-sky-200",
  inactivo: "bg-rose-900/40 text-rose-200",
};

const ESTADO_BADGE: Record<string, string> = {
  Programado: "bg-sky-900/50 text-sky-200",
  // OPS-5.2d: color propio, distinto de Programado (sky) y En ruta
  // (amber) — "Cargado" es un paso intermedio visualmente distinguible.
  Cargado: "bg-violet-900/50 text-violet-200",
  "En ruta": "bg-amber-900/50 text-amber-200",
  // Compatibilidad histórica (ver ESTADO_LABEL).
  Descargado: "bg-amber-900/50 text-amber-200",
  Cerrado: "bg-emerald-900/50 text-emerald-200",
  Cancelado: "bg-rose-900/40 text-rose-200",
};

/**
 * OPS-1 (corregido): "pendiente de cierre" ya no es siempre igual a
 * `estado` — para viajes nuevos, el plan sigue "En ruta" aunque el
 * piloto ya haya registrado llegada (ver Plan.pendiente_cierre, viene
 * calculado del backend). Esta función es la única fuente de verdad
 * para mostrar la etiqueta/color de estado en el tablero.
 */
function estadoVisible(p: Plan): { label: string; badge: string } {
  if (p.estado === "Cerrado" || p.estado === "Cancelado") {
    return { label: ESTADO_LABEL[p.estado], badge: ESTADO_BADGE[p.estado] };
  }
  if (p.pendiente_cierre) {
    return { label: "Pendiente de cierre", badge: "bg-amber-900/50 text-amber-200" };
  }
  return {
    label: ESTADO_LABEL[p.estado] ?? p.estado,
    badge: ESTADO_BADGE[p.estado] ?? "bg-[var(--input)] text-[var(--muted)]",
  };
}

/**
 * OPS-AJUSTES (sección 16) — la tarjeta completa ya es clicable (abre
 * plan-form.tsx debajo), pero no había ninguna pista visual de qué hace
 * ese clic; el usuario tenía que "adivinar". Esta etiqueta es puramente
 * informativa (mismo onClick del contenedor padre, sin lógica propia) —
 * no cambia ningún permiso ni flujo, solo aclara la acción esperada
 * según el estado real/derivado del plan.
 */
function accionVisible(p: Plan): string {
  if (p.estado === "Cerrado") return "Ver expediente";
  if (p.pendiente_cierre) return "Revisar y cerrar";
  return "Editar / Ajustes";
}

function normPlaca(p: string): string {
  return p.toUpperCase().replace(/[\s-]/g, "");
}

const ESTADO_PERSONA_ICONO: Record<EstadoDisponibilidad, string> = {
  disponible: "🟢",
  no_disponible: "🔴",
  verificacion_parcial: "🟡",
};

const ESTADO_PERSONA_LABEL: Record<EstadoDisponibilidad, string> = {
  disponible: "Disponible",
  no_disponible: "No disponible",
  verificacion_parcial: "Verificación parcial",
};

/**
 * Badge compacto de disponibilidad para un piloto/auxiliar de un plan.
 * Cruce EXCLUSIVAMENTE por personalId (Fase P4.3) — nunca por nombre. Si el
 * plan no trae un id válido (dato legado) o no hay disponibilidad cargada
 * todavía para esa fecha, se muestra el nombre con un aviso neutral, nunca
 * se adivina el estado de otra persona por coincidencia de texto.
 */
function PersonaEstado({
  nombre,
  disp,
  tieneId,
  planIdActual,
}: {
  nombre: string;
  disp: DisponibilidadPersonal | undefined;
  /** false = el plan no trae personalId para esta persona (dato legado). */
  tieneId: boolean;
  planIdActual: number;
}) {
  if (!disp) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-[12px]">
        <span>{nombre}</span>
        {!tieneId ? (
          <span
            className="rounded bg-[var(--input)] px-1 py-0.5 text-[10px] text-[var(--muted)]"
            title="Este plan no tiene un id de personal vinculado (dato legado) — no se puede verificar disponibilidad sin adivinar por nombre."
          >
            Sin información de disponibilidad
          </span>
        ) : null}
      </span>
    );
  }

  const enRutaAhora =
    disp.estadoDisponibilidad === "no_disponible" && disp.viajeActual != null;
  const porIncidencia =
    disp.estadoDisponibilidad === "no_disponible" &&
    !enRutaAhora &&
    disp.incidenciasBloqueantes.length > 0;
  const sinVinculo = disp.advertencias.some((a) => a.tipo === "sin_vinculo_empleado");

  let detalle = "";
  let etiqueta = ESTADO_PERSONA_LABEL[disp.estadoDisponibilidad];
  if (enRutaAhora && disp.viajeActual) {
    etiqueta = "En ruta actualmente";
    detalle = [
      disp.viajeActual.placa ? `Unidad ${disp.viajeActual.placa}` : null,
      `Salida real ${disp.viajeActual.horaSalidaReal}`,
      disp.viajeActual.planCodigo ? `Plan ${disp.viajeActual.planCodigo}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  } else if (porIncidencia) {
    const i = disp.incidenciasBloqueantes[0];
    detalle = `${i.tipo}: ${i.fechaInicio} — ${i.fechaFin}`;
  } else if (sinVinculo) {
    detalle = "Personal sin vínculo con colaborador";
  }

  const otrosPlanes = disp.otrosPlanesDelDia.filter((pl) => pl.planId !== planIdActual);
  const incidenciaInfo = disp.advertencias.find(
    (a): a is Extract<AdvertenciaPersonal, { tipo: "incidencia_informativa" }> =>
      a.tipo === "incidencia_informativa",
  );

  return (
    <span className="flex flex-wrap items-center gap-1 text-[12px]">
      <span>{nombre}</span>
      <span title={detalle || undefined}>
        {ESTADO_PERSONA_ICONO[disp.estadoDisponibilidad]} {etiqueta}
      </span>
      {otrosPlanes.length ? (
        <span
          className="rounded bg-amber-900/40 px-1 py-0.5 text-[10px] text-amber-200"
          title={otrosPlanes
            .map(
              (pl) =>
                `${pl.planCodigo} · ${formatearHora12(pl.horaCarga)}${pl.placa ? ` · ${pl.placa}` : ""}${
                  pl.origen || pl.destino ? ` · ${pl.origen ?? "—"} → ${pl.destino ?? "—"}` : ""
                }`,
            )
            .join(" | ")}
        >
          ⚠ Otro viaje hoy{otrosPlanes.length > 1 ? ` (${otrosPlanes.length})` : ""}
        </span>
      ) : null}
      {incidenciaInfo ? (
        <span
          className="rounded bg-sky-900/30 px-1 py-0.5 text-[10px] text-sky-200"
          title={`${incidenciaInfo.incidencia.fechaInicio} — ${incidenciaInfo.incidencia.fechaFin}`}
        >
          ℹ {incidenciaInfo.incidencia.tipo}
        </span>
      ) : null}
    </span>
  );
}

/** Suma/resta días a una fecha YYYY-MM-DD sin problemas de huso horario. */
function sumarDias(iso: string, dias: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const fecha = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  fecha.setUTCDate(fecha.getUTCDate() + dias);
  return `${fecha.getUTCFullYear()}-${String(fecha.getUTCMonth() + 1).padStart(2, "0")}-${String(
    fecha.getUTCDate(),
  ).padStart(2, "0")}`;
}

/**
 * PROGRAMACION-FILTRO-FECHA-ESPECIFICA-1 — "fecha" no se deriva de `hoy`:
 * usa tal cual `fechaSeleccionada` (desde ==
 * hasta, un solo día — mismo criterio que ya usaban "hoy"/"mañana", sin
 * inventar un caso nuevo de "un solo día"), sin restricción de pasado ni
 * futuro (histórico completo, igual que ya acepta el backend vía
 * fechaDesde/fechaHasta — ver reporte/route.ts y tms/planes/route.ts, que
 * solo validan el formato YYYY-MM-DD, nunca un mínimo/máximo). Si
 * `fechaSeleccionada` viene vacía (input date limpiado por el usuario, o
 * un llamador que no la pasa) cae a `hoy`, nunca a un rango vacío que
 * rompería la consulta al backend. Exportada para probarse directo (mismo
 * criterio que rangoQueContiene, más abajo).
 */
export function rangoFechas(
  hoy: string,
  rango: Rango,
  fechaSeleccionada?: string,
  intervalo?: IntervaloProgramacion,
): { desde: string; hasta: string } {
  if (rango === "rango") return intervalo ?? { desde: "", hasta: "" };
  if (rango === "hoy") return { desde: hoy, hasta: hoy };
  if (rango === "manana") {
    const manana = sumarDias(hoy, 1);
    return { desde: manana, hasta: manana };
  }
  if (rango === "fecha") {
    const f = fechaSeleccionada || hoy;
    return { desde: f, hasta: f };
  }
  return { desde: hoy, hasta: sumarDias(hoy, 6) };
}

/**
 * TMS-PROGRAMACION-NAVEGACION-DIRECTA-PLAN — dado "hoy" y la fecha_plan de
 * un plan traído puntualmente por id (?plan=ID desde TMS), decide a qué
 * período (Hoy/Mañana/Semana) debe cambiarse el filtro para que ese plan
 * quede dentro del rango visible del tablero. `null` = ningún período lo
 * contiene — rangoFechas() de arriba SIEMPRE cubre "hoy en adelante"
 * (Hoy/Mañana/Semana nunca incluyen una fecha pasada), así que un plan de
 * ayer (o antes) no tiene período al que cambiar: el llamador debe avisar
 * en vez de fingir un ajuste de filtro que no existe. Función pura, sin
 * estado de React — extraída así para poder probarse sin infraestructura
 * de testing de componentes (no hay @testing-library/react en este
 * proyecto).
 *
 * PROGRAMACION-FILTRO-FECHA-ESPECIFICA-1 — sigue devolviendo SOLO "hoy" |
 * "manana" | "semana" | null, NUNCA "fecha": el nuevo modo es una
 * selección manual del usuario, no algo a lo que esta navegación
 * automática deba saltar por su cuenta (evita el efecto sorpresa de
 * "hacer clic en un enlace y terminar en modo Fecha con un valor
 * inventado"). Comportamiento sin cambios respecto a antes de este ticket.
 */
export function rangoQueContiene(
  hoy: string,
  fechaPlan: string,
): "hoy" | "manana" | "semana" | null {
  if (fechaPlan === hoy) return "hoy";
  if (fechaPlan === sumarDias(hoy, 1)) return "manana";
  if (fechaPlan > hoy && fechaPlan <= sumarDias(hoy, 6)) return "semana";
  return null;
}

/** Origen (primera parada tipo Carga) y destino (última Descarga/Entrega). */
function origenDestino(paradas: ParadaPlan[]): {
  origen: string | null;
  destino: string | null;
  intermedias: number;
} {
  if (!paradas.length) return { origen: null, destino: null, intermedias: 0 };
  const ordenadas = [...paradas].sort((a, b) => a.orden - b.orden);
  const origen = ordenadas.find((p) => p.tipo === "Carga")?.lugar_nombre ?? null;
  const destino =
    [...ordenadas].reverse().find((p) => p.tipo === "Descarga" || p.tipo === "Entrega")
      ?.lugar_nombre ?? null;
  const usadas = (origen ? 1 : 0) + (destino ? 1 : 0);
  return { origen, destino, intermedias: Math.max(0, ordenadas.length - usadas) };
}

type FiltroRapido =
  | "todos"
  | "sin_piloto"
  | "sin_unidad"
  | "sin_auxiliares"
  | "Programado"
  | "En ruta"
  // OPS-1 (corregido): valor virtual, no un estado real — filtra por
  // Plan.pendiente_cierre, no por p.estado === "Descargado".
  | "PendienteCierre";
// OPERACIONES-UX-PLANES-SIMPLIFICADO-1: se retiró "Cerrado" de los filtros
// rápidos de Programación — el historial de cerrados vive en Planes / Viajes.

type DatosProgramacion = {
  planes: Plan[];
  /**
   * OPS-2.1 — lista COMPLETA de pendientes de cierre, pedida aparte con
   * `pendienteCierre=1` (sin límite, sin depender del rango de fechas
   * visible). Antes se calculaba recortando el mismo array de `planes`
   * ya limitado a 200 filas y al rango Hoy/Mañana/Semana — un viaje
   * antiguo pendiente de cierre podía quedar fuera de ambos recortes y
   * desaparecer del tablero sin aviso.
   */
  pendientesCierre: Plan[];
  estadoVehiculos: EstadoVehiculo[];
  /** Aditivo (Edición rápida PR-355): tarifas ACTIVAS por ruta, para el selector de tarifa. */
  tarifasPorRuta: Record<string, TarifaRutaEdicion[]>;
};

/**
 * Fetch puro, sin tocar estado de React — lo reutilizan tanto el efecto de
 * montaje como el botón "Actualizar", cada uno aplicando el resultado a su
 * propio estado por separado (ver nota en el useEffect de abajo).
 *
 * OPS-2.1: dos peticiones en paralelo, no una — la lista principal ahora
 * pide al servidor solo el rango de fechas visible (fechaDesde/fechaHasta,
 * mismos nombres que ya usa /tms/programacion/reporte) en vez de traer
 * hasta 200 viajes y filtrar el rango en el navegador; la de pendientes de
 * cierre se pide aparte, siempre completa, para que la tarjeta resumen y
 * el filtro "Pendiente de cierre" nunca dependan del rango visible.
 */
async function obtenerProgramacion(
  slug: string,
  desde: string,
  hasta: string,
  rangoExplicito = false,
): Promise<{ ok: true; datos: DatosProgramacion } | { ok: false; error: string }> {
  const [resPlanes, resPendientes] = await Promise.all([
    fetch(`/api/empresas/${slug}/tms/planes?fechaDesde=${desde}&fechaHasta=${hasta}${rangoExplicito ? "&rango=1" : ""}`),
    fetch(`/api/empresas/${slug}/tms/planes?pendienteCierre=1${rangoExplicito ? `&fechaDesde=${desde}&fechaHasta=${hasta}&rango=1` : ""}`),
  ]);
  const dataPlanes = await resPlanes.json();
  if (!resPlanes.ok) {
    return { ok: false, error: dataPlanes.error ?? "No se pudo cargar la programación." };
  }
  // La lista de pendientes es un complemento del tablero (resumen + filtro
  // rápido) — si esta segunda petición falla, no debe tumbar la pantalla
  // completa; se degrada a vacío y "Actualizar" la vuelve a intentar.
  const dataPendientes = await resPendientes.json().catch(() => ({}));
  // Rango no puede certificar un conjunto completo si falla la mitad de pendientes.
  // Los modos anteriores conservan su degradación histórica a lista vacía.
  if (rangoExplicito && (!resPendientes.ok || !Array.isArray(dataPendientes.planes))) {
    return { ok: false, error: dataPendientes.error ?? "No se pudieron cargar los pendientes del rango. Intenta actualizar." };
  }
  const pendientesCierre = resPendientes.ok
    ? ((dataPendientes.planes ?? []) as Plan[])
    : [];
  return {
    ok: true,
    datos: {
      planes: (dataPlanes.planes ?? []) as Plan[],
      pendientesCierre,
      estadoVehiculos: (dataPlanes.estadoVehiculos ?? []) as EstadoVehiculo[],
      tarifasPorRuta: (dataPlanes.tarifasPorRuta ?? {}) as Record<string, TarifaRutaEdicion[]>,
    },
  };
}

type Props = { slug: string; hoy: string; planInicialId?: number | null; rangoInicial?: IntervaloProgramacion };

// OPS-2.2: sondeo pasivo cada 30s (antes 5s) — ver el efecto de carga más
// abajo para el resto de las reglas de polling inteligente (pestaña
// oculta, refresh inmediato al volver, sin requests superpuestos).
const POLLING_MS = 30_000;

export function ProgramacionClient({ slug, hoy, planInicialId = null, rangoInicial }: Props) {
  const router = useRouter();
  const { empresaNombre } = useEmpresaSession();
  const { permisos } = useEmpresaSession();
  const [planes, setPlanes] = useState<Plan[]>([]);
  // Procedencia del último conjunto completo: evita exportar una respuesta anterior de 200 filas.
  const [rangoCompleto, setRangoCompleto] = useState<string | null>(null);
  // OPS-2.1: lista completa e independiente del rango de fechas — ver
  // DatosProgramacion.pendientesCierre.
  const [pendientesCierre, setPendientesCierre] = useState<Plan[]>([]);
  const [estadoVehiculos, setEstadoVehiculos] = useState<EstadoVehiculo[]>([]);
  const [tarifasPorRuta, setTarifasPorRuta] = useState<Record<string, TarifaRutaEdicion[]>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  // Fase P4.2: disponibilidad de personal, una entrada por fecha (nunca por
  // persona ni por plan). fetchedFechasRef evita re-pedir una fecha ya
  // cargada sin meter el Map como dependencia del efecto (eso causaría un
  // loop: efecto -> setState -> Map cambia -> efecto de nuevo).
  const [disponibilidadPorFecha, setDisponibilidadPorFecha] = useState<
    Map<string, DisponibilidadPersonal[]>
  >(new Map());
  const fetchedFechasRef = useRef<Set<string>>(new Set());

  // VIAT-4 (punto 5) — la empresa normalmente programa un día antes: la
  // vista inicial de Programación abre en "Mañana", no "Hoy". Botones Hoy/
  // Mañana/Semana siguen disponibles para cambiarlo.
  const [rango, setRango] = useState<Rango>(rangoInicial ? "rango" : "manana");
  const [intervalo, setIntervalo] = useState<IntervaloProgramacion>(rangoInicial ?? { desde: hoy, hasta: hoy });
  // PROGRAMACION-FILTRO-FECHA-ESPECIFICA-1 — solo se USA cuando rango ===
  // "fecha" (ver rangoFechas), pero se mantiene aparte de `rango` para que
  // el valor elegido no se pierda al alternar a Hoy/Mañana/Semana y volver
  // a "Fecha" (el <input type="date"> reabre con la última fecha
  // elegida, nunca vacío). Arranca en `hoy` — mismo valor por defecto que
  // ya usa "hoy" en rangoFechas, así el input nunca abre vacío.
  const [fechaSeleccionada, setFechaSeleccionada] = useState(hoy);
  const [filtroRapido, setFiltroRapido] = useState<FiltroRapido>("Programado");
  const [fPiloto, setFPiloto] = useState("");
  const [fUnidad, setFUnidad] = useState("");
  const [fCliente, setFCliente] = useState("");

  // EDICIÓN RÁPIDA PR-3 — modo tabla compacta para cambiar piloto/auxiliares/unidad/TC de las filas VISIBLES. El
  // borrador vive dentro de <EdicionRapida>; aquí solo se sabe si hay cambios pendientes para pedir confirmación antes
  // de perderlos (filtros, fecha, Actualizar, salir, recargar) y para pausar el sondeo pasivo mientras tanto.
  // `versionRapida` remonta el componente (= descarta el borrador) cuando el usuario acepta perder los cambios.
  const puedeEdicionRapida = puedeUsarEdicionRapida(permisos);
  const [modoRapido, setModoRapido] = useState(false);
  const [pendientesRapida, setPendientesRapida] = useState(false);
  const [versionRapida, setVersionRapida] = useState(0);
  const hayPendientesRapida = modoRapido && pendientesRapida;
  const pausarSondeoRef = useRef(false);
  // PROGRAMACION-PERSISTENCIA — turno de cada carga de la lista (sondeo o recarga tras guardar): solo aplica la más reciente.
  const secuenciaCargas = useRef(crearSecuenciaCargas());
  useEffect(() => {
    pausarSondeoRef.current = hayPendientesRapida;
  }, [hayPendientesRapida]);
  useEffect(() => {
    if (!hayPendientesRapida) return;
    const alSalir = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = MSG_CAMBIOS_PENDIENTES;
    };
    window.addEventListener("beforeunload", alSalir);
    return () => window.removeEventListener("beforeunload", alSalir);
  }, [hayPendientesRapida]);

  /** Ejecuta `accion` (cambio de filtro/fecha/refresh) solo si no hay borrador que perder o el usuario lo confirma. */
  function siSePuedenPerderCambios(accion: () => void) {
    if (!confirmarPerdida(hayPendientesRapida, (m) => window.confirm(m))) return;
    if (hayPendientesRapida) {
      setVersionRapida((v) => v + 1);
      setPendientesRapida(false);
    }
    accion();
  }

  function alternarModoRapido() {
    if (modoRapido) {
      siSePuedenPerderCambios(() => setModoRapido(false));
      return;
    }
    setMostrarCrear(false);
    setEditandoId(null);
    setPendientesRapida(false);
    setModoRapido(true);
  }

  // OPS-2.1: se calcula aquí arriba (no más abajo, junto a `enRango` como
  // antes) porque el efecto de carga ahora depende de desde/hasta — el
  // servidor filtra por fecha, ya no el navegador sobre un array de hasta
  // 200 filas.
  const { desde, hasta } = rangoFechas(hoy, rango, fechaSeleccionada, intervalo);
  const esRangoExplicito = rango === "rango";
  const errorRango = esRangoExplicito ? errorRangoProgramacion(desde, hasta) : null;
  const exportacionBloqueada = Boolean(errorRango) || (esRangoExplicito && (loading || Boolean(err) || rangoCompleto !== `${desde}/${hasta}`));

  function actualizarUrlRango(nuevo: IntervaloProgramacion | null) {
    window.history.replaceState(null, "", urlRangoProgramacion(window.location.href, nuevo));
  }

  // Creación/edición de viajes: `mostrarCrear` abre el formulario en modo
  // creación; `editando` selecciona un plan del tablero para abrir el mismo
  // formulario en modo edición (mutuamente excluyentes).
  const [mostrarCrear, setMostrarCrear] = useState(false);
  const [editandoId, setEditandoId] = useState<number | null>(planInicialId);
  const [avisoRango, setAvisoRango] = useState("");
  // TMS-PROGRAMACION-NAVEGACION-DIRECTA-PLAN: plan traído por su id (enlace
  // "Ver en Programación" desde TMS, ?plan=ID), independiente de Hoy/
  // Mañana/Semana — ver el efecto de abajo. Solo se usa como fallback en
  // `planEditando`: en cuanto `planes`/`pendientesCierre` también lo
  // traigan (p. ej. porque el rango se ajustó para incluirlo), esas listas
  // ya "vivas" tienen prioridad.
  const [planDirecto, setPlanDirecto] = useState<Plan | null>(null);

  /**
   * PROGRAMACION-EXPORT-PROGRAMADOS-FIX-1 — causa raíz del bug reportado
   * ("pantalla mostraba 2 Programados, el Excel devolvió otro conjunto"):
   * este widget tenía su PROPIO rango de fechas (exportDesde/exportHasta,
   * un useState independiente inicializado siempre en `hoy`), separado
   * del rango realmente visible en el tablero (`desde`/`hasta`, derivado
   * de `rango` — que además NO abre en "Hoy" sino en "Mañana", VIAT-4
   * punto 5). PROGRAMACION-REPORTES-FILTROS-1 le agregó a la exportación
   * el Estado/Piloto/Unidad/Cliente activos del tablero, pero la FECHA
   * seguía viniendo de ese eje independiente — así que un usuario que
   * filtraba Estado=Programado y exportaba sin además ajustar a mano esas
   * dos fechas obtenía un archivo con el estado correcto pero para un
   * rango de días distinto al que tenía en pantalla (en el caso reportado,
   * "Hoy" en el export vs. "Mañana" en el tablero) — un conjunto de
   * viajes totalmente distinto, no un problema de datos mezclados entre
   * planes.
   *
   * Corrección: se retira el eje de fechas independiente. La exportación
   * ahora reutiliza SIEMPRE `desde`/`hasta` — el mismo rango que ya
   * decide qué trae el GET de planes y qué se pinta en el tablero (ver
   * el efecto de carga y el badge "{desde} → {hasta}" más abajo) — nunca
   * puede quedar desincronizada porque ya no existe un segundo valor que
   * mantener sincronizado a mano.
   */

  /**
   * Constructor ÚNICO de los query params del reporte tradicional (Excel
   * y PDF comparten esta misma función, nunca dos armados de URL que
   * puedan divergir) — MISMOS valores que ya determinan qué se ve en el
   * tablero: `desde`/`hasta` (el rango activo, Hoy/Mañana/Semana) y el
   * filtro rápido de Estado + los selects de Piloto/Unidad/Cliente (el
   * mismo estado "activo en pantalla" que decide `visibles`, más abajo).
   * `filtroRapido` viaja tal cual salvo "todos" (sin filtro de estado) —
   * server (programacion/reporte/route.ts) valida contra la misma lista
   * de valores soportados.
   */
  function reporteQueryString(formato: "xlsx" | "pdf"): string {
    const p = new URLSearchParams({ formato, fechaDesde: desde, fechaHasta: hasta });
    if (esRangoExplicito) p.set("rango", "1");
    if (filtroRapido !== "todos") p.set("estado", filtroRapido);
    if (fPiloto) p.set("piloto", fPiloto);
    if (fUnidad) p.set("unidad", fUnidad);
    if (fCliente) p.set("cliente", fCliente);
    return p.toString();
  }


  // Carga inicial: función definida DENTRO del efecto (patrón oficial de
  // React para "Fetching data with Effects", con bandera `ignore` para
  // evitar aplicar una respuesta obsoleta si `slug` cambia rápido). No usa
  // la función `cargar` de abajo — esa es la que dispara el botón
  // "Actualizar" (un manejador de clic, no un efecto).
  //
  // OPS-2.1: depende también de desde/hasta — al cambiar Hoy/Mañana/Semana
  // se vuelve a consultar el servidor con el rango correcto (antes solo
  // filtraba en el navegador el array ya cargado).
  //
  // OPS-2.2 (polling inteligente):
  // - Intervalo normal 5s -> POLLING_MS (30s) — ver constante arriba.
  // - Con la pestaña oculta (document.visibilityState !== "visible") el
  //   tick del intervalo no dispara ningún fetch; al volver visible se
  //   refresca de inmediato y se reinicia el conteo de 30s (para no
  //   encadenar un segundo refresh a los pocos segundos del primero).
  // - `enVuelo` es un candado ÚNICO compartido por la carga inicial y los
  //   refrescos automáticos (tick de polling y visibilitychange) de ESTE
  //   efecto — si la carga inicial tarda más de 30s, el primer tick no
  //   arranca otro fetch encima; y viceversa. El botón "Actualizar"
  //   (cargar(), más abajo) y el refresh explícito tras guardar
  //   (alGuardar -> cargar()) NO comparten este candado — siguen
  //   pudiendo dispararse en cualquier momento, ya protegidos por su
  //   propio `disabled={loading}` en el JSX.
  useEffect(() => {
    let ignore = false;
    let enVuelo = false;
    let intervalo: number | undefined;

    /**
     * `silencioso=false` (carga inicial): setLoading/setErr como antes,
     * y un error de red se muestra. `silencioso=true` (polling/
     * visibilitychange): sin loading, y un fallo se descarta en
     * silencio — se conserva el último dato válido, sin error repetido.
     */
    async function ejecutarRefresh(silencioso: boolean) {
      if (errorRango) {
        secuenciaCargas.current.iniciar();
        if (!silencioso) setLoading(false);
        return;
      }
      if (enVuelo) return;
      enVuelo = true;
      if (!silencioso) {
        setLoading(true);
        setErr("");
      }
      try {
        if (silencioso) {
          // Edición rápida con cambios pendientes: no se reemplaza la lista bajo el borrador del usuario.
          if (pausarSondeoRef.current) return;
          const turno = secuenciaCargas.current.iniciar();
          const r = await obtenerProgramacion(slug, desde, hasta, esRangoExplicito).catch(() => null);
          // PROGRAMACION-PERSISTENCIA — si mientras tanto empezó otra carga (p. ej. la recarga tras guardar), este
          // resultado es más viejo: se descarta para no volver a mostrar los valores anteriores del viaje.
          if (!ignore && r?.ok && secuenciaCargas.current.esVigente(turno)) {
            setPlanes(r.datos.planes);
            setRangoCompleto(esRangoExplicito ? `${desde}/${hasta}` : null);
            setPendientesCierre(r.datos.pendientesCierre);
            setEstadoVehiculos(r.datos.estadoVehiculos);
            setTarifasPorRuta(r.datos.tarifasPorRuta);
          }
        } else {
          const turno = secuenciaCargas.current.iniciar();
          const r = await obtenerProgramacion(slug, desde, hasta, esRangoExplicito).catch(
            () => ({ ok: false, error: "Error de conexión al cargar la programación." }) as const,
          );
          if (ignore || !secuenciaCargas.current.esVigente(turno)) return;
          if (!r.ok) {
            setErr(r.error);
          } else {
            setPlanes(r.datos.planes);
            setRangoCompleto(esRangoExplicito ? `${desde}/${hasta}` : null);
            setPendientesCierre(r.datos.pendientesCierre);
            setEstadoVehiculos(r.datos.estadoVehiculos);
            setTarifasPorRuta(r.datos.tarifasPorRuta);
          }
        }
      } finally {
        enVuelo = false;
        if (!silencioso) setLoading(false);
      }
    }

    function iniciarIntervalo() {
      window.clearInterval(intervalo);
      intervalo = window.setInterval(() => {
        if (document.visibilityState === "visible") void ejecutarRefresh(true);
      }, POLLING_MS);
    }

    void ejecutarRefresh(false); // carga inicial
    iniciarIntervalo();

    function onVisibilityChange() {
      if (document.visibilityState === "visible") {
        void ejecutarRefresh(true);
        iniciarIntervalo();
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      ignore = true;
      window.clearInterval(intervalo);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [slug, desde, hasta, esRangoExplicito, errorRango]);

  // TMS-PROGRAMACION-NAVEGACION-DIRECTA-PLAN: si llegó ?plan=ID desde TMS
  // ("Ver en Programación"), trae ESE plan puntual por id — sin depender
  // de qué período (Hoy/Mañana/Semana) esté seleccionado — y, cuando es
  // posible, ajusta el período al que sí lo contiene. `planInicialId` es
  // un valor inicial que llega del servidor (prop, no cambia durante la
  // vida del componente) — este efecto corre una sola vez al montar, sin
  // interferir con cambios posteriores de Hoy/Mañana/Semana hechos por el
  // usuario.
  useEffect(() => {
    if (!planInicialId) return;
    let ignore = false;
    (async () => {
      let plan: Plan | undefined;
      try {
        const res = await fetch(`/api/empresas/${slug}/tms/planes?id=${planInicialId}`);
        const data = await res.json().catch(() => ({}));
        if (ignore) return;
        plan = res.ok ? ((data.planes ?? [])[0] as Plan | undefined) : undefined;
      } catch {
        if (ignore) return;
        setAvisoRango("No se pudo cargar el plan solicitado por enlace directo.");
        return;
      }
      if (!plan) {
        // No existe, o pertenece a otra empresa (el backend siempre filtra
        // por empresa_id) — nunca se distingue cuál de las dos: mismo
        // criterio de "no revelar existencia" ya usado en otros módulos.
        setAvisoRango(
          `No se encontró el plan solicitado (#${planInicialId}). Puede que ya no exista o pertenezca a otra empresa.`,
        );
        return;
      }
      setPlanDirecto(plan);
      if (rangoInicial) return; // La URL compartida conserva su intervalo; el editor puntual sigue disponible.
      const contenedor = rangoQueContiene(hoy, plan.fecha_plan);
      if (contenedor) {
        setRango(contenedor);
      } else {
        setAvisoRango(
          `Mostrando el plan ${plan.codigo} (fecha ${plan.fecha_plan}), fuera del rango visible Hoy/Mañana/Semana. Ajusta los filtros de fecha para verlo también en el tablero.`,
        );
      }
    })();
    return () => {
      ignore = true;
    };
  }, [planInicialId, slug, hoy, rangoInicial]);

  async function cargar() {
    if (errorRango) return;
    setLoading(true);
    setErr("");
    const turno = secuenciaCargas.current.iniciar();
    try {
      const r = await obtenerProgramacion(slug, desde, hasta, esRangoExplicito);
      if (!secuenciaCargas.current.esVigente(turno)) return;
      if (!r.ok) {
        setErr(r.error);
        return;
      }
      setPlanes(r.datos.planes);
      setRangoCompleto(esRangoExplicito ? `${desde}/${hasta}` : null);
      setPendientesCierre(r.datos.pendientesCierre);
      setEstadoVehiculos(r.datos.estadoVehiculos);
      setTarifasPorRuta(r.datos.tarifasPorRuta);
    } catch {
      setErr("Error de conexión al cargar la programación.");
    } finally {
      setLoading(false);
    }
  }

  const estadoPorPlaca = useMemo(() => {
    const m = new Map<string, EstadoVehiculo>();
    for (const v of estadoVehiculos) m.set(normPlaca(v.placa), v);
    return m;
  }, [estadoVehiculos]);

  /**
   * Estado visual de la unidad asignada al plan. Si la placa del plan no
   * aparece entre las unidades de Flota que la empresa puede ver (propias +
   * flota_vehiculo_acceso), NO se asume "disponible" ni "inactiva" — se
   * muestra un estado neutral, tal como se pidió.
   */
  function unidadEstado(
    placa: string | null,
  ): { label: string; badge: string; motivo: string | null } | null {
    if (!placa) return null; // sin unidad asignada, no aplica
    const v = estadoPorPlaca.get(normPlaca(placa));
    if (!v) {
      return {
        label: "Sin información de flota",
        badge: "bg-[var(--input)] text-[var(--muted)]",
        motivo: null,
      };
    }
    return {
      label: ESTADO_VEHICULO_LABEL[v.estadoDisponibilidad],
      badge: ESTADO_VEHICULO_BADGE[v.estadoDisponibilidad],
      motivo: v.motivoNoDisponible,
    };
  }

  // OPS-2.1: el servidor ya devuelve solo el rango desde/hasta pedido —
  // este filtro queda como respaldo defensivo (por ejemplo, si `planes`
  // trae datos de un fetch anterior a un cambio de rango que aún no
  // resolvió), no como el mecanismo principal de acotar por fecha.
  // OPERACIONES-UX-PLANES-SIMPLIFICADO-1: además del rango de fechas, el
  // tablero de Programación ya NO lista planes Cerrados (historial → Planes
  // / Viajes). El estado "Cerrado" sigue existiendo en el backend intacto.
  const enRango = useMemo(
    () =>
      planes.filter(
        (p) =>
          !errorRango &&
          p.fecha_plan >= desde &&
          p.fecha_plan <= hasta &&
          perteneceAlTableroProgramacion(p.estado),
      ),
    [planes, desde, hasta, errorRango],
  );

  // Fase P4.2: una llamada por FECHA ÚNICA visible (hasta 7 en "Semana";
  // Rango puede abarcar más), nunca por persona ni por plan. listarDisponibilidadPersonal()
  // solo acepta una fecha a la vez (diseño aprobado, no se cambió su firma),
  // así que el batching real ocurre aquí, agrupando por fecha_plan.
  useEffect(() => {
    let ignore = false;
    const fechas = [...new Set(enRango.map((p) => p.fecha_plan))];
    const faltantes = fechas.filter((f) => !fetchedFechasRef.current.has(f));
    if (!faltantes.length) return;

    async function cargarDisponibilidadPersonal() {
      const entradas = await Promise.all(
        faltantes.map(async (fecha) => {
          try {
            const res = await fetch(
              `/api/empresas/${slug}/operaciones/disponibilidad-personal?fecha=${fecha}`,
            );
            const data = await res.json();
            const lista = res.ok ? ((data.personal ?? []) as DisponibilidadPersonal[]) : [];
            return [fecha, lista] as const;
          } catch {
            return [fecha, [] as DisponibilidadPersonal[]] as const;
          }
        }),
      );
      if (ignore) return;
      for (const f of faltantes) fetchedFechasRef.current.add(f);
      setDisponibilidadPorFecha((prev) => {
        const next = new Map(prev);
        for (const [fecha, lista] of entradas) next.set(fecha, lista);
        return next;
      });
    }
    void cargarDisponibilidadPersonal();
    return () => {
      ignore = true;
    };
  }, [enRango, slug]);

  // Opciones de los filtros secundarios, solo con lo que aparece en el rango.
  const opcionesPiloto = useMemo(
    // Incluye a quien aparece como piloto EXTRA: filtrar por su nombre muestra también esos viajes.
    () => [...new Set(enRango.flatMap((p) => [p.piloto, p.pilotoExtraNombre]).filter((x): x is string => Boolean(x)))].sort(),
    [enRango],
  );
  const opcionesUnidad = useMemo(
    () => [...new Set(enRango.map((p) => p.placa).filter((x): x is string => Boolean(x)))].sort(),
    [enRango],
  );
  const opcionesCliente = useMemo(
    () => [...new Set(enRango.map((p) => p.cliente).filter((x): x is string => Boolean(x)))].sort(),
    [enRango],
  );

  // 2) Filtro rápido (tarjetas resumen) + filtros de piloto/unidad/cliente.
  // OPS-2.1: "Pendiente de cierre" parte de `pendientesCierre` (completo,
  // sin recorte de fecha) en vez de `enRango` — es justamente el filtro
  // que debe poder consultarse sin depender del rango de fechas visible.
  const baseFiltroRapido = filtroRapido === "PendienteCierre" ? pendientesCierre : enRango;
  const visibles = useMemo(() => {
    return baseFiltroRapido.filter((p) => {
      if (esRangoExplicito && (errorRango || p.fecha_plan < desde || p.fecha_plan > hasta)) return false;
      // Un viaje Tercerizado con piloto externo SÍ tiene piloto (programacion-personal-vista.ts).
      if (filtroRapido === "sin_piloto" && tienePilotoVista(p)) return false;
      if (filtroRapido === "sin_unidad" && p.placa) return false;
      if (filtroRapido === "sin_auxiliares" && tieneAuxiliaresVista(p)) return false;
      if (filtroRapido === "Programado" && p.estado !== "Programado") return false;
      if (filtroRapido === "En ruta" && !esEnRutaSinLlegada(p)) return false;
      // PendienteCierre: baseFiltroRapido ya ES la lista de pendientes.
      if (fPiloto && p.piloto !== fPiloto && p.pilotoExtraNombre !== fPiloto) return false;
      if (fUnidad && p.placa !== fUnidad) return false;
      if (fCliente && p.cliente !== fCliente) return false;
      return true;
    });
  }, [baseFiltroRapido, filtroRapido, fPiloto, fUnidad, fCliente, esRangoExplicito, errorRango, desde, hasta]);

  const resumen = useMemo(
    () => ({
      total: enRango.length,
      programados: enRango.filter((p) => p.estado === "Programado").length,
      enRuta: enRango.filter(esEnRutaSinLlegada).length,
      // OPS-2.1: cuenta real y completa (pendientesCierre), no acotada al
      // rango de fechas visible — antes podía mostrar menos de los que
      // en realidad hay pendientes.
      finalizados: esRangoExplicito
        ? pendientesCierre.filter((p) => !errorRango && p.fecha_plan >= desde && p.fecha_plan <= hasta).length
        : pendientesCierre.length,
      sinPiloto: enRango.filter((p) => !tienePilotoVista(p)).length,
      sinUnidad: enRango.filter((p) => !p.placa).length,
    }),
    [enRango, pendientesCierre, esRangoExplicito, errorRango, desde, hasta],
  );

  const [exportandoImagen, setExportandoImagen] = useState(false);

  /**
   * PROGRAMACION-EXPORT-IMAGEN-1 (ajuste: mismo formato que el reporte
   * tradicional) — "Exportar imagen": mismo criterio que reporteQueryString
   * de arriba (rango + Estado/Piloto/Unidad/Cliente activos), pero a partir
   * de `visibles` (los viajes YA filtrados que están en pantalla) en vez de
   * una consulta nueva al servidor — así el PNG/JPG siempre coincide
   * exactamente con lo que el usuario ve, sin duplicar la lógica de
   * filtrado del tablero ni agregar una consulta.
   *
   * Las columnas y el criterio de cada celda son EXACTAMENTE los del
   * reporte tradicional Excel/PDF (ver .../tms/programacion/reporte/
   * route.ts): mesDia() usa la misma tabla de abreviaturas; "Lugar de
   * Carga" reutiliza origenDestino(p.paradas).origen (la misma búsqueda de
   * la parada tipo "Carga" que ya usa el tablero); "Lugar de Descarga" usa
   * `lugar_descarga_historico` — NUNCA una parada (regla VIAT-4b, ya
   * documentada en el reporte tradicional); "Hora" queda en 24h, sin AM/PM,
   * igual que ese reporte; Auxiliar 1/Auxiliar 2 son los primeros dos de la
   * lista — un tercero se descarta, mismo criterio que el reporte
   * tradicional (nunca se inventa uno nuevo).
   */
  async function exportarImagen(formato: "png" | "jpeg") {
    if (exportacionBloqueada) return;
    setExportandoImagen(true);
    try {
      const filas: FilaProgramacionImagen[] = visibles.map((p) => {
        const { origen } = origenDestino(p.paradas);
        const { mes, dia } = mesDia(p.fecha_plan);
        // PROGRAMACION-VIAJES-TERCERIZADOS-1 — mismo criterio que el
        // reporte tradicional (reporte/route.ts): un viaje Tercerizado no
        // tiene placa/piloto/auxiliares internos (p.placa/p.piloto/
        // p.auxiliares salen vacíos a propósito), se completan con su
        // propio snapshot de texto, nunca se dejan vacíos. Marca
        // "(Tercerizado)" agregada a la celda de Piloto — discreta, sin
        // columna nueva que altere el formato que Operaciones ya conoce.
        const esTercerizado = (p.tipo_viaje ?? "Propio") === "Tercerizado";
        const auxiliaresExternos = esTercerizado
          ? (p.auxiliares_externos ?? "").split(/\r?\n/).map((n) => n.trim()).filter(Boolean)
          : [];
        return {
          mes,
          dia,
          placa: esTercerizado ? p.unidad_externa_placa || "" : p.placa || "",
          // Mismo concepto "TC" para Propio (interno) y Tercerizado (snapshot): p.tc ya viene resuelto del GET.
          tc: p.tc || "",
          // UNA sola columna "Piloto": con piloto extra, cada piloto en su propia LÍNEA dentro de la misma celda (la fila crece; nunca se
          // trunca a "Mi…" ni pasa al Auxiliar 1/2). Sin extra, exactamente como antes.
          piloto: esTercerizado
            ? p.piloto_externo_nombre
              ? `${p.piloto_externo_nombre} (Tercerizado)`
              : ""
            : celdaPilotoImagen(p.piloto, p.pilotoExtraNombre),
          auxiliar1: esTercerizado ? (auxiliaresExternos[0] ?? "") : (p.auxiliares[0] ?? ""),
          auxiliar2: esTercerizado ? (auxiliaresExternos[1] ?? "") : (p.auxiliares[1] ?? ""),
          cuadrilla: textoCuadrilla(p.cuadrilla ?? []),
          cliente: p.cliente || "",
          lugarCarga: origen || "",
          hora: p.hora_carga ? p.hora_carga.slice(0, 5) : "",
          lugarDescarga: p.lugar_descarga_historico || "",
        };
      });
      const rango =
        filtroRapido === "PendienteCierre" && !esRangoExplicito
          ? "Pendientes de cierre (todas las fechas)"
          : desde === hasta
            ? desde
            : `${desde} a ${hasta}`;
      const filtros = [
        filtroRapido !== "todos" ? `Estado: ${filtroRapido === "PendienteCierre" ? "Pendiente de cierre" : filtroRapido}` : null,
        fPiloto ? `Piloto: ${fPiloto}` : null,
        fUnidad ? `Unidad: ${fUnidad}` : null,
        fCliente ? `Cliente: ${fCliente}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      await exportarProgramacionComoImagen(
        { empresa: empresaNombre || "Programación", rango, filtros, generado: new Date().toLocaleString("es-GT") },
        filas,
        { formato, nombreBase: `programacion-${new Date().toISOString().slice(0, 10)}` },
      );
    } finally {
      setExportandoImagen(false);
    }
  }

  // EDICIÓN RÁPIDA PR-3 — exactamente `visibles` (rango + filtros activos), nunca otra consulta ni el historial.
  const filasEdicionRapida = useMemo<FilaEdicionRapidaEntrada[]>(
    () =>
      visibles.map((p) => {
        const { origen, destino } = origenDestino(p.paradas);
        const { label, badge } = estadoVisible(p);
        return {
          plan: p,
          estadoLabel: label,
          estadoBadge: badge,
          ruta: origen || destino ? `${origen || "—"} → ${destino || "—"}` : p.ruta_codigo_historico ?? "",
        };
      }),
    [visibles],
  );
  const input =
    "rounded border border-[var(--border)] bg-[var(--input)] px-2 py-1.5 text-sm";

  // OPS-2.1: también busca en `pendientesCierre` — un viaje pendiente de
  // cierre puede quedar fuera del rango de fechas visible (`planes`) y aun
  // así el usuario lo abre desde el filtro rápido "Pendiente de cierre".
  // TMS-PROGRAMACION-NAVEGACION-DIRECTA-PLAN: `planDirecto` es el último
  // fallback — el plan traído puntualmente por ?plan=ID cuando ni el
  // rango visible ni pendientesCierre lo cubren (p. ej. una fecha pasada).
  // En cuanto `planes`/`pendientesCierre` sí lo traigan (rango ajustado),
  // esas dos tienen prioridad sobre esta copia fija del montaje.
  const planEditando = useMemo(
    () =>
      editandoId != null
        ? (planes.find((p) => p.id === editandoId) ??
          pendientesCierre.find((p) => p.id === editandoId) ??
          (planDirecto?.id === editandoId ? planDirecto : null))
        : null,
    [planes, pendientesCierre, planDirecto, editandoId],
  );

  // TMS-PROGRAMACION-EDICION-INLINE-1 — el formulario de edición ahora se dibuja DEBAJO de la tarjeta del
  // propio viaje (dentro del `.map()` de `visibles`, más abajo), no arriba de todo el tablero. Pero
  // `editandoId` puede apuntar a un plan que HOY no tiene tarjeta visible (deep-link `?plan=ID` a un viaje
  // fuera del rango de fechas filtrado — el propio comentario de `planEditando` arriba documenta ese
  // fallback vía `planDirecto`): en ese caso ÚNICO no hay ninguna tarjeta a la cual "pegarle" el formulario,
  // así que se mantiene el comportamiento histórico (arriba del tablero) SOLO para ese caso.
  const planEditandoVisible = editandoId != null && visibles.some((p) => p.id === editandoId);

  function cerrarFormulario() {
    setMostrarCrear(false);
    setEditandoId(null);
    setAvisoRango("");
  }

  /**
   * Tras CREAR: refresca el listado y pasa DIRECTO al modo edición del
   * mismo viaje (para que los viáticos sugeridos, que solo existen una vez
   * que el viaje tiene id, queden a un clic — sin tener que ubicarlo a mano
   * en el tablero). Si su fecha cae fuera del filtro de rango activo
   * (Hoy/Mañana/Semana), cambia a "Semana" cuando entra en esos 7 días, o
   * deja un aviso claro cuando quedó más adelante — así el viaje nunca
   * "desaparece" solo porque el filtro no lo cubre.
   *
   * Tras EDITAR (TMS-PROGRAMACION-EDICION-INLINE-1): el formulario inline
   * se CIERRA al guardar con éxito — ya no se queda abierto mostrando el
   * mismo viaje. Mantiene al usuario en la misma tarjeta (nunca hace scroll
   * ni cambia de posición), solo que el editor desaparece y la tarjeta
   * queda actualizada con los datos frescos del refetch. El modo CREAR no
   * cambia: "Nuevo viaje" sigue abriendo el viaje recién creado en modo
   * edición, igual que siempre.
   *
   * OPERACIONES-UX-PLANES-SIMPLIFICADO-1: si lo que ocurrió fue un CIERRE
   * (info.cerrado), Programación NO se queda mostrando el plan cerrado —
   * redirige a Planes / Viajes (historial oficial), enfocando ese plan y
   * con el aviso "Plan cerrado correctamente.". El resto de guardados
   * (crear/editar/cargar/cancelar) mantienen el comportamiento de antes.
   */
  async function alGuardar(info: { id: number; fechaPlan: string; cerrado?: boolean }) {
    // Capturado ANTES de limpiar cualquier estado: distingue si este guardado vino del formulario de
    // creación o del de edición, para decidir si el formulario se queda abierto (crear) o se cierra (editar).
    const eraCreacion = mostrarCrear;
    if (info.cerrado) {
      setMostrarCrear(false);
      setEditandoId(null);
      router.push(destinoTrasCerrarPlan(slug, info.id));
      return;
    }
    setMostrarCrear(false);
    await cargar();
    setEditandoId(eraCreacion ? info.id : null);
    const { desde, hasta } = rangoFechas(hoy, rango, fechaSeleccionada, intervalo);
    if (info.fechaPlan >= desde && info.fechaPlan <= hasta) {
      setAvisoRango("");
      return;
    }
    if (info.fechaPlan >= hoy && info.fechaPlan <= sumarDias(hoy, 6)) {
      setRango("semana");
      if (esRangoExplicito) actualizarUrlRango(null);
      setAvisoRango("");
    } else {
      setAvisoRango(
        `El viaje quedó programado para ${info.fechaPlan}, fuera del rango visible actual (${desde === hasta ? desde : `${desde} → ${hasta}`}). Ajusta los filtros de fecha para verlo en el tablero.`,
      );
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">
            Operaciones
          </p>
          <h1 className="mt-1 text-2xl font-semibold">Programación</h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
            Pantalla operativa diaria: crea viajes, asigna piloto/auxiliares/
            unidad, reprograma y gestiona viáticos. Clic en un viaje para
            editarlo. Los viajes ya cerrados y el historial se consultan en{" "}
            <Link href={`/e/${slug}/planes`} className="text-[var(--accent)] hover:underline">
              Planes / Viajes
            </Link>
            .
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded bg-[var(--accent)] px-3 py-1.5 text-sm text-white disabled:opacity-40"
            disabled={loading || modoRapido}
            onClick={() => {
              setEditandoId(null);
              setMostrarCrear((v) => !v);
            }}
          >
            {mostrarCrear ? "Cancelar" : "+ Nuevo viaje"}
          </button>
          {/* TMS-PROGRAMACION-LOTE-1 (PR A) — copiar la programación de otra fecha (vista previa editable, todo o nada). */}
          {tienePermiso(permisos, "programacion", "crear") ? (
            <Link href={`/e/${slug}/programacion/copiar`} className="rounded border border-[var(--border)] px-3 py-1.5 text-sm">
              Copiar programación
            </Link>
          ) : null}
          {/* EDICIÓN RÁPIDA PR-3 — solo con programacion:editar (el backend exige el mismo permiso). */}
          {puedeEdicionRapida ? (
            <button
              type="button"
              aria-pressed={modoRapido}
              className={[
                "rounded border px-3 py-1.5 text-sm",
                modoRapido ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--border)]",
              ].join(" ")}
              onClick={alternarModoRapido}
            >
              {modoRapido ? "Salir de edición rápida" : "Edición rápida"}
            </button>
          ) : null}
          <button
            type="button"
            className="rounded bg-[#334155] px-3 py-1.5 text-sm text-white disabled:opacity-40"
            disabled={loading}
            onClick={() => siSePuedenPerderCambios(() => void cargar())}
          >
            {loading ? "Actualizando…" : "Actualizar"}
          </button>
        </div>
      </div>

      {mostrarCrear ? (
        <PlanForm
          slug={slug}
          hoy={hoy}
          fechaSugerida={rango === "hoy" ? hoy : sumarDias(hoy, 1)}
          onSaved={(info) => void alGuardar(info)}
          onCancel={cerrarFormulario}
        />
      ) : null}
      {/* TMS-PROGRAMACION-EDICION-INLINE-1 — este bloque arriba del tablero SOLO cubre el caso sin tarjeta
          visible (deep-link a un plan fuera del rango filtrado, ver planEditandoVisible). El caso normal
          (editar un viaje que SÍ está en la lista) se dibuja inline dentro del `.map()`, debajo de su propia
          tarjeta — ver más abajo. */}
      {planEditando && !planEditandoVisible ? (
        <PlanForm
          key={planEditando.id}
          slug={slug}
          hoy={hoy}
          plan={planEditando}
          onSaved={(info) => void alGuardar(info)}
          onCancel={cerrarFormulario}
        />
      ) : null}
      {avisoRango ? (
        <p className="rounded-lg border border-amber-700/60 bg-amber-900/20 px-3 py-2 text-sm text-amber-200">
          {avisoRango}
        </p>
      ) : null}

      {err ? <p className="text-sm text-rose-300">{err}</p> : null}

      {/* Resumen — cada tarjeta también funciona como filtro rápido */}
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {(
          [
            ["Total viajes", resumen.total, "todos"],
            ["Programados", resumen.programados, "Programado"],
            ["En ruta", resumen.enRuta, "En ruta"],
            ["Pendientes de cierre", resumen.finalizados, "PendienteCierre"],
            ["Sin piloto", resumen.sinPiloto, "sin_piloto"],
            ["Sin unidad", resumen.sinUnidad, "sin_unidad"],
          ] as const
        ).map(([label, n, key]) => (
          <button
            key={key}
            type="button"
            onClick={() => siSePuedenPerderCambios(() => setFiltroRapido(key))}
            className={[
              "rounded-xl border px-3 py-2 text-left transition",
              filtroRapido === key
                ? "border-[var(--accent)] bg-[var(--card)]"
                : "border-[var(--border)] bg-[var(--card)]/60 hover:border-[var(--accent)]/60",
            ].join(" ")}
          >
            <p className="text-[11px] text-[var(--muted)]">{label}</p>
            <p className="text-lg font-semibold tabular-nums">{n}</p>
          </button>
        ))}
      </div>

      {/* Rango de fechas */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["hoy", "Hoy"],
            ["manana", "Mañana"],
            ["semana", "Semana"],
            ["fecha", "Fecha"],
            ["rango", "Rango"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              siSePuedenPerderCambios(() => {
                if (key === "rango" && rango !== "rango") setLoading(true);
                setRango(key);
                actualizarUrlRango(key === "rango" ? intervalo : null);
                setAvisoRango("");
              });
            }}
            className={[
              "rounded-lg border px-3 py-1.5 text-sm font-medium transition",
              rango === key
                ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                : "border-[var(--border)] bg-[var(--card)] hover:border-[var(--accent)]/60",
            ].join(" ")}
          >
            {label}
          </button>
        ))}
        {/* PROGRAMACION-FILTRO-FECHA-ESPECIFICA-1 — sin restricción de
            min/max: histórico completo (pasado) y cualquier fecha futura,
            igual que ya acepta el backend. Vacío nunca se aplica (ver
            rangoFechas): si el usuario borra el campo, el rango vigente
            sigue siendo el último `fechaSeleccionada` válido hasta que
            elija una nueva. */}
        {rango === "fecha" ? (
          <input
            type="date"
            className={`${input} py-1`}
            value={fechaSeleccionada}
            onChange={(e) => {
              const valor = e.target.value;
              if (valor) siSePuedenPerderCambios(() => setFechaSeleccionada(valor));
            }}
          />
        ) : null}
        {esRangoExplicito ? (
          <>
            {(["desde", "hasta"] as const).map((extremo) => (
              <label key={extremo} className="text-xs text-[var(--muted)]">
                {extremo === "desde" ? "Desde" : "Hasta"}
                <input
                  type="date"
                  required
                  aria-invalid={Boolean(errorRango)}
                  aria-describedby={errorRango ? "error-rango-programacion" : undefined}
                  className={`${input} ml-2 py-1`}
                  value={intervalo[extremo]}
                  onChange={(e) => {
                    const nuevo = { ...intervalo, [extremo]: e.target.value };
                    siSePuedenPerderCambios(() => {
                      if (nuevo.desde !== intervalo.desde || nuevo.hasta !== intervalo.hasta) setLoading(true);
                      setIntervalo(nuevo);
                      actualizarUrlRango(nuevo);
                      setAvisoRango("");
                    });
                  }}
                />
              </label>
            ))}
            {errorRango ? <p id="error-rango-programacion" role="alert" className="text-sm text-rose-300">{errorRango}</p> : null}
          </>
        ) : null}
        <span className="self-center text-xs text-[var(--muted)]">
          {filtroRapido === "PendienteCierre" && !esRangoExplicito
            ? "Pendientes de cierre: se muestran todos, sin importar la fecha."
            : desde === hasta
              ? desde
              : `${desde} → ${hasta}`}
        </span>
      </div>

      {/*
        VIAT-4 (puntos 8-10) — reporte tradicional de Programación.
        PROGRAMACION-EXPORT-PROGRAMADOS-FIX-1: ya no tiene campos de fecha
        propios — exporta SIEMPRE el rango (Hoy/Mañana/Semana) y los
        filtros de Estado/Piloto/Unidad/Cliente que están activos arriba,
        para garantizar que el archivo sea EXACTAMENTE lo que se ve en el
        tablero (antes, un eje de fecha independiente podía quedar
        desincronizado del rango realmente visible).
      */}
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3">
        <a
          href={exportacionBloqueada ? undefined : `/api/empresas/${slug}/tms/programacion/reporte?${reporteQueryString("xlsx")}`}
          aria-disabled={exportacionBloqueada}
          className="rounded bg-emerald-700 px-3 py-1.5 text-xs text-white hover:bg-emerald-600"
        >
          Exportar Excel
        </a>
        <a
          href={exportacionBloqueada ? undefined : `/api/empresas/${slug}/tms/programacion/reporte?${reporteQueryString("pdf")}`}
          aria-disabled={exportacionBloqueada}
          className="rounded bg-[#334155] px-3 py-1.5 text-xs text-white hover:bg-[#3f4b5f]"
        >
          Exportar PDF
        </a>
        {/* PROGRAMACION-EXPORT-IMAGEN-1 — PNG como formato principal (mejor
            nitidez de texto); JPG queda disponible como opción secundaria,
            más discreta. Ambos exportan exactamente `visibles` (mismo
            rango/Estado/Piloto/Unidad/Cliente que Excel/PDF de arriba). */}
        <button
          type="button"
          disabled={exportandoImagen || exportacionBloqueada}
          onClick={() => void exportarImagen("png")}
          className="rounded bg-indigo-700 px-3 py-1.5 text-xs text-white hover:bg-indigo-600 disabled:opacity-60"
        >
          {exportandoImagen ? "Generando imagen…" : "Exportar imagen (PNG)"}
        </button>
        <button
          type="button"
          disabled={exportandoImagen || exportacionBloqueada}
          onClick={() => void exportarImagen("jpeg")}
          className="text-[11px] text-[var(--muted)] underline hover:text-[var(--text)] disabled:opacity-60"
        >
          o como JPG
        </button>
        {/* TMS-IMPORTACION-PROGRAMACION-EXCEL (PR 6/6) — importación masiva desde Excel, página aparte (mismo criterio que Rutas > Importar Excel). */}
        <Link
          href={`/e/${slug}/programacion/importar`}
          hidden
          className="rounded bg-[#37474F] px-3 py-1.5 text-xs text-white hover:bg-[#455A64]"
        >
          Importar Excel
        </Link>
        <span className="text-[10px] text-[var(--muted)]">
          Reporte tradicional: Mes, Día, Placa, Piloto, Auxiliar 1, Auxiliar 2
          {filtroRapido === "Programado" ? "" : ", Código"}, Cliente, Lugar de Carga, Hora, Lugar
          de Descarga. Exporta exactamente el rango ({filtroRapido === "PendienteCierre" && !esRangoExplicito
            ? "todas las fechas"
            : desde === hasta
              ? desde
              : `${desde} → ${hasta}`}) y el Estado/Piloto/Unidad/Cliente que tengas filtrados
          arriba — nunca una fecha distinta a la que ves en el tablero.
          {esRangoExplicito ? " Rango incluye todos los viajes del intervalo; Pendiente de cierre también respeta estas fechas." : null}
        </span>
      </div>

      {/* Filtros adicionales */}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-[var(--muted)]">
          Estado
          <select
            className={`${input} mt-1 block`}
            value={
              filtroRapido === "Programado" ||
              filtroRapido === "En ruta" ||
              filtroRapido === "PendienteCierre"
                ? filtroRapido
                : "todos"
            }
            onChange={(e) => {
              const valor = e.target.value as FiltroRapido;
              siSePuedenPerderCambios(() => setFiltroRapido(valor));
            }}
          >
            <option value="todos">Todos</option>
            <option value="Programado">Programado</option>
            <option value="En ruta">En ruta</option>
            <option value="PendienteCierre">Pendiente de cierre</option>
          </select>
        </label>
        <label className="text-xs text-[var(--muted)]">
          Piloto
          <select
            className={`${input} mt-1 block`}
            value={fPiloto}
            onChange={(e) => {
              const valor = e.target.value;
              siSePuedenPerderCambios(() => setFPiloto(valor));
            }}
          >
            <option value="">Todos</option>
            {opcionesPiloto.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-[var(--muted)]">
          Unidad
          <select
            className={`${input} mt-1 block`}
            value={fUnidad}
            onChange={(e) => {
              const valor = e.target.value;
              siSePuedenPerderCambios(() => setFUnidad(valor));
            }}
          >
            <option value="">Todas</option>
            {opcionesUnidad.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-[var(--muted)]">
          Cliente
          <select
            className={`${input} mt-1 block`}
            value={fCliente}
            onChange={(e) => {
              const valor = e.target.value;
              siSePuedenPerderCambios(() => setFCliente(valor));
            }}
          >
            <option value="">Todos</option>
            {opcionesCliente.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* EDICIÓN RÁPIDA PR-3 — reemplaza las tarjetas por la tabla compacta sobre las MISMAS filas visibles. */}
      {modoRapido ? (
        <EdicionRapida
          key={versionRapida}
          slug={slug}
          hoy={hoy}
          filas={filasEdicionRapida}
          disponibilidadPorFecha={disponibilidadPorFecha}
          vehiculos={estadoVehiculos}
          tarifasPorRuta={tarifasPorRuta}
          onPendientesChange={setPendientesRapida}
          onGuardado={cargar}
          puedeGestionarCargos={tienePermiso(permisos, "viajes_cargos_adicionales", "editar")}
        />
      ) : null}

      {/* Tablero */}
      <div className="space-y-2" hidden={modoRapido}>
        {visibles.map((p) => {
          const { origen, destino, intermedias } = origenDestino(p.paradas);
          const estadoUnidad = unidadEstado(p.placa);
          // Fase P4.3: cruce EXCLUSIVAMENTE por personalId — nunca por nombre.
          const dispDelDia = disponibilidadPorFecha.get(p.fecha_plan) ?? [];
          const dispPorPersonalId = new Map(
            dispDelDia.map((d) => [d.personalId, d]),
          );
          return (
            <Fragment key={p.id}>
            <div
              role="button"
              tabIndex={0}
              onClick={() => {
                setMostrarCrear(false);
                setEditandoId((cur) => (cur === p.id ? null : p.id));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setMostrarCrear(false);
                  setEditandoId((cur) => (cur === p.id ? null : p.id));
                }
              }}
              className={[
                "cursor-pointer rounded-xl border p-4 transition hover:border-[var(--accent)]/60",
                editandoId === p.id
                  ? "border-[var(--accent)] bg-[var(--card)]"
                  : "border-[var(--border)] bg-[var(--card)]",
              ].join(" ")}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-sm font-semibold text-sky-300">
                    {p.codigo}
                  </span>
                  <span className="ml-2 text-xs text-[var(--muted)]">
                    {p.fecha_plan}
                    {p.hora_carga ? ` · ${formatearHora12(p.hora_carga)}` : ""}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${estadoVisible(p).badge}`}
                  >
                    {estadoVisible(p).label}
                  </span>
                  {/* OPS-4.2e: indicador adicional, no reemplaza el badge de
                      estado real de arriba — mutuamente excluyente con
                      "Pendiente de cierre" por diseño del backend (ver
                      Plan.atrasado). Solo visual: no cambia estado, flujo,
                      llegada, cierre ni asignaciones. */}
                  {p.atrasado ? (
                    <span
                      className="rounded bg-rose-900/50 px-2 py-0.5 text-[11px] font-semibold text-rose-200"
                      title="Superó el regreso estimado y aún no registra llegada."
                    >
                      Atrasado
                    </span>
                  ) : null}
                  <span className="rounded border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--muted)]">
                    {accionVisible(p)}
                  </span>
                </div>
              </div>

              <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <p className="text-[11px] text-[var(--muted)]">Cliente</p>
                  <p>{p.cliente || "—"}</p>
                </div>
                <div>
                  <p className="text-[11px] text-[var(--muted)]">Ruta</p>
                  {origen || destino ? (
                    <p>
                      {origen || "—"} → {destino || "—"}
                      {intermedias > 0 ? (
                        <span className="ml-1 text-[11px] text-[var(--muted)]">
                          (+{intermedias} parada{intermedias > 1 ? "s" : ""})
                        </span>
                      ) : null}
                    </p>
                  ) : (
                    <p className="text-[var(--muted)]">Sin ruta registrada</p>
                  )}
                </div>
                <div>
                  <p className="text-[11px] text-[var(--muted)]">Piloto</p>
                  {pilotosDeVista(p).externo && pilotosDeVista(p).principal ? (
                    // TERCERIZADO: piloto externo (texto). Sin disponibilidad RRHH: nunca "Sin piloto" si el dato externo existe.
                    <p className="text-[12px] break-words" data-piloto-externo>
                      {pilotosDeVista(p).principal}
                      <span className="ml-1 rounded bg-[var(--input)] px-1 py-0.5 text-[10px] text-[var(--muted)]">Tercerizado</span>
                    </p>
                  ) : p.piloto && !pilotosDeVista(p).externo ? (
                    <PersonaEstado
                      nombre={p.piloto}
                      disp={p.pilotoId != null ? dispPorPersonalId.get(p.pilotoId) : undefined}
                      tieneId={p.pilotoId != null}
                      planIdActual={p.id}
                    />
                  ) : (
                    <p className="text-amber-300">Sin piloto</p>
                  )}
                  {p.pilotoExtraNombre ? (
                    <div className="mt-1">
                      <p className="text-[11px] text-[var(--muted)]">Piloto extra</p>
                      <PersonaEstado
                        nombre={p.pilotoExtraNombre}
                        disp={p.pilotoExtraId != null ? dispPorPersonalId.get(p.pilotoExtraId) : undefined}
                        tieneId={p.pilotoExtraId != null}
                        planIdActual={p.id}
                      />
                    </div>
                  ) : null}
                </div>
                <div>
                  <p className="text-[11px] text-[var(--muted)]">Auxiliares</p>
                  {auxiliaresDeVista(p).externo && auxiliaresDeVista(p).nombres.length ? (
                    // TERCERIZADO: auxiliares externos (texto, uno por línea); nunca "Sin auxiliares" si existen.
                    <div className="space-y-0.5" data-auxiliares-externos>
                      {auxiliaresDeVista(p).nombres.map((nombre, i) => (
                        <p key={`${nombre}-${i}`} className="text-[12px] break-words">
                          {nombre}
                          <span className="ml-1 rounded bg-[var(--input)] px-1 py-0.5 text-[10px] text-[var(--muted)]">Tercerizado</span>
                        </p>
                      ))}
                    </div>
                  ) : p.auxiliaresDetalle.length && !auxiliaresDeVista(p).externo ? (
                    <div className="space-y-0.5">
                      {p.auxiliaresDetalle.map((aux) => (
                        <PersonaEstado
                          key={aux.personalId}
                          nombre={aux.nombre}
                          disp={dispPorPersonalId.get(aux.personalId)}
                          tieneId
                          planIdActual={p.id}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-[var(--muted)]">Sin auxiliares</p>
                  )}
                </div>
                  <div>
                    <p className="text-[11px] text-[var(--muted)]">Cuadrilla</p>
                    {(p.cuadrilla ?? []).length ? p.cuadrilla!.map((c, i) => <p key={`${c.empleadoId ?? "externo"}-${i}`} className="text-[12px] break-words">{c.nombre} · {c.tipo === "INTERNO" ? "Interno" : "Externo"}</p>) : <p className="text-[var(--muted)]">Sin cuadrilla</p>}
                  </div>
              </div>

              <div className="mt-3 grid gap-2 border-t border-[var(--border)] pt-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <p className="text-[11px] text-[var(--muted)]">Servicio</p>
                  <p>{p.tipo_traslado || "—"}</p>
                </div>
                {(() => {
                  const regreso = resumenRegreso(
                    { estado: p.estado, regresoEstimado: p.regreso_estimado, regresoReal: p.regreso_real ?? null, cerradoEn: p.cerrado_en, cierreManual: p.cierre_manual },
                    formatearFechaHora12,
                  );
                  return (
                    <>
                      <div>
                        <p className="text-[11px] text-[var(--muted)]">Regreso estimado</p>
                        <p>{regreso.estimado}</p>
                      </div>
                      {regreso.real ? (
                        <div>
                          <p className="text-[11px] text-[var(--muted)]">Regreso real</p>
                          <p>{regreso.real}</p>
                        </div>
                      ) : null}
                      {regreso.cierreAdministrativo ? (
                        <div>
                          <p className="text-[11px] text-[var(--muted)]">Cierre administrativo</p>
                          <p>{regreso.cierreAdministrativo}</p>
                        </div>
                      ) : null}
                      {regreso.notaCierreManual ? (
                        <p className="text-[11px] text-rose-500 sm:col-span-2 lg:col-span-4">{regreso.notaCierreManual}</p>
                      ) : null}
                    </>
                  );
                })()}
                {/* PROGRAMACION-VEHICULO-SOLICITADO — lo solicitado comercialmente (puede diferir de la unidad asignada). */}
                <div>
                  <p className="text-[11px] text-[var(--muted)]">{ETIQUETA_VEHICULO_SOLICITADO}</p>
                  <p>{textoVehiculoSolicitado(p.vehiculo_solicitado_nombre)}</p>
                </div>
                <div>
                  <p className="text-[11px] text-[var(--muted)]">Tarifa comercial</p>
                  <p>
                    {p.tarifa_comercial != null
                      ? `Q${Number(p.tarifa_comercial).toLocaleString("es-GT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : "—"}
                  </p>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-xs text-[var(--muted)]">Unidad:</span>
                {p.placa && estadoUnidad ? (
                  <>
                    <span className="font-mono text-sm font-semibold">
                      {p.placa}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${estadoUnidad.badge}`}
                      title={estadoUnidad.motivo ?? undefined}
                    >
                      {estadoUnidad.label}
                    </span>
                  </>
                ) : (
                  <span className="rounded bg-amber-900/40 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                    Sin unidad
                  </span>
                )}
                {p.tc ? (
                  <>
                    <span className="text-xs text-[var(--muted)]">TC:</span>
                    <span className="font-mono text-sm font-semibold">{p.tc}</span>
                  </>
                ) : null}
                {p.paradasPendientes > 0 ? (
                  <span className="rounded bg-amber-900/40 px-1.5 py-0.5 text-[10px] text-amber-200">
                    {p.paradasPendientes} parada(s) sin evidencia
                  </span>
                ) : null}
              </div>
            </div>
            {/* TMS-PROGRAMACION-EDICION-INLINE-1 — el editor se dibuja INMEDIATAMENTE debajo de esta misma
                tarjeta (nunca arriba del tablero): empuja las tarjetas siguientes hacia abajo, sin tocar el
                scroll. `editandoId` sigue siendo un único valor (nunca un Set), así que como mucho un editor
                queda abierto a la vez — al abrir otro, este se desmonta solo (la condición deja de cumplirse)
                y el nuevo se monta fresco por su propio `key={p.id}`, sin arrastrar estado entre viajes. */}
            {editandoId === p.id && planEditando ? (
              <div className="pl-1">
                <PlanForm
                  key={p.id}
                  slug={slug}
                  hoy={hoy}
                  plan={planEditando}
                  onSaved={(info) => void alGuardar(info)}
                  onCancel={cerrarFormulario}
                />
              </div>
            ) : null}
            </Fragment>
          );
        })}

        {!visibles.length && !loading ? (
          <p className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-4 py-8 text-center text-sm text-[var(--muted)]">
            No hay viajes programados con este filtro.
          </p>
        ) : null}
        {loading && !planes.length ? (
          <p className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-4 py-8 text-center text-sm text-[var(--muted)]">
            Cargando programación…
          </p>
        ) : null}
      </div>
    </div>
  );
}
