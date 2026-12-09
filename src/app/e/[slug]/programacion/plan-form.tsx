"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ClienteSearch } from "@/components/tms/cliente-search";
import { PlacaSelect, type VehiculoOpt } from "@/components/tms/placa-select";
import { PilotoSelect, type OcupacionRecurso } from "@/components/tms/piloto-select";
import { MSG_PERSONA_DUPLICADA, hayPersonaDuplicada } from "@/lib/tms/piloto-extra-comun";
import { payloadTipoViaje, precargaTipoViajeDesdePlan } from "@/lib/tms/plan-form-tercerizado";
import {
  agruparViaticosPorRol, derivarFilasViaticos, derivarPreviewViaticosEdicion, empleadosPersistidos, tituloGrupoPilotos,
  type EstadoFormularioPersonal,
} from "@/lib/tms/plan-form-viaticos";
import { RutaSelect, type RutaOpt } from "@/components/tms/ruta-select";
import { AuxiliaresSelect } from "@/components/tms/auxiliares-select";
import { CuadrillaSelect } from "@/components/tms/cuadrilla-select";
import { cuadrillaPayload, type IntegranteCuadrilla } from "@/lib/tms/cuadrilla-contrato";
import { Hora12Input } from "@/components/tms/hora-input-12h";
import { FechaHora12Input } from "@/components/tms/fecha-hora-12h-input";
import { formatearHora12 } from "@/lib/tms/hora-formato";
import { horaCorta } from "@/lib/rrhh/dates";
import ViaticosPanel from "@/components/tms/viaticos-panel";
import { resumenFondosViaje } from "@/lib/tms/plan-fondos-resumen";
import OtrosFondosViaje, { errorOtrosFondos, otrosFondosParaEnviar, type CatalogoOtrosFondos, type OtroFondoForm } from "./otros-fondos-viaje";
import type { Plan } from "./programacion-client";
import NotificarPersonal from "./notificar-personal";
import { useEmpresaSession } from "@/lib/empresa-session";
import { tienePermiso } from "@/lib/permisos-shared";
import { normalizarPlaca } from "@/lib/flota/placa";
import { aplicarDefaultsRutaSinSobrescribir } from "@/lib/tms/ruta-defaults";
import { filtrarElegibles, type HabilitacionOp } from "@/lib/tms/personal-elegibilidad";
import {
  AYUDA_VEHICULO_SOLICITADO,
  cambioVehiculoSolicitado,
  exigeVehiculoSolicitadoAlEditar,
  ETIQUETA_VEHICULO_SOLICITADO,
  ETIQUETA_VEHICULO_SOLICITADO_LARGA,
  MSG_VEHICULO_SOLICITADO_OBLIGATORIO,
  opcionesVehiculoSolicitado,
  textoVehiculoSolicitado,
  type VehiculoSolicitadoOpcion,
} from "@/lib/tms/vehiculo-solicitado";
import {
  cambioHoraCarga,
  cambioParadas,
  cambioTextoSnapshot,
  debeAplicarRuta,
  descripcionReporteInicial,
  paradasFormularioDesdePlan,
  plantillaDesdeRuta,
  horaCargaInicial,
  errorHoraCargaFaltante,
  esAsignacionInicial,
  estadoTarifaCierre,
  auxiliaresParaResumenCierre,
  mostrarAvisoEnRutaBloqueado,
  motivoCambioEfectivo,
  MOTIVO_ASIGNACION_INICIAL,
  MOTIVO_SIN_SELECCIONAR,
} from "@/lib/tms/plan-form-cambios";
import { estadoTrasCarga, MSG_CATALOGOS_CARGANDO, MSG_CATALOGOS_ERROR, puedeGuardarConCatalogos, type EstadoCatalogos } from "@/lib/tms/plan-form-catalogos";
import { descargaDeParadas } from "@/lib/tms/plan-lugares";
import { ErroresFormulario } from "@/components/errores-formulario";
import { leerErroresRespuesta, remapearLineas, type ErrorFormulario } from "@/lib/validacion-formulario";

/**
 * Formulario propio de Programación para crear/editar un viaje — reutiliza
 * los MISMOS componentes pequeños (ClienteSearch, PlacaSelect, PilotoSelect,
 * ViaticosPanel) y los MISMOS endpoints (POST/PATCH /tms/planes, GET /tms/
 * catalogos, GET /rrhh/personal-ops, GET /tms/viaticos-config vía
 * ViaticosPanel) que ya usa src/app/e/[slug]/tms/page.tsx — sin tocar ese
 * archivo. No hay modelo, tabla ni endpoint nuevo: es la misma "plomería"
 * de formulario, en una pantalla distinta.
 *
 * Modo creación: sin `plan`. Modo edición: con `plan` (el objeto que ya
 * entrega GET /tms/planes, incluido en el tablero de Programación).
 */

type ParadaForm = {
  lugarNombre: string;
  tipo: "Carga" | "Descarga" | "Entrega";
  requiereEvidencia: boolean;
  /** VIAT-1: ubicación guardada del cliente de la que salió esta parada (si se eligió del catálogo). */
  clienteUbicacionId?: number | null;
  /**
   * OPS-3.2d: id real (tms_plan_paradas.id) cuando la fila viene de un
   * plan ya guardado — se conserva desde la carga inicial y se reenvía
   * tal cual al guardar, para que el backend la actualice IN-PLACE (sin
   * romper evidencias ya asociadas). Una fila agregada por el usuario en
   * este formulario, o generada al aplicar una ruta, no tiene id — el
   * backend la trata como nueva.
   */
  id?: number;
};

type TipoUbicacion = "CARGA" | "ENTREGA" | "AMBOS";

type UbicacionCliente = {
  id: number;
  nombre: string;
  direccion: string | null;
  municipio: string | null;
  departamento: string | null;
  referencia: string | null;
  tipo: TipoUbicacion;
};

type EmpOps = {
  id: number;
  codigo: string;
  nombre: string;
  puesto?: string;
  categoriaOps: string;
  /** TMS-PROGRAMACION-HABILITACIONES-1 — habilitaciones operativas ACTIVAS del empleado (aditivo, personal-ops/route.ts). */
  habilitacionesOps?: HabilitacionOp[];
};

/** Mejora Programación (contacto) — mismo shape que devuelve GET /tms/clientes/[clienteId]/contactos. */
type ContactoCliente = {
  id: number;
  nombre: string;
  cargo: string | null;
  telefono: string | null;
};

/** Mejora Programación (Opción A) — mismo shape que devuelve GET /tms/viaticos-config. */
type ViaticoConfigOpt = {
  puesto: string;
  montoDefecto: number;
};

/** Una fila de la sección "Viáticos del viaje" en modo creación (derivada de piloto/auxiliares — nunca un estado aparte que se pueda desincronizar). */
type FilaViaticoCreacion = {
  key: string;
  nombre: string;
  rol: "Piloto" | "Auxiliar";
  /** empleadoId (RRHH) — null si es un nombre libre (sin vínculo RRHH, no se puede enviar override todavía). */
  empleadoId: number | null;
  sugerido: number;
};

type ClienteCat = {
  id: number;
  nombre: string;
  codigo?: string | null;
  nit?: string | null;
  telefono?: string | null;
  estado?: string | null;
};

// Mismo criterio que planes/route.ts (ESTADOS_SOLO_NOTAS / ESTADOS_BLOQUEADOS)
// — solo para avisar en la UI; el servidor es quien realmente lo hace cumplir.
// OPS-1: "Descargado" (operación finalizada, pendiente de cierre) ya NO
// bloquea edición — Operaciones debe poder corregir antes de cerrar.
const ESTADOS_SOLO_NOTAS = new Set(["En ruta"]);
const ESTADOS_BLOQUEADOS = new Set(["Cerrado", "Cancelado"]);

/**
 * PROGRAMACION-CAMBIO-SENSIBLE-FALSO-POSITIVO-1 — identidad estable de un
 * piloto/auxiliar para decidir si `cambioSensible` debe exigir motivo.
 *
 * Causa del falso positivo original: `auxOriginalTxt` comparaba los
 * NOMBRES crudos guardados en `plan.auxiliares`, mientras que
 * `auxActualesTxt` los reconstruía volviendo a buscar cada
 * `auxiliarEmpleadoIds` en el catálogo RRHH (`auxiliares.find(...).nombre`)
 * — dos fuentes de texto DISTINTAS para la misma persona. Si el nombre
 * guardado en el plan difiere en mayúsculas/acentos/espacios del nombre
 * actual en RRHH (algo común y sin relación con haber cambiado de
 * auxiliar), o si el catálogo todavía no había terminado de cargar
 * (precarga async), la comparación de texto fallaba aunque el usuario no
 * hubiera tocado personal — bloqueando Guardar incluso al editar solo
 * `tarifa_comercial`.
 *
 * Corrección: comparar por `empleadoId` (identidad real, estable, ajena al
 * catálogo) cuando ambos lados lo tienen; solo cae a comparar nombre
 * NORMALIZADO (trim + minúsculas + espacios colapsados) cuando alguno de
 * los dos es un nombre libre/legado sin vínculo RRHH.
 */
export type IdentidadPersonal = { empleadoId: number | null; nombre: string };

function normalizarNombrePersonal(nombre: string): string {
  return nombre.trim().toLowerCase().replace(/\s+/g, " ");
}

function personalVacio(p: IdentidadPersonal | null): boolean {
  return !p || (p.empleadoId == null && !p.nombre.trim());
}

/** true SOLO si la identidad realmente cambió (piloto). */
export function identidadPersonalCambio(
  original: IdentidadPersonal | null,
  actual: IdentidadPersonal | null,
): boolean {
  const origVacio = personalVacio(original);
  const actVacio = personalVacio(actual);
  if (origVacio && actVacio) return false;
  if (origVacio !== actVacio) return true;
  if (original!.empleadoId != null && actual!.empleadoId != null) {
    return original!.empleadoId !== actual!.empleadoId;
  }
  return normalizarNombrePersonal(original!.nombre) !== normalizarNombrePersonal(actual!.nombre);
}

/**
 * true SOLO si el CONJUNTO de auxiliares realmente cambió — el orden no
 * importa (se compara como conjunto, no como lista). Cada auxiliar se
 * identifica por `empleadoId` cuando existe; por nombre normalizado si es
 * libre/legado. Soporta tamaños de lista distintos como cambio directo.
 */
export function auxiliaresCambio(
  originales: IdentidadPersonal[],
  actuales: IdentidadPersonal[],
): boolean {
  if (originales.length !== actuales.length) return true;
  const clave = (p: IdentidadPersonal) =>
    p.empleadoId != null ? `id:${p.empleadoId}` : `nombre:${normalizarNombrePersonal(p.nombre)}`;
  const a = originales.map(clave).sort();
  const b = actuales.map(clave).sort();
  return a.some((v, i) => v !== b[i]);
}

/** Snapshot mínimo (piloto/unidad/auxiliares) que decide `cambioSensible` — original (plan) o actual (form), misma forma para poder comparar. */
export type SnapshotPersonalUnidad = {
  piloto: IdentidadPersonal;
  /** Piloto EXTRA (opcional): asignarlo, cambiarlo o quitarlo también es un cambio sensible. */
  pilotoExtra?: IdentidadPersonal | null;
  placa: string;
  auxiliares: IdentidadPersonal[];
};

/**
 * Composición ÚNICA de la regla "cambioSensible": true solo si realmente
 * cambió piloto, unidad (placa) o el conjunto de auxiliares — nunca por
 * tarifa/referencia/paradas/notas/regreso_estimado/otros campos no
 * sensibles (esos ni siquiera entran a esta función). Extraída como
 * función pura para poder probarla directo, sin depender de renderizar el
 * formulario completo.
 */
export function calcularCambioSensible(
  original: SnapshotPersonalUnidad,
  actual: SnapshotPersonalUnidad,
): boolean {
  return (
    identidadPersonalCambio(original.piloto, actual.piloto) ||
    identidadPersonalCambio(original.pilotoExtra ?? null, actual.pilotoExtra ?? null) ||
    normalizarPlaca(actual.placa) !== normalizarPlaca(original.placa) ||
    auxiliaresCambio(original.auxiliares, actual.auxiliares)
  );
}

/**
 * PROGRAMACION-CAMBIO-SENSIBLE-FALSO-POSITIVO-1 (ajuste pre-merge) —
 * campos "sensibles" (piloto/unidad/auxiliares) del PATCH a
 * /tms/planes.
 *
 * El backend (planes/route.ts) NO se modifica ni se debilita: sigue
 * exigiendo motivoCambio por PRESENCIA de pilotoNombre/placa/
 * auxiliarEmpleadoIds/auxiliarNombres en el request (protección
 * intencional, "nunca dejar pasar un cambio real sin motivo
 * registrado"). El defecto de punta a punta estaba aquí, en el cliente:
 * este formulario reenviaba esos 4 campos con su valor ACTUAL en
 * CUALQUIER PATCH (aun sin haber cambiado), lo que disparaba esa
 * protección del backend incluso al editar solo tarifa/notas/paradas.
 *
 * Corrección: solo se incluyen los 4 campos (+ motivoCambio) cuando
 * `cambioSensible` es real. Si no hay cambio sensible real, los 4 se
 * omiten (`undefined`, nunca se reenvía "el mismo valor de antes") y
 * motivoCambio tampoco se envía — el backend entonces no ve ninguno de
 * los campos y no exige motivo. Cuando SÍ hay un cambio sensible real,
 * se mantiene el comportamiento actual: se reenvía el conjunto completo
 * piloto/unidad/auxiliares junto con motivoCambio (no se intenta enviar
 * solo el campo individual que cambió).
 */
export type CamposSensiblesPatch = {
  pilotoNombre: string | undefined;
  /** Piloto extra: número = asignarlo/cambiarlo, null = quitarlo, undefined = no tocarlo (solo se envía si REALMENTE cambió). */
  pilotoExtraEmpleadoId: number | null | undefined;
  placa: string | undefined;
  auxiliarEmpleadoIds: number[] | undefined;
  auxiliarNombres: string[] | undefined;
  motivoCambio: string | undefined;
};

export function camposSensiblesPatch(input: {
  bloqueadoParaPreCierre: boolean;
  cambioSensible: boolean;
  pilotoNombre: string;
  placa: string;
  auxiliarEmpleadoIds: number[];
  auxiliarNombres: string[];
  motivoCambioFinal: string;
  /** El piloto extra realmente cambió (asignado / cambiado / quitado) y su empleado actual (null si no hay). */
  pilotoExtraCambio?: boolean;
  pilotoExtraEmpleadoId?: number | null;
}): CamposSensiblesPatch {
  // Mismo criterio que ya regía piloto/placa/auxiliares: pre-cierre
  // ("En ruta" sin llegada) sigue bloqueando estos campos por completo,
  // sin importar cambioSensible.
  const enviarCambioRecursos = !input.bloqueadoParaPreCierre && input.cambioSensible;
  return {
    pilotoNombre: enviarCambioRecursos ? input.pilotoNombre.trim() || undefined : undefined,
    pilotoExtraEmpleadoId: enviarCambioRecursos && input.pilotoExtraCambio ? input.pilotoExtraEmpleadoId ?? null : undefined,
    placa: enviarCambioRecursos ? input.placa.trim() || undefined : undefined,
    auxiliarEmpleadoIds: enviarCambioRecursos ? input.auxiliarEmpleadoIds : undefined,
    auxiliarNombres: enviarCambioRecursos ? input.auxiliarNombres : undefined,
    // motivoCambio no depende de bloqueadoParaPreCierre (nunca lo hizo):
    // si hay cambio sensible real, va motivo; si no, nunca se envía.
    motivoCambio: input.cambioSensible ? input.motivoCambioFinal : undefined,
  };
}

const inputCls =
  "rounded border border-[var(--border)] bg-[var(--input)] px-2 py-1.5 text-sm";

export default function PlanForm({
  slug,
  hoy,
  fechaSugerida,
  plan,
  onSaved,
  onCancel,
}: {
  slug: string;
  /**
   * Fecha "hoy" en America/Guatemala (hoyLocal(), calculada server-side en
   * page.tsx y bajada por props hasta aquí) — NUNCA new Date().toISOString(),
   * que es UTC y en horas de la tarde/noche en Guatemala ya cae en el día
   * siguiente. Bug corregido: un viaje creado sin tocar la fecha quedaba con
   * fecha_plan = mañana (UTC) mientras el tablero, filtrado por "Hoy",
   * mostraba el día real en Guatemala — el viaje existía pero nunca
   * aparecía bajo ese filtro.
   */
  hoy: string;
  /**
   * VIAT-4 (punto 5) — fecha por defecto al CREAR un viaje nuevo, coherente
   * con la vista actual (Hoy/Mañana/Semana) de Programación en vez de
   * siempre "hoy". Si no se pasa, cae a `hoy` (mismo comportamiento previo).
   */
  fechaSugerida?: string;
  /** FONDOS DIARIOS — el listado de Programación añade la empresa requirente del viaje (null/ausente = sin empresa requirente). */
  plan?: (Plan & {
    entidad_requirente_id?: number | null; entidad_requirente_nombre?: string | null;
    /** Fase 3 — otros fondos del viaje (con `bloqueado` = ya en una solicitud autorizada). */
    otros_fondos?: { id: number; categoria: string; monto: number; descripcion: string | null; empleadoId: number; metodoPago: string | null; cuenta: string | null; bloqueado: boolean }[];
  }) | null;
  /**
   * OPERACIONES-UX-PLANES-SIMPLIFICADO-1: `cerrado` = true SOLO cuando el
   * guardado fue un cierre de viaje (confirmarCierre) — Programación lo usa
   * para redirigir a Planes / Viajes en vez de quedarse en el plan cerrado.
   */
  onSaved: (info: { id: number; fechaPlan: string; cerrado?: boolean }) => void;
  onCancel?: () => void;
}) {
  const esEdicion = plan != null;

  const [clientesCat, setClientesCat] = useState<ClienteCat[]>([]);
  // PROGRAMACION-VEHICULO-SOLICITADO — perfiles activos de costeo (Cotizaciones) de la empresa, vía GET /tms/catalogos.
  const [vehiculosSolicitables, setVehiculosSolicitables] = useState<VehiculoSolicitadoOpcion[]>([]);
  // FONDOS DIARIOS — empresas requirentes (KT / Mónaco); el selector solo aparece si la migración está aplicada (GET /tms/catalogos).
  const [fondosDiarios, setFondosDiarios] = useState(false);
  const [entidadesRequirentes, setEntidadesRequirentes] = useState<{ id: number; nombre: string }[]>([]);
  // FONDOS DIARIOS Fase 3 — «Otros fondos del viaje»: catálogo (null = migración no aplicada, la sección no existe) y lista editable.
  const [otrosCatalogo, setOtrosCatalogo] = useState<CatalogoOtrosFondos | null>(null);
  const otrosInicial: OtroFondoForm[] = (plan?.otros_fondos ?? []).map((o) => ({ id: o.id, categoria: o.categoria, monto: String(o.monto), descripcion: o.descripcion ?? "", empleadoId: String(o.empleadoId), metodoPago: o.metodoPago ?? "", cuenta: o.cuenta ?? "", bloqueado: o.bloqueado }));
  const [otrosFondos, setOtrosFondos] = useState<OtroFondoForm[]>(otrosInicial);
  const [pilotos, setPilotos] = useState<(EmpOps & { habilitacionEstado: "HABILITADO" | "CAPACITACION" | null })[]>([]);
  const [auxiliares, setAuxiliares] = useState<(EmpOps & { habilitacionEstado: "HABILITADO" | "CAPACITACION" | null })[]>([]);
  const [empleadosCuadrilla, setEmpleadosCuadrilla] = useState<EmpOps[]>([]);
  const [cuadrilla, setCuadrilla] = useState<IntegranteCuadrilla[]>(plan?.cuadrilla ?? []);
  const cuadrillaCambio = esEdicion && JSON.stringify(cuadrillaPayload(cuadrilla)) !== JSON.stringify(cuadrillaPayload(plan?.cuadrilla ?? []));
  // Mejora Programación (Opción A) — configuración de montos sugeridos
  // (tms_viaticos_config, misma que ya usa ViaticosConfigPanel en TMS) y
  // los montos que el usuario ajusta ANTES del primer guardado, keyed por
  // FilaViaticoCreacion.key. Solo aplica en modo creación — en edición
  // sigue mandando ViaticosPanel (ya existente).
  const [viaticosConfig, setViaticosConfig] = useState<ViaticoConfigOpt[]>([]);
  const [viaticosMontos, setViaticosMontos] = useState<Record<string, string>>({});
  // PROGRAMACION-DISPONIBILIDAD-BUSCADORES-1: `todosVehiculos` reemplaza el
  // antiguo `vehiculosDisponibles` (que llegaba YA filtrado a solo
  // puedeEnviar) — ahora PlacaSelect recibe TODAS las unidades y decide
  // cómo mostrarlas (disponible / taller / en ruta / asignada a otro plan),
  // nunca las oculta en silencio (ver sección 9 del ticket).
  const [todosVehiculos, setTodosVehiculos] = useState<VehiculoOpt[]>([]);
  const [resumenFlota, setResumenFlota] = useState({ disponibles: 0, enTaller: 0, enRuta: 0 });
  // empleadoId -> ocupación diaria (piloto/auxiliar) y placa -> ocupación
  // diaria (unidad); la respuesta se asocia a su fecha para no mostrar
  // ocupaciones obsoletas mientras llega la siguiente consulta.
  const [ocupacionDia, setOcupacionDia] = useState<{
    /** A2.2: clave de la ventana consultada (fecha|hora|regreso) — evita mostrar ocupación de una ventana anterior. */
    fecha: string; personal: Record<number, OcupacionRecurso>; unidades: Record<string, OcupacionRecurso>;
    // PROGRAMACION-TC-CAJA-REMOLQUE-1: placa (mayúsculas) del TC -> plan que lo ocupa ese día.
    tcs: Record<string, OcupacionRecurso>;
  }>({ fecha: "", personal: {}, unidades: {}, tcs: {} });
  // RUTAS-TARIFARIO-MULTIPLE-UNIDAD-RECURRENTE-1 (§2) — tarifas ACTIVAS de
  // la ruta elegida (del catálogo tms_ruta_tarifas). Se cargan al elegir
  // la ruta y al montar el formulario en edición (si el viaje ya tiene
  // ruta). Al guardar solo se manda el id; el backend snapshotea.
  const [tarifasRuta, setTarifasRuta] = useState<
    { id: number; nombre: string; monto: number; moneda: string; predeterminada: boolean }[]
  >([]);

  // Precarga de piloto/auxiliares del plan (edición): se resuelve por
  // NOMBRE contra el roster de RRHH ya cargado — mismo criterio ya
  // usado en tms/page.tsx (seleccionarPlan()), no se inventa un cruce nuevo.
  // PROGRAMACION-PARADAS-FUENTE — lo guardado como «lugar de descarga» solo se muestra aparte si difiere de la 1.ª descarga.
  const descripcionInicialReporte = descripcionReporteInicial(plan?.lugar_descarga_historico, plan?.paradas);
  const [form, setForm] = useState({
    codigo: plan?.codigo ?? "",
    fechaPlan: plan?.fecha_plan ?? fechaSugerida ?? hoy,
    // PS-H12A: un viaje existente SIN hora guardada queda vacío (antes se inventaba 08:00 y el PATCH la persistía); un viaje nuevo conserva la sugerencia histórica.
    horaCarga: horaCargaInicial(plan),
    // BUGFIX-PROGRAMACION-CLIENTE-1 — precarga DIRECTA del id persistido (GET ya lo expone en `clienteId`, aditivo
    // junto al nombre `cliente`), nunca por coincidencia de nombre (ver el efecto de fallback más abajo, que solo
    // actúa si por algún motivo clienteId no vino en el payload).
    clienteId: plan?.clienteId ?? 0,
    clienteNombre: plan?.cliente ?? "",
    placa: plan?.placa ?? "",
    pilotoEmpleadoId: 0,
    pilotoNombre: plan?.piloto ?? "",
    // PILOTO EXTRA (máximo 1, solo Propio): el bloque solo se muestra si el viaje ya lo tiene o si se pulsa "+ Agregar piloto extra".
    mostrarPilotoExtra: Boolean(plan?.pilotoExtraNombre),
    pilotoExtraEmpleadoId: plan?.pilotoExtraEmpleadoId ?? 0,
    pilotoExtraNombre: plan?.pilotoExtraNombre ?? "",
    auxiliarEmpleadoIds: [] as number[],
    auxiliarNombres: [] as string[],
    tipoTraslado: plan?.tipo_traslado ?? "",
    regresoEstimado: plan?.regreso_estimado?.slice(0, 16) ?? "",
    tarifaComercial: plan?.tarifa_comercial != null ? String(plan.tarifa_comercial) : "",
    // RUTAS-TARIFARIO-MULTIPLE-UNIDAD-RECURRENTE-1 (§2) — opción de tarifa
    // del catálogo elegida para este viaje (0 = ninguna / monto manual).
    tarifaId: plan?.tarifa_id ?? 0,
    // PROGRAMACION-VEHICULO-SOLICITADO — 0 = sin dato. Independiente de la unidad y de la tarifa: cambiar uno no toca el otro.
    vehiculoSolicitadoPerfilId: plan?.vehiculo_solicitado_perfil_id ?? 0,
    // FONDOS DIARIOS — 0 = sin empresa requirente (no genera solicitud de fondos).
    entidadRequirenteId: plan?.entidad_requirente_id ?? 0,
    // VIAT-4/VIAT-4b: fotografía histórica de qué ruta maestra se usó —
    // se recalcula al elegir otra ruta; no bloquea guardar el viaje sin
    // ruta (código/ruta sigue siendo opcional). lugarDescargaHistorico y
    // contacto*Historico son la COPIA congelada en este momento — si la
    // ruta o el contacto del cliente cambian después, este viaje ya
    // guardado no se ve afectado (corrección VIAT-4b: antes el contacto
    // se mostraba "en vivo" sin copiarse; ahora sí se copia).
    rutaId: plan?.ruta_id ?? 0,
    rutaCodigo: plan?.ruta_codigo_historico ?? "",
    // PROGRAMACION-PARADAS-FUENTE — aquí solo vive la «descripción distinta en el reporte»; el destino normal sale de las paradas.
    lugarDescargaHistorico: descripcionInicialReporte,
    contactoNombreHistorico: plan?.contacto_nombre_historico ?? "",
    contactoCargoHistorico: plan?.contacto_cargo_historico ?? "",
    contactoTelefonoHistorico: plan?.contacto_telefono_historico ?? "",
    estado: plan?.estado ?? "Programado",
    // PROGRAMACION-VIAJES-TERCERIZADOS-1 — 'Propio' por defecto (compatibilidad
    // con el flujo de siempre). auxiliaresExternosTexto: un nombre por línea,
    // igual criterio que notas/condicionesAdicionales en otros formularios.
    // (helper puro plan-form-tercerizado.ts: piloto/auxiliares/unidad/descripción/transportista/TC externo/costo, con los saltos de línea
    // de los auxiliares externos)
    ...precargaTipoViajeDesdePlan(plan),
    // PROGRAMACION-TC-CAJA-REMOLQUE-1 — TC del viaje. tcPlaca (Propio, del
    // catálogo interno de TC) y tcExternoPlaca (Tercerizado, texto libre) son
    // campos distintos: un id/placa interno nunca se mezcla con un snapshot externo.
    tcPlaca: plan?.tipo_viaje === "Tercerizado" ? "" : (plan?.tc ?? ""),
  });
  const ventanaDisponibilidad = `${form.fechaPlan}|${form.horaCarga}|${form.regresoEstimado}`;
  const ocupacionPersonal = ocupacionDia.fecha === ventanaDisponibilidad ? ocupacionDia.personal : {};
  const ocupacionUnidades = ocupacionDia.fecha === ventanaDisponibilidad ? ocupacionDia.unidades : {};
  const ocupacionTcs = ocupacionDia.fecha === ventanaDisponibilidad ? ocupacionDia.tcs : {};
  // PROGRAMACION-TC-CAJA-REMOLQUE-1: Unidad y TC son recursos distintos con
  // selectores distintos — el TC nunca aparece como Unidad ni al revés.
  const unidadesOpciones = todosVehiculos.filter((v) => v.tipoUnidad !== "TC");
  const tcOpciones = todosVehiculos.filter((v) => v.tipoUnidad === "TC");
  // OPS-3.2d: se conserva el id real de cada parada (el backend la actualiza IN-PLACE, sin romper evidencias).
  // PROGRAMACION-PERSISTENCIA: al abrir un viaje se muestran SUS paradas, nunca las de la ruta maestra.
  const [paradasForm, setParadasForm] = useState<ParadaForm[]>(paradasFormularioDesdePlan(plan?.paradas));
  // Opción colapsada «descripción distinta en el reporte»: abierta solo si el viaje ya la tiene o la ruta la aportó.
  const [descReporteAbierta, setDescReporteAbierta] = useState(descripcionInicialReporte !== "");
  const [saving, setSaving] = useState(false);
  // Mejora Programación (punto 20) — ViaticosPanel solo refetch en su
  // propio mount ([slug, planId]); como este formulario NO se desmonta
  // entre guardados del mismo plan (mismo id), un cambio de piloto/
  // auxiliares no se reflejaba visualmente hasta recargar la página.
  // Forzamos un remount limpio del panel tras cada guardado exitoso vía
  // `key` — así siempre refleja lo que sincronizarViaticosPlan acaba de
  // dejar en BD, sin tocar ViaticosPanel.
  const [viaticosVersion, setViaticosVersion] = useState(0);
  /** Resumen visual: montos de los viáticos ya guardados (los que reporta el panel, tal como se editan). */
  const [montosViaticosGuardados, setMontosViaticosGuardados] = useState<number[]>([]);
  // OPS-1 — cierre administrativo (Descargado -> Cerrado). Solo botón +
  // confirmación explícita; la autoridad real es el permiso
  // `viajes_cerrar:editar` que valida el endpoint (esto es únicamente UX,
  // igual que puedeAutorizar en el panel de viáticos — nunca seguridad).
  const { permisos } = useEmpresaSession();
  const puedeCerrarViaje = tienePermiso(permisos, "viajes_cerrar", "editar");
  // PORTAL-HARDENING-2 (corrección final PR #107): la autoridad real la
  // valida el endpoint (programacion:editar O tms:editar) — esto es
  // únicamente UX, igual que puedeCerrarViaje arriba.
  const puedeVincularViaje = tienePermiso(permisos, "programacion", "editar") || tienePermiso(permisos, "tms", "editar");
  const [confirmandoCierre, setConfirmandoCierre] = useState(false);
  const [cerrando, setCerrando] = useState(false);
  const [errorCierre, setErrorCierre] = useState("");

  // OPS-AJUSTES — motivo obligatorio (sección 3) para piloto/unidad/
  // auxiliares. Preset + texto libre adicional; el backend vuelve a
  // exigirlo (nunca confiar solo en esta validación de UX).
  const MOTIVOS_PRESET = [
    "Piloto indispuesto", "Unidad con falla", "Reasignación operativa",
    "Cambio solicitado por cliente", "Otro",
  ] as const;
  // API-16 H16: sin motivo preseleccionado. Una asignación inicial (plan sin recursos) se registra como «Asignación inicial».
  const [motivoPreset, setMotivoPreset] = useState<string>(MOTIVO_SIN_SELECCIONAR);
  const [motivoTexto, setMotivoTexto] = useState("");
  const asignacionInicial = esAsignacionInicial(plan);
  const motivoCambioFinal = motivoCambioEfectivo(motivoPreset, motivoTexto, asignacionInicial);

  // OPS-AJUSTES (sección 7) — "Cancelar viaje" como acción explícita con
  // confirmación, reutilizando la MISMA transición ya soportada por el
  // backend (estado: "Cancelado", accion "cancelar_ruta" en la
  // auditoría) — no se crea un flujo nuevo, solo se retira del dropdown
  // libre y se envuelve en un botón + confirmación dedicados.
  const [confirmandoCancelar, setConfirmandoCancelar] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [errorCancelar, setErrorCancelar] = useState("");
  const [marcandoCargado, setMarcandoCargado] = useState(false);

  // OPS-AJUSTES (sección 4-5) — "Bitácora del viaje": reutiliza la
  // auditoría ya existente (GET /tms/planes/[id]/bitacora), sin sistema
  // paralelo.
  const [bitacora, setBitacora] = useState<
    { id: number; usuario: string | null; accion: string; detalle: string | null; creadoEn: string }[]
  >([]);
  const [cargandoBitacora, setCargandoBitacora] = useState(false);
  const [mostrarBitacora, setMostrarBitacora] = useState(false);

  // PORTAL-HARDENING-2 (corrección final PR #107) — "Vincular viaje
  // técnico": herramienta administrativa para los casos en que el
  // auto-vínculo estricto del Portal no encontró coincidencia segura.
  // Solo lista candidatos REALES (mismo piloto/unidad/fecha, sin plan_id)
  // — nunca texto libre de IDs.
  const [mostrarVinculo, setMostrarVinculo] = useState(false);
  const [cargandoVinculo, setCargandoVinculo] = useState(false);
  const [candidatosVinculo, setCandidatosVinculo] = useState<
    { viajeId: number; horaSalida: string; placa: string }[] | null
  >(null);
  const [vinculando, setVinculando] = useState<number | null>(null);
  const [errorVinculo, setErrorVinculo] = useState("");
  const [confirmandoVinculo, setConfirmandoVinculo] = useState<number | null>(null);

  // VIAT-1: ubicaciones guardadas del cliente seleccionado, para armar
  // paradas rápido en vez de escribir la dirección cada vez.
  const [ubicacionesCliente, setUbicacionesCliente] = useState<UbicacionCliente[]>([]);
  // Mejora Programación — contactos activos del cliente seleccionado
  // (tms_cliente_contactos vía GET /tms/clientes/[clienteId]/contactos).
  // El teléfono SIEMPRE sale de aquí (o del contacto de la ruta elegida) —
  // Programación nunca guarda un teléfono "maestro" propio.
  const [contactosCliente, setContactosCliente] = useState<ContactoCliente[]>([]);
  const [contactoClienteIdSeleccionado, setContactoClienteIdSeleccionado] = useState<number | null>(null);
  const [nuevaUbicacion, setNuevaUbicacion] = useState({ nombre: "", direccion: "" });
  const [mostrarNuevaUbicacion, setMostrarNuevaUbicacion] = useState(false);
  const [guardandoUbicacion, setGuardandoUbicacion] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  // Errores de validación estructurados del servidor ("Parada 2 — Lugar: es obligatorio.").
  const [errores, setErrores] = useState<ErrorFormulario[]>([]);
  // VEHÍCULO SOLICITADO OBLIGATORIO — error junto al campo (cliente) y foco; el servidor lo vuelve a exigir.
  const [errorVehiculo, setErrorVehiculo] = useState("");
  const vehiculoRef = useRef<HTMLSelectElement | null>(null);
  // PROGRAMACION-RECHAZADO-AVISO-1 — informativo, NUNCA bloquea: si al
  // guardar se detecta que alguna persona (re)asignada ya tiene un
  // viático RECHAZADO para ESTE MISMO plan, se muestra aparte (no dentro
  // del banner verde de éxito, que confundiría "advertencia" con
  // "resultado exitoso") — ver advertencias tipo "viatico_rechazado_
  // mismo_plan" devueltas por PATCH /tms/planes.
  const [avisosRechazoPlan, setAvisosRechazoPlan] = useState<string[]>([]);

  // PS-H12B: mientras las consultas de catálogos no terminan, las listas vacías son PROVISIONALES: no se muestran como «0 unidades / Sin pilotos / Sin coincidencia» ni se permite guardar.
  const [estadoCatalogos, setEstadoCatalogos] = useState<EstadoCatalogos>("cargando");
  const catalogosCargando = estadoCatalogos === "cargando";

  const cargarCatalogos = useCallback(async () => {
    const [resPlanes, cat, ops, viaticosCfg] = await Promise.all([
      fetch(`/api/empresas/${slug}/tms/planes`),
      fetch(`/api/empresas/${slug}/tms/catalogos`),
      fetch(`/api/empresas/${slug}/rrhh/personal-ops?tipo=all`),
      fetch(`/api/empresas/${slug}/tms/viaticos-config`),
    ]);
    if (resPlanes.ok) {
      const data = await resPlanes.json();
      const vd =
        (data.vehiculosDisponibles as VehiculoOpt[] | undefined) ??
        ((data.placasFlota as string[] | undefined) ?? []).map((p) => ({ placa: p }));
      // PROGRAMACION-DISPONIBILIDAD-BUSCADORES-1: `estadoVehiculos` trae
      // TODAS las unidades (taller/en ruta/inactivas incluidas), ya con
      // marca/modelo/compartido — PlacaSelect decide cómo mostrar cada una
      // (ver sección 9 del ticket). Sin fila -> sin unidades (mismo caso
      // vacío que antes tenía vehiculosDisponibles).
      setTodosVehiculos(
        ((data.estadoVehiculos as VehiculoOpt[] | undefined) ?? []).map((v) => ({
          id: v.id,
          tipoUnidad: v.tipoUnidad,
          placa: v.placa,
          marca: v.marca,
          modelo: v.modelo,
          compartido: v.compartido,
          estadoDisponibilidad: v.estadoDisponibilidad,
          motivoNoDisponible: v.motivoNoDisponible,
        })),
      );
      const rf = data.resumenFlota ?? {};
      setResumenFlota({
        disponibles: Number(rf.disponibles ?? vd.length),
        enTaller: Number(rf.enTaller ?? 0),
        enRuta: Number(rf.enRuta ?? 0),
      });
    }
    if (cat.ok) {
      const c = await cat.json();
      setClientesCat((c.clientes ?? []) as ClienteCat[]);
      setVehiculosSolicitables((c.vehiculosSolicitables ?? []) as VehiculoSolicitadoOpcion[]);
      setFondosDiarios(Boolean(c.fondosDiarios));
      setOtrosCatalogo((c.otrosFondos ?? null) as CatalogoOtrosFondos | null);
      setEntidadesRequirentes((c.entidadesRequirentes ?? []) as { id: number; nombre: string }[]);
    }
    if (ops.ok) {
      const o = await ops.json();
      const list = (o.personal ?? []) as EmpOps[];
      setEmpleadosCuadrilla(list);
      // TMS-PROGRAMACION-HABILITACIONES-1 — elegibilidad ADITIVA (legacy puesto/categoriaOps O habilitación
      // operativa activa para ese rol, ver personal-elegibilidad.ts). SIN fallback a "mostrar a todos" si
      // la lista queda vacía — a diferencia del comportamiento anterior, una lista vacía se queda vacía; la
      // UI (PilotoSelect/AuxiliaresSelect) ya muestra su propio mensaje "Sin pilotos/auxiliares en RRHH".
      const habilitacionesPorEmpleado = new Map<number, HabilitacionOp[]>(list.map((p) => [p.id, p.habilitacionesOps ?? []]));
      setPilotos(filtrarElegibles(list, habilitacionesPorEmpleado, "PILOTO", (p) => p.id));
      setAuxiliares(filtrarElegibles(list, habilitacionesPorEmpleado, "AUXILIAR", (p) => p.id));
    }
    if (viaticosCfg.ok) {
      const vc = await viaticosCfg.json();
      setViaticosConfig((vc.config ?? []) as ViaticoConfigOpt[]);
    }
    return [resPlanes, cat, ops, viaticosCfg].map((r) => ({ status: r.status }));
  }, [slug]);

  useEffect(() => {
    let ignore = false;
    (async () => {
      let estado: EstadoCatalogos;
      try { estado = estadoTrasCarga({ red: false, respuestas: await cargarCatalogos() }); }
      catch { estado = estadoTrasCarga({ red: true, respuestas: [] }); }
      if (!ignore) setEstadoCatalogos(estado);
    })();
    return () => {
      ignore = true;
    };
  }, [cargarCatalogos]);

  // PROGRAMACION-DISPONIBILIDAD-BUSCADORES-1 — recalcula qué piloto/
  // auxiliar/unidad ya está asignado a OTRO plan en la fecha elegida.
  // A2.2 — la ventana consultada es fecha + hora de carga + regreso estimado
  // (misma política por intervalos que el guardado): con hora Y regreso se
  // compara [inicio, fin); si falta alguno, todo el día. Se refresca cuando
  // cambia cualquiera de los tres (deps primitivas: sin solicitudes si no
  // cambian). En edición se excluye el propio plan; el debounce evita
  // solicitudes innecesarias mientras se teclea.
  const excluirPlanId = plan?.id ?? null;
  useEffect(() => {
    if (!form.fechaPlan) return;
    let cancelado = false;
    const id = window.setTimeout(() => {
      const params = new URLSearchParams({ fecha: form.fechaPlan });
      if (form.horaCarga) params.set("horaCarga", form.horaCarga);
      if (form.regresoEstimado) params.set("regresoEstimado", form.regresoEstimado.replace(" ", "T"));
      if (excluirPlanId) params.set("excluirPlanId", String(excluirPlanId));
      fetch(`/api/empresas/${slug}/tms/planes/disponibilidad-recursos?${params.toString()}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (cancelado || !data) return;
          setOcupacionDia({ fecha: ventanaDisponibilidad,
            personal: (data.personal ?? {}) as Record<number, OcupacionRecurso>,
            unidades: (data.unidades ?? {}) as Record<string, OcupacionRecurso>,
            tcs: (data.tcs ?? {}) as Record<string, OcupacionRecurso> });
        })
        .catch(() => {});
    }, 300);
    return () => {
      cancelado = true;
      window.clearTimeout(id);
    };
  }, [slug, form.fechaPlan, form.horaCarga, form.regresoEstimado, ventanaDisponibilidad, excluirPlanId]);

  // RUTAS-TARIFARIO-MULTIPLE-UNIDAD-RECURRENTE-1 (§2) — en EDICIÓN, si el
  // viaje ya tiene una ruta, carga las tarifas activas de esa ruta para
  // poblar el selector (sin re-aplicar defaults: no se toca el snapshot ya
  // guardado del viaje).
  const rutaIdInicial = plan?.ruta_id ?? 0;
  useEffect(() => {
    if (!rutaIdInicial) return;
    let ignore = false;
    (async () => {
      try {
        const res = await fetch(`/api/empresas/${slug}/tms/rutas/${rutaIdInicial}`);
        const data = await res.json().catch(() => ({}));
        if (!ignore && res.ok && data.ruta) {
          setTarifasRuta((data.ruta.tarifasActivas ?? []) as typeof tarifasRuta);
        }
      } catch {
        /* selector queda vacío; el monto manual sigue funcionando */
      }
    })();
    return () => {
      ignore = true;
    };
  }, [slug, rutaIdInicial]);

  // Cuando el roster de auxiliares ya cargó, precarga los auxiliares
  // actuales del plan (edición) por nombre — una sola vez por plan.
  useEffect(() => {
    if (!plan || !auxiliares.length) return;
    const nombres = plan.auxiliares?.length
      ? plan.auxiliares
      : plan.auxiliar
        ? plan.auxiliar.split(",").map((x) => x.trim()).filter(Boolean)
        : [];
    if (!nombres.length) return;
    const ids: number[] = [];
    const libres: string[] = [];
    for (const n of nombres) {
      const m = auxiliares.find((a) => a.nombre.toLowerCase() === n.toLowerCase());
      if (m) ids.push(m.id);
      else libres.push(n);
    }
    // Precarga best-effort, una sola vez por plan al cargar el roster — no
    // es un fetch async por lo que no aplica el patrón IIFE; mismo criterio
    // ya usado en tms/page.tsx (ver su useEffect de cargar()).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setForm((f) => ({
      ...f,
      auxiliarEmpleadoIds: ids.slice(0, 8),
      auxiliarNombres: libres.slice(0, 8 - ids.length),
    }));
    // Solo al cargar auxiliares por primera vez para este plan — no se quiere
    // repisar una edición del usuario en cada recarga de catálogos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id, auxiliares.length]);

  // Precarga best-effort del id del piloto ya asignado (edición), igual
  // que con auxiliares — solo una vez por plan.
  useEffect(() => {
    if (!plan || !pilotos.length || form.pilotoEmpleadoId) return;
    const m = pilotos.find((p) => p.nombre.toLowerCase() === (plan.piloto ?? "").toLowerCase());
    if (m) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setForm((f) => ({ ...f, pilotoEmpleadoId: m.id }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id, pilotos.length]);

  // BUGFIX-PROGRAMACION-CLIENTE-1 — FALLBACK: solo actúa si clienteId no llegó precargado (plan sin cliente_id
  // persistido, o un GET más viejo que todavía no expone el campo). Ya no es la vía normal de precarga.
  useEffect(() => {
    if (!plan?.cliente || !clientesCat.length || form.clienteId) return;
    const m = clientesCat.find((c) => c.nombre === plan.cliente);
    if (m) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setForm((f) => ({ ...f, clienteId: m.id }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientesCat.length, plan?.cliente]);

  // VIAT-1: recarga las ubicaciones guardadas cada vez que cambia el
  // cliente elegido — IIFE inline con bandera `ignore` (mismo patrón que
  // ViaticosPanel), no un setState síncrono directo en el efecto.
  useEffect(() => {
    let ignore = false;
    (async () => {
      if (!form.clienteId) {
        setUbicacionesCliente([]);
        return;
      }
      try {
        const res = await fetch(`/api/empresas/${slug}/tms/clientes/${form.clienteId}/ubicaciones`);
        const data = await res.json();
        if (ignore) return;
        setUbicacionesCliente(res.ok ? ((data.ubicaciones ?? []) as UbicacionCliente[]) : []);
      } catch {
        if (!ignore) setUbicacionesCliente([]);
      }
    })();
    return () => {
      ignore = true;
    };
  }, [slug, form.clienteId]);

  // Mejora Programación (punto 2) — contactos activos del cliente elegido.
  // Mismo patrón IIFE que ubicacionesCliente arriba.
  useEffect(() => {
    let ignore = false;
    (async () => {
      if (!form.clienteId) {
        setContactosCliente([]);
        return;
      }
      try {
        const res = await fetch(`/api/empresas/${slug}/tms/clientes/${form.clienteId}/contactos`);
        const data = await res.json();
        if (ignore) return;
        setContactosCliente(res.ok ? ((data.contactos ?? []) as ContactoCliente[]) : []);
      } catch {
        if (!ignore) setContactosCliente([]);
      }
    })();
    return () => {
      ignore = true;
    };
  }, [slug, form.clienteId]);

  /** Aplica un contacto del cliente (elegido a mano o auto-seleccionado) a la fotografía histórica del formulario. */
  function aplicarContactoCliente(id: number) {
    if (!id) {
      setContactoClienteIdSeleccionado(null);
      setForm((f) => ({ ...f, contactoNombreHistorico: "", contactoCargoHistorico: "", contactoTelefonoHistorico: "" }));
      return;
    }
    const c = contactosCliente.find((x) => x.id === id);
    if (!c) return;
    setContactoClienteIdSeleccionado(id);
    setForm((f) => ({
      ...f,
      contactoNombreHistorico: c.nombre,
      contactoCargoHistorico: c.cargo ?? "",
      contactoTelefonoHistorico: c.telefono ?? "",
    }));
  }

  // Mejora Programación (punto 2B) — si el cliente tiene EXACTAMENTE un
  // contacto activo, se autoselecciona; con varios, el usuario elige en el
  // selector compacto de abajo (nunca se adivina). Guard clave: solo actúa
  // mientras no haya YA un contacto resuelto (por ruta, por elección manual,
  // o porque es un viaje en edición que ya tenía su fotografía histórica
  // guardada) — nunca pisa un contacto ya asignado.
  useEffect(() => {
    if (form.contactoNombreHistorico.trim()) return;
    if (contactosCliente.length !== 1) return;
    const unico = contactosCliente[0];
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setContactoClienteIdSeleccionado(unico.id);
    setForm((f) => ({
      ...f,
      contactoNombreHistorico: unico.nombre,
      contactoCargoHistorico: unico.cargo ?? "",
      contactoTelefonoHistorico: unico.telefono ?? "",
    }));
    // Solo debe re-evaluarse cuando cambia la lista de contactos disponibles
    // (p. ej. al cambiar de cliente) — no en cada tecleo de otros campos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactosCliente]);

  /**
   * Rellena la fila de parada EXISTENTE `idx` con la ubicación guardada
   * elegida — nunca crea una fila nueva ni toca el tipo (Carga/Descarga/Entrega) que
   * esa fila ya tenía: el tipo de la ubicación (CARGA/ENTREGA/AMBOS) es solo
   * una sugerencia para ORDENAR las opciones del selector, no algo que
   * sobrescriba silenciosamente la fila. Para agregar una parada nueva se
   * usa el botón "+ Agregar parada" de siempre y luego se elige la
   * ubicación en esa fila.
   */
  function seleccionarUbicacionParaFila(idx: number, ubicacionId: number) {
    const u = ubicacionesCliente.find((x) => x.id === ubicacionId);
    if (!u) return;
    setParadasForm((list) =>
      list.map((row, i) =>
        i === idx
          ? { ...row, lugarNombre: u.direccion?.trim() || u.nombre, clienteUbicacionId: u.id }
          : row,
      ),
    );
  }

  /** Ubicaciones de este cliente ordenadas: primero las que coinciden con el tipo de la fila (o AMBOS), luego el resto. */
  function ubicacionesParaFila(tipoFila: ParadaForm["tipo"]): UbicacionCliente[] {
    const tipoUbic: TipoUbicacion = tipoFila === "Carga" ? "CARGA" : "ENTREGA";
    return [...ubicacionesCliente].sort((a, b) => {
      const aMatch = a.tipo === tipoUbic || a.tipo === "AMBOS" ? 0 : 1;
      const bMatch = b.tipo === tipoUbic || b.tipo === "AMBOS" ? 0 : 1;
      return aMatch - bMatch || a.nombre.localeCompare(b.nombre);
    });
  }

  async function guardarNuevaUbicacion() {
    if (!form.clienteId) {
      setError("Selecciona primero un cliente para guardarle una ubicación.");
      return;
    }
    const nombre = nuevaUbicacion.nombre.trim();
    if (!nombre) {
      setError("Indica un nombre/alias para la ubicación (ej. Bodega Central).");
      return;
    }
    setGuardandoUbicacion(true);
    setError("");
    try {
      const res = await fetch(`/api/empresas/${slug}/tms/clientes/${form.clienteId}/ubicaciones`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nombre, direccion: nuevaUbicacion.direccion.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "No se pudo guardar la ubicación.");
        return;
      }
      const nueva = data.ubicacion as UbicacionCliente;
      // Solo queda disponible para elegir en el selector de cada fila — no
      // crea ninguna parada por su cuenta (punto 1: nunca una fila
      // inesperada).
      setUbicacionesCliente((list) => [...list, nueva].sort((a, b) => a.nombre.localeCompare(b.nombre)));
      setNuevaUbicacion({ nombre: "", direccion: "" });
      setMostrarNuevaUbicacion(false);
      setMsg(`Ubicación "${nueva.nombre}" guardada — ya puedes elegirla en cualquier fila de parada.`);
    } catch {
      setError("Error de conexión.");
    } finally {
      setGuardandoUbicacion(false);
    }
  }

  /**
   * VIAT-4/VIAT-4b — al elegir una ruta del catálogo (Código/Ruta), COPIA
   * sus datos al formulario (fotografía histórica): cliente (modo A:
   * buscar por código sin cliente elegido — el código es único por
   * empresa), hora habitual, ruta_id/código, la descripción de destino
   * (lugar_descarga_historico — NO se deriva de paradas) y el contacto
   * (nombre/cargo/teléfono, copiados AHORA — corrección VIAT-4b: antes se
   * mostraban "en vivo" sin copiarse; si el contacto del cliente cambia
   * después, este viaje ya guardado no debe reflejarlo). El programador
   * puede seguir editando cualquiera de estos campos después para ESTE
   * viaje sin modificar la ruta maestra — es una copia, no una
   * referencia en vivo.
   *
   * Paradas estructuradas: se copian tal cual si la ruta las tiene (no se
   * pierden ni se reordenan). Si la ruta NO tiene paradas estructuradas
   * pero sí descripción de destino, se agrega una parada de respaldo con
   * esa descripción — solo para que el tablero de Programación
   * (origen/destino por parada) y el seguimiento operativo sigan
   * funcionando; el REPORTE tradicional nunca lee esta parada de
   * respaldo, siempre lee lugar_descarga_historico directamente.
   */
  function aplicarRuta(ruta: RutaOpt) {
    // TMS-SIN-COSTO-OPERATIVO-1: "costo operativo" ya no se captura ni se
    // copia desde la ruta (ver ruta-defaults.ts — el helper ya no acepta
    // ese parámetro en absoluto).
    const defaults = aplicarDefaultsRutaSinSobrescribir({
      tarifaComercial: form.tarifaComercial,
      pilotoEmpleadoId: form.pilotoEmpleadoId,
      pilotoNombre: form.pilotoNombre,
      auxiliarEmpleadoIds: form.auxiliarEmpleadoIds,
      auxiliarNombres: form.auxiliarNombres,
      viaticosMontos,
    }, ruta.tarifaReferencia, ruta.personalPredeterminado);
    setViaticosMontos(defaults.viaticosMontos);

    // RUTAS-TARIFARIO-MULTIPLE-UNIDAD-RECURRENTE-1 (§2) — tarifas activas
    // del catálogo de la ruta: se preselecciona la predeterminada y el
    // monto del viaje se DERIVA de ella (sigue editable como override).
    const tarifasActivas = ruta.tarifasActivas ?? [];
    setTarifasRuta(tarifasActivas);
    const tarifaSel =
      tarifasActivas.find((t) => t.id === ruta.tarifaPredeterminadaId) ?? tarifasActivas[0] ?? null;
    // §4 — unidad recurrente de la ruta: se precarga como sugerencia; al
    // CAMBIAR de ruta se vuelve a aplicar (el usuario puede editarla luego
    // para este viaje sin tocar la ruta maestra).
    const placaSugerida = ruta.unidadRecurrentePlaca ?? "";

    // PROGRAMACION-PERSISTENCIA — plantilla de la ruta (pura, probada en plan-form-cambios.ts).
    const plantilla = plantillaDesdeRuta(ruta, { horaCarga: form.horaCarga, lugarDescargaHistorico: form.lugarDescargaHistorico });
    setForm((f) => ({
      ...f,
      clienteId: ruta.clienteId,
      clienteNombre: ruta.clienteNombre,
      horaCarga: plantilla.horaCarga,
      tarifaId: tarifaSel?.id ?? 0,
      tarifaComercial: tarifaSel ? String(tarifaSel.monto) : defaults.tarifaComercial,
      placa: placaSugerida || f.placa,
      rutaId: plantilla.rutaId,
      rutaCodigo: plantilla.rutaCodigo,
      lugarDescargaHistorico: plantilla.lugarDescargaHistorico,
      contactoNombreHistorico: ruta.contactoNombre ?? "",
      contactoCargoHistorico: ruta.contactoCargo ?? "",
      contactoTelefonoHistorico: ruta.contactoTelefono ?? "",
      pilotoEmpleadoId: defaults.pilotoEmpleadoId,
      pilotoNombre: defaults.pilotoNombre,
      auxiliarEmpleadoIds: defaults.auxiliarEmpleadoIds,
      auxiliarNombres: defaults.auxiliarNombres,
    }));
    setContactoClienteIdSeleccionado(ruta.contactoClienteId ?? null);
    setDescReporteAbierta(plantilla.lugarDescargaHistorico !== "");
    if (plantilla.paradas) setParadasForm(plantilla.paradas);
  }

  // Se evalúa contra el estado ORIGINAL del plan (antes de este guardado),
  // igual que el servidor (ver ESTADOS_SOLO_NOTAS en planes/route.ts) — la
  // transición de estado en sí siempre está permitida; lo que se restringe
  // son los DEMÁS campos mientras el viaje ya está en ruta. Si se usara
  // form.estado (el valor pendiente en el <select>), cambiar el estado como
  // parte de este mismo guardado bloquearía por error los demás campos.
  const soloNotas = esEdicion && ESTADOS_SOLO_NOTAS.has(plan!.estado);
  const bloqueado = esEdicion && ESTADOS_BLOQUEADOS.has(plan!.estado);
  // OPS-1 (corregido): "pendiente de cierre" ya NO es estado === "Descargado"
  // — viene calculado por el backend (GET /tms/planes) en
  // plan.pendiente_cierre: el plan no está Cerrado/Cancelado Y ya existe
  // un registro real de llegada en flota_viajes. El viaje sigue editable
  // (bloqueado = false); además se ofrece la acción de cierre si el
  // usuario tiene el permiso.
  const pendienteCierre = esEdicion && Boolean(plan!.pendiente_cierre);
  // Mensaje junto al campo: el de esta validación local o el que devolvió el servidor para ese campo.
  const msgVehiculo = errorVehiculo || errores.find((x) => x.campo === "vehiculoSolicitadoPerfilId")?.mensaje || "";
  const yaCerrado = esEdicion && plan!.estado === "Cerrado";
  // API-16 H24/H25: el cierre usa la tarifa GUARDADA; la edición sin guardar se señala y no se presenta como vigente.
  const tarifaCierre = estadoTarifaCierre(esEdicion ? plan!.tarifa_comercial : null, form.tarifaComercial);
  // OPS-3.2b/c/d — reconciliación administrativa pre-cierre: mientras el
  // plan está "En ruta" sin llegada registrada, sigue tan bloqueado como
  // antes (`soloNotas` a secas); con llegada registrada (pendienteCierre)
  // se habilitan tarifa/referencia/regreso/ruta/lugar de descarga/
  // contacto (OPS-3.2b), piloto/unidad/auxiliares (OPS-3.2c) y paradas
  // (OPS-3.2d, guardadas por identidad en el backend para no romper
  // evidencias ya asociadas) — fecha/hora siguen bloqueadas en ambos
  // casos. Usa el mismo `plan.pendiente_cierre` que ya devuelve GET — no
  // infiere llegada por evidencias ni hace una llamada adicional a Flota.
  const bloqueadoParaPreCierre = soloNotas && !pendienteCierre;

  // OPS-AJUSTES (sección 3) — ¿esta edición realmente cambia piloto,
  // unidad o auxiliares respecto al plan ORIGINAL (no respecto al form
  // vacío)? Solo entonces se exige motivo — reenviar el mismo valor no
  // debe forzar al usuario a justificar nada. El backend vuelve a
  // validar esto por su cuenta (nunca confiar solo en el cliente).
  //
  // PROGRAMACION-CAMBIO-SENSIBLE-FALSO-POSITIVO-1: piloto y auxiliares se
  // comparan por IDENTIDAD (empleadoId, ver identidadPersonalCambio/
  // auxiliaresCambio arriba) en vez de por texto reconstruido desde el
  // catálogo RRHH — evita el falso positivo cuando el nombre guardado en
  // el plan difiere en formato del nombre actual en RRHH, o cuando el
  // catálogo todavía no cargó. Auxiliares originales: prefiere
  // `plan.auxiliaresDetalle` (ya trae empleadoId real, Fase P4.3); si un
  // plan legado no lo trae, cae a `plan.auxiliares` (nombres) como
  // identidad libre. Unidad sigue comparándose por placa (no hay id de
  // unidad en el form) — reutiliza `normalizarPlaca` (misma normalización
  // ya usada en Flota) en vez de solo `.toUpperCase()`.
  const auxOriginalesIdentidad: IdentidadPersonal[] = esEdicion
    ? plan!.auxiliaresDetalle?.length
      ? plan!.auxiliaresDetalle.map((a) => ({ empleadoId: a.empleadoId, nombre: a.nombre }))
      : (plan!.auxiliares ?? []).map((nombre) => ({ empleadoId: null, nombre }))
    : [];
  const pilotoExtraOriginal: IdentidadPersonal | null =
    esEdicion && plan!.pilotoExtraNombre ? { empleadoId: plan!.pilotoExtraEmpleadoId ?? null, nombre: plan!.pilotoExtraNombre } : null;
  const pilotoExtraActual: IdentidadPersonal | null = form.mostrarPilotoExtra
    ? { empleadoId: form.pilotoExtraEmpleadoId || null, nombre: form.pilotoExtraNombre }
    : null;
  const auxActualesIdentidad: IdentidadPersonal[] = esEdicion
    ? [
        ...form.auxiliarEmpleadoIds.map((id) => ({
          empleadoId: id,
          nombre: auxiliares.find((a) => a.id === id)?.nombre ?? `#${id}`,
        })),
        ...form.auxiliarNombres.map((nombre) => ({ empleadoId: null, nombre })),
      ]
    : [];
  // PROGRAMACION-VIAJES-TERCERIZADOS-1 — un plan Tercerizado (antes o
  // ahora) nunca exige "motivo del cambio" por piloto/placa/auxiliares:
  // esos 4 campos no aplican y se resuelven por su propio PATCH dedicado
  // (patchTipoViaje), nunca por este PATCH normal.
  const cambioSensible =
    esEdicion &&
    form.tipoViaje !== "Tercerizado" &&
    (plan?.tipo_viaje ?? "Propio") !== "Tercerizado" &&
    calcularCambioSensible(
      {
        piloto: { empleadoId: plan!.pilotoEmpleadoId ?? null, nombre: plan!.piloto ?? "" },
        pilotoExtra: pilotoExtraOriginal,
        placa: plan!.placa ?? "",
        auxiliares: auxOriginalesIdentidad,
      },
      {
        piloto: { empleadoId: form.pilotoEmpleadoId || null, nombre: form.pilotoNombre },
        pilotoExtra: pilotoExtraActual,
        placa: form.placa,
        auxiliares: auxActualesIdentidad,
      },
    );
  // El piloto extra realmente cambió (asignado, cambiado o quitado) respecto al viaje guardado: solo entonces se envía al servidor.
  const pilotoExtraCambio =
    esEdicion && form.tipoViaje !== "Tercerizado" && identidadPersonalCambio(pilotoExtraOriginal, pilotoExtraActual);

  // Mejora Programación (Opción A, punto 1/7) — filas de la sección
  // "Viáticos del viaje" en modo creación, SIEMPRE derivadas de
  // piloto/auxiliares actuales (nunca un estado aparte): cambiar de
  // piloto o quitar un auxiliar hace que su fila desaparezca de
  // inmediato, sin ningún efecto/sincronización manual. Personal sin
  // vínculo RRHH (nombre libre) se muestra con el sugerido pero sin
  // override editable -- el backend no tiene forma de identificarlo antes
  // de crearse.
  // Catálogos de los dos selectores de piloto: nadie puede ser principal y extra a la vez (ni el extra, un auxiliar ya elegido).
  const pilotosParaPrincipal = pilotos.filter((p) => !(form.mostrarPilotoExtra && p.id === form.pilotoExtraEmpleadoId));
  const pilotosParaExtra = pilotos.filter((p) => p.id !== form.pilotoEmpleadoId && !form.auxiliarEmpleadoIds.includes(p.id));
  const sugeridoPorRol = (rol: "Piloto" | "Auxiliar") =>
    viaticosConfig.find((c) => c.puesto === rol)?.montoDefecto ?? 0;
  // Filas derivadas del estado ACTUAL del formulario (helper puro, plan-form-viaticos.ts): principal, piloto extra (fila propia, rol Piloto)
  // y auxiliares. En edición, además, la previsualización de quien el formulario ya asignó y el viaje guardado todavía no.
  const estadoPersonalForm: EstadoFormularioPersonal = {
    tipoViaje: form.tipoViaje,
    pilotoEmpleadoId: form.pilotoEmpleadoId,
    pilotoNombre: form.pilotoNombre,
    mostrarPilotoExtra: form.mostrarPilotoExtra,
    pilotoExtraEmpleadoId: form.pilotoExtraEmpleadoId,
    pilotoExtraNombre: form.pilotoExtraNombre,
    auxiliarEmpleadoIds: form.auxiliarEmpleadoIds,
    auxiliarNombres: form.auxiliarNombres,
  };
  const opcionesViaticos = { sugeridoPorRol, nombreAuxiliar: (id: number) => auxiliares.find((a) => a.id === id)?.nombre };
  const filasViaticos: FilaViaticoCreacion[] = derivarFilasViaticos(estadoPersonalForm, opcionesViaticos);
  const gruposViaticos = agruparViaticosPorRol(filasViaticos);
  const formatoQ = (n: number) => n.toLocaleString("es-GT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const previewViaticosEdicion =
    esEdicion && form.tipoViaje === "Propio" ? derivarPreviewViaticosEdicion(estadoPersonalForm, empleadosPersistidos(plan!), opcionesViaticos) : [];

  const resumenViaje = resumenFondosViaje(
    esEdicion
      ? [...montosViaticosGuardados, ...previewViaticosEdicion.map((f) => f.sugerido)]
      : filasViaticos.map((f) => (f.empleadoId != null ? viaticosMontos[f.key] ?? f.sugerido : f.sugerido)),
    otrosCatalogo && form.tipoViaje === "Propio" && form.entidadRequirenteId > 0 ? otrosFondos.map((o) => o.monto) : [],
  );
  /** POST viaticosAsignados — solo filas con vínculo RRHH (empleadoId conocido, el único id que este formulario tiene antes de guardar); el backend valida pertenencia y traduce a tms_personal.id internamente. */
  function construirViaticosAsignados(): { empleadoId: number; montoAsignado: number }[] {
    return filasViaticos
      .filter((f) => f.empleadoId != null)
      .map((f) => {
        const txt = viaticosMontos[f.key];
        const monto = txt != null && txt.trim() !== "" ? Number(txt) : f.sugerido;
        return { empleadoId: f.empleadoId as number, montoAsignado: Number.isFinite(monto) && monto >= 0 ? monto : f.sugerido };
      });
  }

  /**
   * PROGRAMACION-TC-CAJA-REMOLQUE-1 — id del TC INTERNO elegido (solo Propio).
   * El texto del campo debe coincidir con un TC clasificado en Flota: nunca
   * se manda un texto libre como si fuera un TC interno (el servidor además
   * revalida acceso y clasificación). Vacío = viaje sin TC (opcional).
   * Un TC ya guardado en el viaje y sin cambios se conserva aunque el
   * catálogo todavía no haya cargado.
   */
  function resolverTcId(): { ok: true; id: number | null } | { ok: false; error: string } {
    if (form.tipoViaje !== "Propio") return { ok: true, id: null };
    const texto = form.tcPlaca.trim().toUpperCase();
    if (!texto) return { ok: true, id: null };
    if (plan?.tc_vehiculo_id != null && texto === (plan.tc ?? "").toUpperCase()) {
      return { ok: true, id: plan.tc_vehiculo_id };
    }
    const opcion = tcOpciones.find((v) => v.placa.toUpperCase() === texto);
    if (!opcion || opcion.id == null) {
      return { ok: false, error: "Selecciona un TC de la lista (solo se aceptan TC clasificados en Flota)." };
    }
    return { ok: true, id: opcion.id };
  }

  /**
   * PROGRAMACION-VIAJES-TERCERIZADOS-1 — campos de tipo de viaje, comunes
   * al POST (todo en una sola llamada) y al PATCH dedicado
   * (patchTipoViaje en el backend, ver más abajo). auxiliaresExternos se
   * parte por línea aquí (una sola vez, en el único lugar que arma este
   * payload) — el backend lo vuelve a unir con "\n" tal cual para guardar
   * el snapshot, sin inventar un arreglo relacional nuevo.
   */
  function camposTipoViaje() {
    return payloadTipoViaje(form);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || bloqueado) return;
    setError("");
    setErrores([]);
    setErrorVehiculo("");
    setMsg("");
    setAvisosRechazoPlan([]);
    // PS-H12B: nunca se guarda con catálogos a medio cargar (recursos incompletos) ni tras una carga fallida.
    if (!puedeGuardarConCatalogos(estadoCatalogos)) { setError(catalogosCargando ? MSG_CATALOGOS_CARGANDO : MSG_CATALOGOS_ERROR); return; }
    // PS-H12A: un viaje sin hora guardada exige una decisión explícita (no se asume 08:00 ni se confunde con la ventana de entrega del cliente).
    const errorHora = soloNotas ? null : errorHoraCargaFaltante(esEdicion, plan?.hora_carga, form.horaCarga);
    if (errorHora) { setError(errorHora); return; }
    // VEHÍCULO SOLICITADO OBLIGATORIO (Propio y Tercerizado): no depende solo del `required` HTML. En edición solo se exige donde el campo es editable
    // (Programado/Cargado/pendiente de cierre); un viaje histórico sin dato se puede abrir y consultar, pero para guardar hay que elegir uno.
    const exigeVehiculo = !esEdicion || exigeVehiculoSolicitadoAlEditar(plan!.estado, pendienteCierre);
    if (exigeVehiculo && !(form.vehiculoSolicitadoPerfilId > 0)) {
      setErrorVehiculo(MSG_VEHICULO_SOLICITADO_OBLIGATORIO);
      vehiculoRef.current?.focus();
      return;
    }
    const paradas = paradasForm
      .filter((p) => p.lugarNombre.trim())
      .map((p) => ({
        // OPS-3.2d: se reenvía el id si la parada ya existía — sin él, el
        // backend la trata como nueva (y una existente que se deje de
        // enviar se interpreta como "eliminar", rechazado si ya tiene
        // evidencia).
        id: p.id,
        lugarNombre: p.lugarNombre.trim(),
        tipo: p.tipo,
        requiereEvidencia: p.requiereEvidencia,
        clienteUbicacionId: p.clienteUbicacionId ?? undefined,
      }));

    // Las filas de parada en blanco no se envían: el número de «Parada N» que devuelve el servidor se traduce al de pantalla.
    const paradasPantalla = paradasForm.flatMap((p, i) => (p.lugarNombre.trim() ? [i + 1] : []));
    const tcResuelto = resolverTcId();
    if (!tcResuelto.ok) {
      setError(tcResuelto.error);
      return;
    }
    // PILOTO EXTRA (solo Propio): debe elegirse de RRHH (o quitarse) y nadie puede repetirse en el viaje. El servidor lo revalida.
    if (form.tipoViaje === "Propio" && form.mostrarPilotoExtra) {
      if (!form.pilotoExtraEmpleadoId) {
        setError("Selecciona el piloto extra de la lista de RRHH o quítalo.");
        return;
      }
      if (hayPersonaDuplicada(form.pilotoEmpleadoId || null, form.pilotoExtraEmpleadoId, form.auxiliarEmpleadoIds)) {
        setError(MSG_PERSONA_DUPLICADA);
        return;
      }
    }
    if (!esEdicion) {
      if (!form.clienteId && !form.clienteNombre.trim()) {
        setError("Busca y selecciona un cliente (o escribe el nombre).");
        return;
      }
      // PROGRAMACION-VIAJES-TERCERIZADOS-1 — mismo requisito del backend
      // (patchTipoViaje/POST): un Tercerizado exige el nombre del piloto
      // externo; un Propio sigue exigiendo el piloto interno de siempre.
      if (form.tipoViaje === "Tercerizado") {
        if (!form.pilotoExternoNombre.trim()) {
          setError("Indica el nombre del piloto externo.");
          return;
        }
      } else if (!form.pilotoEmpleadoId && !form.pilotoNombre.trim()) {
        setError("Indica el piloto (elige de RRHH o escríbelo).");
        return;
      }
      if (!paradas.length) {
        setError("Agrega al menos una parada (lugar) con evidencia de producto.");
        return;
      }
    }
    const salidaProgramada = `${form.fechaPlan}T${form.horaCarga || "00:00"}`;
    if (form.regresoEstimado && form.regresoEstimado <= salidaProgramada) {
      setError("El regreso estimado debe ser posterior a la salida programada.");
      return;
    }
    // OPS-AJUSTES (sección 3) — mismo requisito del backend, verificado
    // aquí primero para no obligar un viaje redondo solo por el motivo.
    if ((cambioSensible || cuadrillaCambio) && !motivoCambioFinal) {
      setError("Indica el motivo del cambio de piloto, unidad o auxiliares.");
      return;
    }

    // FONDOS DIARIOS Fase 3 — validación visible de «Otros fondos» antes de enviar (el servidor valida de nuevo).
    const errorOtros = otrosCatalogo && form.entidadRequirenteId > 0 ? errorOtrosFondos(otrosFondos) : null;
    if (errorOtros) { setError(errorOtros); return; }

    setSaving(true);
    try {
      if (!esEdicion) {
        const res = await fetch(`/api/empresas/${slug}/tms/planes`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            codigo: form.codigo || undefined,
            fechaPlan: form.fechaPlan,
            horaCarga: form.horaCarga,
            tipoTraslado: form.tipoTraslado || undefined,
            regresoEstimado: form.regresoEstimado || undefined,
            tarifaComercial: form.tarifaComercial === "" ? undefined : Number(form.tarifaComercial),
            // RUTAS-TARIFARIO-MULTIPLE-UNIDAD-RECURRENTE-1 (§2) — id de la
            // tarifa del catálogo elegida; el backend snapshotea nombre/
            // monto/moneda en el viaje.
            tarifaId: form.tarifaId > 0 ? form.tarifaId : undefined,
            vehiculoSolicitadoPerfilId: form.vehiculoSolicitadoPerfilId,
            // FONDOS DIARIOS — solo si hay migración y se eligió una empresa requirente.
            entidadRequirenteId: fondosDiarios && form.entidadRequirenteId > 0 ? form.entidadRequirenteId : undefined,
            otrosFondos: otrosCatalogo && form.entidadRequirenteId > 0 && otrosFondos.length ? otrosFondosParaEnviar(otrosFondos) : undefined,
            // PROGRAMACION-REPORTES-FILTROS-1: costo operativo de referencia,
            // referencia del cliente y observaciones ya no se capturan desde
            // este formulario (ver comentario en Part A del ticket) — no se
            // envían en el POST nuevo. El backend sigue aceptándolos
            // opcionalmente (planes/route.ts) por compatibilidad con
            // integraciones/datos antiguos, solo que esta UI ya no los usa.
            rutaId: form.rutaId || undefined,
            rutaCodigo: form.rutaCodigo.trim() || undefined,
            lugarDescargaHistorico: form.lugarDescargaHistorico.trim() || undefined,
            contactoNombreHistorico: form.contactoNombreHistorico.trim() || undefined,
            contactoCargoHistorico: form.contactoCargoHistorico.trim() || undefined,
            contactoTelefonoHistorico: form.contactoTelefonoHistorico.trim() || undefined,
            clienteId: form.clienteId || undefined,
            clienteNombre: form.clienteNombre.trim() || undefined,
            placa: form.placa || undefined,
            tcVehiculoId: tcResuelto.id ?? undefined,
            pilotoEmpleadoId: form.pilotoEmpleadoId || undefined,
            pilotoNombre: form.pilotoNombre.trim() || undefined,
            pilotoExtraEmpleadoId:
              form.tipoViaje === "Propio" && form.mostrarPilotoExtra && form.pilotoExtraEmpleadoId ? form.pilotoExtraEmpleadoId : undefined,
            auxiliarEmpleadoIds: form.auxiliarEmpleadoIds.length ? form.auxiliarEmpleadoIds : undefined,
            auxiliarNombres: form.auxiliarNombres.length ? form.auxiliarNombres : undefined,
            cuadrilla: cuadrillaPayload(cuadrilla),
            ...camposTipoViaje(),
            paradas,
            lugarCarga: paradas.find((p) => p.tipo === "Carga")?.lugarNombre,
            lugarDescarga: paradas.find((p) => p.tipo === "Descarga" || p.tipo === "Entrega")?.lugarNombre,
            viaticosAsignados: construirViaticosAsignados(),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          const leidos = leerErroresRespuesta(data, "No se pudo crear el viaje.");
          setErrores(remapearLineas(leidos.errores, "paradas", paradasPantalla));
          setError(leidos.errores.length ? "" : leidos.mensaje);
          return;
        }
        setMsg(`${data.mensaje ?? "Viaje creado."}${data.advertenciaFondos ? ` — ${data.advertenciaFondos}` : ""}`);
        onSaved({ id: Number(data.id), fechaPlan: form.fechaPlan });
        return;
      }

      // PROGRAMACION-VIAJES-TERCERIZADOS-1 — un cambio de tipoViaje (o
      // cualquier edición de los campos *Externo* de un plan Tercerizado)
      // se manda SIEMPRE por su propio PATCH dedicado primero, aislado del
      // resto de este guardado (ver patchTipoViaje en el backend — nunca
      // aprende de tarifa/ruta/disponibilidad/motivo-sensible, ni falta
      // que le hace). El PATCH normal de abajo sigue para el resto de los
      // campos (notas, hora, tarifa, etc.), sin cambios.
      const tipoViajeOriginal = plan?.tipo_viaje === "Tercerizado" ? "Tercerizado" : "Propio";
      if (form.tipoViaje !== tipoViajeOriginal || form.tipoViaje === "Tercerizado") {
        const resTipo = await fetch(`/api/empresas/${slug}/tms/planes`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: plan!.id, ...camposTipoViaje() }),
        });
        const dataTipo = await resTipo.json().catch(() => ({}));
        if (!resTipo.ok) {
          setError(dataTipo.error ?? "No se pudo actualizar el tipo de viaje.");
          return;
        }
      }

      // PROGRAMACION-CAMBIO-SENSIBLE-FALSO-POSITIVO-1 (ajuste pre-merge):
      // piloto/placa/auxiliares/motivoCambio se calculan UNA vez aquí (ver
      // camposSensiblesPatch arriba) — solo se incluyen en el PATCH si
      // `cambioSensible` es real, para no disparar la protección del
      // backend (tocaPiloto/tocaUnidad/tocaAuxiliares por presencia) al
      // editar campos no sensibles (tarifa, notas, etc.). Un plan
      // Tercerizado nunca manda estos 4 campos por este PATCH normal — ya
      // se resolvieron arriba, por su propio endpoint.
      const esTercerizadoAhora = form.tipoViaje === "Tercerizado";
      const camposSensibles = esTercerizadoAhora
        ? { pilotoNombre: undefined, placa: undefined, auxiliarEmpleadoIds: undefined, auxiliarNombres: undefined, motivoCambio: undefined, pilotoExtraEmpleadoId: undefined }
        : camposSensiblesPatch({
            bloqueadoParaPreCierre,
            cambioSensible,
            pilotoNombre: form.pilotoNombre,
            placa: form.placa,
            auxiliarEmpleadoIds: form.auxiliarEmpleadoIds,
            auxiliarNombres: form.auxiliarNombres,
            motivoCambioFinal,
            pilotoExtraCambio,
            pilotoExtraEmpleadoId: form.mostrarPilotoExtra ? form.pilotoExtraEmpleadoId || null : null,
          });
      const res = await fetch(`/api/empresas/${slug}/tms/planes`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: plan!.id,
          // fechaPlan/horaCarga siguen atados a `soloNotas` a secas — OPS-3.2c
          // NO los habilita (quedan para OPS-3.2d, junto con paradas).
          fechaPlan: soloNotas ? undefined : form.fechaPlan || undefined,
          // PROGRAMACION-PERSISTENCIA — solo si cambió contra lo persistido (nunca se reenvía un valor viejo).
          horaCarga: soloNotas ? undefined : cambioHoraCarga(plan?.hora_carga, form.horaCarga),
          // OPS-3.2c: piloto/unidad/auxiliares pasan de `soloNotas` a
          // `bloqueadoParaPreCierre` — se liberan en pendiente de cierre,
          // igual que los seis campos de OPS-3.2b de abajo. Además, ahora
          // solo se reenvían si hubo un cambio sensible real (ver arriba).
          pilotoNombre: camposSensibles.pilotoNombre,
          // Piloto extra: solo si realmente cambió (null lo quita); editar tarifa/notas/etc. lo conserva intacto.
          pilotoExtraEmpleadoId: camposSensibles.pilotoExtraEmpleadoId,
          placa: camposSensibles.placa,
          // PROGRAMACION-TC-CAJA-REMOLQUE-1: solo Propio, y solo si cambió (null lo quita).
          // Un Tercerizado guarda su TC externo por el PATCH dedicado de tipo de viaje.
          tcVehiculoId:
            form.tipoViaje === "Propio" && tcResuelto.id !== (plan?.tc_vehiculo_id ?? null) ? tcResuelto.id : undefined,
          // OPS-AJUSTES (sección 7): "estado" ya NO se envía desde este
          // guardado general — Cargado/Cancelado ahora son acciones
          // dedicadas (marcarCargado()/cancelarViaje() más abajo), y
          // "En ruta"/"Cerrado" nunca fueron responsabilidad de este
          // formulario (Portal y /cerrar respectivamente).
          motivoCambio: cuadrillaCambio ? motivoCambioFinal : camposSensibles.motivoCambio,
          cuadrilla: !bloqueadoParaPreCierre && cuadrillaCambio ? cuadrillaPayload(cuadrilla) : undefined,
          auxiliarEmpleadoIds: camposSensibles.auxiliarEmpleadoIds,
          auxiliarNombres: camposSensibles.auxiliarNombres,
          // Tipo de traslado: se guarda al editarlo (antes se mostraba pero nunca se enviaba). Solo si cambió; bloqueado en "En ruta" sin llegada.
          tipoTraslado: soloNotas || form.tipoTraslado.trim() === (plan?.tipo_traslado ?? "").trim() ? undefined : form.tipoTraslado.trim(),
          // OPS-3.2b: estos seis ya no dependen de `soloNotas` a secas —
          // `bloqueadoParaPreCierre` los libera cuando el plan está
          // pendiente de cierre (llegada ya registrada), aunque siga
          // "En ruta". fecha/hora/paradas (arriba/abajo) siguen atados a
          // `soloNotas` sin cambios.
          regresoEstimado: bloqueadoParaPreCierre ? undefined : form.regresoEstimado || null,
          tarifaComercial: bloqueadoParaPreCierre
            ? undefined
            : form.tarifaComercial === ""
              ? null
              : Number(form.tarifaComercial),
          // RUTAS-TARIFARIO-MULTIPLE-UNIDAD-RECURRENTE-1 (§2) — solo se
          // envía si cambió respecto al viaje guardado: cambiarla
          // re-snapshotea; 0 -> null quita la tarifa. Mismo gate
          // pre-cierre que el monto.
          tarifaId:
            bloqueadoParaPreCierre || form.tarifaId === (plan?.tarifa_id ?? 0)
              ? undefined
              : form.tarifaId > 0
                ? form.tarifaId
                : null,
          // PROGRAMACION-REPORTES-FILTROS-1: costo operativo de referencia y
          // referencia del cliente ya no se editan desde este formulario —
          // no se envían en el PATCH nuevo (backend sigue aceptándolos
          // opcionalmente por compatibilidad, ver route.ts).
          // BUGFIX-PROGRAMACION-CLIENTE-1 — causa raíz del bug "el cliente cambia en el formulario pero no queda
          // guardado": este PATCH nunca mandaba clienteId. Solo se envía si REALMENTE cambió contra el plan
          // persistido (mismo criterio que tarifaId arriba) — nunca el cliente actual si no se tocó.
          clienteId: bloqueadoParaPreCierre || form.clienteId === (plan?.clienteId ?? 0) ? undefined : form.clienteId || undefined,
          // PROGRAMACION-VEHICULO-SOLICITADO — solo si cambió (null lo quita); mismo gate pre-cierre que la tarifa.
          vehiculoSolicitadoPerfilId: bloqueadoParaPreCierre
            ? undefined
            : cambioVehiculoSolicitado(plan?.vehiculo_solicitado_perfil_id, form.vehiculoSolicitadoPerfilId),
          // FONDOS DIARIOS — solo si cambió (null la quita).
          entidadRequirenteId: !fondosDiarios || bloqueadoParaPreCierre || form.entidadRequirenteId === (plan?.entidad_requirente_id ?? 0) ? undefined : (form.entidadRequirenteId || null),
          // Fase 3 — la lista completa solo si cambió (sin empresa requirente se envía vacía: no hay solicitud a la que consolidar).
          otrosFondos: !otrosCatalogo || bloqueadoParaPreCierre || JSON.stringify(otrosFondos) === JSON.stringify(otrosInicial) ? undefined : (form.entidadRequirenteId > 0 ? otrosFondosParaEnviar(otrosFondos) : []),
          // rutaId ahora distingue "no tocar" (undefined, sin cambios) de "quitar" (null, el usuario limpió el
          // selector — p. ej. al cambiar de cliente) de "cambiar" (number). Antes `form.rutaId || undefined`
          // nunca podía mandar null, así que un viaje con ruta jamás podía quedarse SIN ruta vía este formulario.
          rutaId: bloqueadoParaPreCierre || form.rutaId === (plan?.ruta_id ?? 0) ? undefined : (form.rutaId || null),
          // PROGRAMACION-PERSISTENCIA — snapshots del viaje: solo si cambiaron contra lo persistido; null = el usuario
          // los BORRÓ (antes un campo vaciado se ignoraba y reaparecía el valor anterior al reabrir).
          rutaCodigo: bloqueadoParaPreCierre ? undefined : cambioTextoSnapshot(plan?.ruta_codigo_historico, form.rutaCodigo),
          lugarDescargaHistorico: bloqueadoParaPreCierre ? undefined : cambioTextoSnapshot(descripcionInicialReporte, form.lugarDescargaHistorico),
          contactoNombreHistorico: bloqueadoParaPreCierre ? undefined : cambioTextoSnapshot(plan?.contacto_nombre_historico, form.contactoNombreHistorico),
          contactoCargoHistorico: bloqueadoParaPreCierre ? undefined : cambioTextoSnapshot(plan?.contacto_cargo_historico, form.contactoCargoHistorico),
          contactoTelefonoHistorico: bloqueadoParaPreCierre ? undefined : cambioTextoSnapshot(plan?.contacto_telefono_historico, form.contactoTelefonoHistorico),
          // CORRECCIÓN PR #80: NO usar `!paradas.length` para colapsar a
          // `undefined` — eso confundía "no tocar paradas" (undefined) con
          // "el usuario dejó la lista final vacía" ([]). Si las paradas
          // están habilitadas (`!bloqueadoParaPreCierre`) se envían
          // SIEMPRE, incluso como arreglo vacío, para que el backend
          // procese la eliminación real (y aplique el 409 si alguna
          // omitida todavía tiene evidencia).
          // PROGRAMACION-PERSISTENCIA — solo si la lista realmente cambió (una lista vaciada sí viaja como []).
          paradas: bloqueadoParaPreCierre ? undefined : cambioParadas(plan?.paradas ?? [], paradas),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const leidos = leerErroresRespuesta(data, "No se pudo actualizar el viaje.");
        setErrores(remapearLineas(leidos.errores, "paradas", paradasPantalla));
        setError(leidos.errores.length ? "" : leidos.mensaje);
        return;
      }
      setMsg(`${data.mensaje ?? "Viaje actualizado."}${data.advertenciaFondos ? ` — ${data.advertenciaFondos}` : ""}`);
      // PROGRAMACION-RECHAZADO-AVISO-1 — se separan del resto de
      // advertencias (que siguen exactamente igual, sin tocar ese flujo)
      // para no mezclar un aviso de viático rechazado con el banner verde
      // de éxito.
      const advertenciasArr: { tipo?: string; mensaje: string }[] = Array.isArray(data.advertencias) ? data.advertencias : [];
      const avisosRechazo = advertenciasArr.filter((a) => a.tipo === "viatico_rechazado_mismo_plan");
      const otrasAdvertencias = advertenciasArr.filter((a) => a.tipo !== "viatico_rechazado_mismo_plan");
      setAvisosRechazoPlan(avisosRechazo.map((a) => a.mensaje));
      if (otrasAdvertencias.length) {
        setMsg(
          `${data.mensaje ?? "Viaje actualizado."} — ${otrasAdvertencias.map((a) => a.mensaje).join(" · ")}`,
        );
      }
      // El servidor ya sincronizó tms_viaticos con el piloto/auxiliares
      // recién guardados (sincronizarViaticosPlan) — forzar un remount
      // limpio de ViaticosPanel para que lo refleje de inmediato.
      setViaticosVersion((v) => v + 1);
      onSaved({ id: plan!.id, fechaPlan: form.fechaPlan });
    } catch {
      setError("Error de conexión.");
    } finally {
      setSaving(false);
    }
  }

  /**
   * OPS-1 — cierre administrativo. Confirmación explícita en dos pasos
   * (botón "Cerrar viaje" -> revela el resumen + botón "Confirmar cierre")
   * en vez de un `confirm()` nativo, consistente con el resto de la UI.
   * El backend es la autoridad real (permiso + UPDATE condicional por
   * estado) — este botón solo deja de mostrarse si el usuario no tiene
   * `viajes_cerrar:editar`, nunca es la única protección.
   */
  async function confirmarCierre() {
    if (!esEdicion || cerrando) return;
    setCerrando(true);
    setErrorCierre("");
    try {
      const res = await fetch(`/api/empresas/${slug}/tms/planes/${plan!.id}/cerrar`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorCierre(data.error ?? "No se pudo cerrar el viaje.");
        return;
      }
      setMsg(data.mensaje ?? "Viaje cerrado.");
      setConfirmandoCierre(false);
      onSaved({ id: plan!.id, fechaPlan: form.fechaPlan, cerrado: true });
    } catch {
      setErrorCierre("Error de conexión.");
    } finally {
      setCerrando(false);
    }
  }

  /**
   * OPS-AJUSTES (sección 7) — única transición administrativa que queda
   * como botón directo: Programado → Cargado. Reutiliza el mismo PATCH
   * general (estado ya validado por el backend: solo Programado/Cargado/
   * Cancelado) — no es un endpoint nuevo, solo una acción explícita en
   * vez de un valor libre de un <select>.
   */
  async function marcarCargado() {
    if (!esEdicion || marcandoCargado) return;
    setMarcandoCargado(true);
    setError("");
    try {
      const res = await fetch(`/api/empresas/${slug}/tms/planes`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: plan!.id, estado: "Cargado" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "No se pudo marcar como Cargado.");
        return;
      }
      setMsg(data.mensaje ?? "Viaje marcado como Cargado.");
      onSaved({ id: plan!.id, fechaPlan: form.fechaPlan });
    } catch {
      setError("Error de conexión.");
    } finally {
      setMarcandoCargado(false);
    }
  }

  /**
   * OPS-AJUSTES (sección 7/14) — "Cancelar viaje": el backend YA acepta
   * estado="Cancelado" en este mismo PATCH (accion "cancelar_ruta" en la
   * auditoría, control administrativo real y existente) — se reutiliza
   * tal cual, solo se saca del <select> libre y se envuelve en un botón +
   * confirmación explícita, igual que "Cerrar viaje".
   */
  async function cancelarViaje() {
    if (!esEdicion || cancelando) return;
    setCancelando(true);
    setErrorCancelar("");
    try {
      const res = await fetch(`/api/empresas/${slug}/tms/planes`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: plan!.id, estado: "Cancelado" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorCancelar(data.error ?? "No se pudo cancelar el viaje.");
        return;
      }
      setMsg(data.mensaje ?? "Viaje cancelado.");
      setConfirmandoCancelar(false);
      onSaved({ id: plan!.id, fechaPlan: form.fechaPlan });
    } catch {
      setErrorCancelar("Error de conexión.");
    } finally {
      setCancelando(false);
    }
  }

  /** OPS-AJUSTES (sección 4-5) — "Bitácora del viaje", carga bajo demanda. */
  async function cargarBitacora() {
    if (!esEdicion) return;
    const abrir = !mostrarBitacora;
    setMostrarBitacora(abrir);
    if (!abrir || bitacora.length || cargandoBitacora) return;
    setCargandoBitacora(true);
    try {
      const res = await fetch(`/api/empresas/${slug}/tms/planes/${plan!.id}/bitacora`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) setBitacora(data.eventos ?? []);
    } catch {
      /* la sección de bitácora queda vacía, sin bloquear el resto del formulario */
    } finally {
      setCargandoBitacora(false);
    }
  }

  /** PORTAL-HARDENING-2 (corrección final PR #107) — carga candidatos bajo demanda. */
  async function cargarCandidatosVinculo() {
    if (!esEdicion) return;
    const abrir = !mostrarVinculo;
    setMostrarVinculo(abrir);
    if (!abrir || candidatosVinculo != null || cargandoVinculo) return;
    setCargandoVinculo(true);
    setErrorVinculo("");
    try {
      const res = await fetch(`/api/empresas/${slug}/tms/planes/${plan!.id}/vincular-viaje`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) setCandidatosVinculo(data.candidatos ?? []);
      else setErrorVinculo(data.error ?? "No se pudieron cargar los viajes candidatos.");
    } catch {
      setErrorVinculo("No se pudieron cargar los viajes candidatos.");
    } finally {
      setCargandoVinculo(false);
    }
  }

  async function confirmarVincularViaje(viajeId: number) {
    setVinculando(viajeId);
    setErrorVinculo("");
    try {
      const res = await fetch(`/api/empresas/${slug}/tms/planes/${plan!.id}/vincular-viaje`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ viajeId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "No se pudo vincular el viaje.");
      setMsg(data.mensaje ?? "Viaje vinculado.");
      setCandidatosVinculo((prev) => (prev ?? []).filter((c) => c.viajeId !== viajeId));
      setConfirmandoVinculo(null);
    } catch (err) {
      setErrorVinculo(err instanceof Error ? err.message : "No se pudo vincular el viaje.");
    } finally {
      setVinculando(null);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 md:grid-cols-3"
    >
      <div className="md:col-span-3 flex items-center justify-between">
        <p className="text-sm font-medium">
          {esEdicion ? `Editar viaje ${plan!.codigo}` : "Nuevo viaje"}
        </p>
        {onCancel ? (
          <button type="button" onClick={onCancel} className="text-xs text-[var(--muted)] hover:underline">
            Cerrar
          </button>
        ) : null}
      </div>

      {bloqueado ? (
        <p className="md:col-span-3 rounded bg-amber-900/30 px-3 py-2 text-xs text-amber-200">
          Este viaje está &quot;{plan!.estado}&quot; y ya no admite modificaciones desde Programación.
        </p>
      ) : null}
      {mostrarAvisoEnRutaBloqueado(soloNotas, pendienteCierre) ? (
        <p className="md:col-span-3 rounded bg-sky-900/30 px-3 py-2 text-xs text-sky-200">
          El viaje está &quot;En ruta&quot;: no se puede modificar desde Programación mientras dura el viaje.
        </p>
      ) : null}
      {yaCerrado ? (
        <p className="md:col-span-3 rounded bg-slate-800/60 px-3 py-2 text-xs text-[var(--muted)]">
          Viaje cerrado{plan!.cerrado_por ? ` por ${plan!.cerrado_por}` : ""}
          {plan!.cerrado_en ? ` · ${plan!.cerrado_en.replace("T", " ")}` : ""}.
        </p>
      ) : null}

      {pendienteCierre ? (
        <div className="md:col-span-3 space-y-2 rounded-lg border border-amber-700/60 bg-amber-950/20 px-3 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-200">Revisión para cierre</p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-amber-200">
              El piloto ya registró la llegada — pendiente de cierre por Operaciones.
              Puedes corregir tarifa, referencia, regreso estimado, ruta/contacto, piloto,
              unidad, auxiliares y paradas si se registraron mal — el registro técnico de
              Flota (kilometraje, horas, evidencias) no cambia. Una parada que ya tenga
              evidencia no se puede eliminar, solo corregir.
            </p>
            {puedeCerrarViaje && !confirmandoCierre ? (
              <button
                type="button"
                className="rounded bg-amber-700 px-3 py-1.5 text-xs font-medium text-white"
                onClick={() => setConfirmandoCierre(true)}
              >
                Cerrar viaje
              </button>
            ) : null}
          </div>
          {!puedeCerrarViaje ? (
            <p className="text-[11px] text-[var(--muted)]">
              El cierre administrativo lo realiza Operaciones (Jefe/Gerente) — no tienes el permiso
              &quot;Viajes: cerrar administrativamente&quot;.
            </p>
          ) : null}
          {confirmandoCierre ? (
            <div className="space-y-2 rounded border border-amber-700/60 bg-black/20 p-2 text-xs">
              {/* Sección 11 del ticket: texto exacto de confirmación. */}
              <p className="font-medium">
                Esta acción cerrará administrativamente el viaje. Después del cierre quedará disponible para Facturación.
              </p>
              <ul className="grid gap-x-4 gap-y-0.5 text-[11px] text-[var(--muted)] sm:grid-cols-2">
                <li>Código: {plan!.codigo}</li>
                <li>Cliente: {form.clienteNombre || "—"}</li>
                <li>Ruta: {form.rutaCodigo || "—"}</li>
                <li>Destino: {form.lugarDescargaHistorico || descargaDeParadas(paradasForm) || "—"}</li>
                <li>{ETIQUETA_VEHICULO_SOLICITADO}: {textoVehiculoSolicitado(plan!.vehiculo_solicitado_nombre)}</li>
                <li>Unidad: {form.placa || "—"}</li>
                <li>Piloto: {form.pilotoNombre || "—"}</li>
                <li>Auxiliares: {auxiliaresParaResumenCierre([...form.auxiliarNombres, ...form.auxiliarEmpleadoIds.map((id) => auxiliares.find((a) => a.id === id)?.nombre ?? `#${id}`)], plan!.auxiliares?.length ? plan!.auxiliares : (plan!.auxiliar ? plan!.auxiliar.split(",") : []), catalogosCargando).join(", ") || "—"}</li>
                <li>Tarifa comercial (guardada): {tarifaCierre.persistida ?? "— sin tarifa guardada"}{tarifaCierre.editadaSinGuardar ? " · hay una edición SIN GUARDAR en pantalla" : ""}</li>
                <li>Paradas: {paradasForm.filter((p) => p.lugarNombre.trim()).length}</li>
              </ul>
              <p className="text-[11px] text-[var(--muted)]">
                Las evidencias del piloto quedan como respaldo — no bloquean este cierre.
              </p>
              {tarifaCierre.mensaje ? <p data-testid="cierre-tarifa-aviso" className="text-amber-300">{tarifaCierre.mensaje}</p> : null}
              {errorCierre ? <p className="text-red-300">{errorCierre}</p> : null}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={cerrando || !tarifaCierre.puedeCerrar}
                  onClick={() => void confirmarCierre()}
                  className="rounded bg-amber-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                >
                  {cerrando ? "Cerrando…" : "Confirmar cierre"}
                </button>
                <button
                  type="button"
                  className="rounded border border-[var(--border)] px-3 py-1.5 text-xs"
                  onClick={() => {
                    setConfirmandoCierre(false);
                    setErrorCierre("");
                  }}
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {!esEdicion ? (
        <label className="text-xs text-[var(--muted)]">
          Código plan (automático)
          <input className={`${inputCls} mt-1 w-full font-mono`} value={form.codigo} readOnly placeholder="Se genera al guardar…" />
        </label>
      ) : null}
      <label className="text-xs text-[var(--muted)]">
        Fecha
        <input
          type="date"
          className={`${inputCls} mt-1 w-full`}
          value={form.fechaPlan}
          disabled={soloNotas || bloqueado}
          onChange={(e) => setForm((f) => ({ ...f, fechaPlan: e.target.value }))}
        />
      </label>
      {/* OPERACIONES-HORA-12H-1 — UI en formato 12h con AM/PM; internamente
          sigue siendo `HH:mm` (24h) en `form.horaCarga`, sin cambios en el
          payload que se envía al servidor. */}
      <Hora12Input
        label="Hora programada de salida/carga"
        inputClassName={inputCls}
        value={form.horaCarga}
        disabled={soloNotas || bloqueado}
        onChange={(hora24) => setForm((f) => ({ ...f, horaCarga: hora24 }))}
      />

      <div className={soloNotas || bloqueado ? "pointer-events-none opacity-50" : ""}>
        <ClienteSearch
          cargando={catalogosCargando}
          clientes={clientesCat}
          valueNombre={form.clienteNombre}
          valueId={form.clienteId}
          inputClassName={inputCls}
          onChange={({ clienteId, clienteNombre }) => {
            // BUGFIX-PROGRAMACION-CLIENTE-1 — al CAMBIAR realmente de cliente (nunca reutilizar en silencio la ruta
            // de otro cliente): se limpian ruta/tarifa/contacto dependientes, obligando a elegir una ruta válida del
            // NUEVO cliente. Las PARADAS no se tocan (planificación operativa del viaje, puede tener información
            // manual). Si es el mismo cliente (o la primera carga), no se limpia nada.
            const cambioDeVerdad = clienteId !== form.clienteId && (clienteId || form.clienteId);
            setForm((f) => ({
              ...f,
              clienteId, clienteNombre,
              ...(cambioDeVerdad ? {
                rutaId: 0, rutaCodigo: "", tarifaId: 0,
                lugarDescargaHistorico: "", contactoNombreHistorico: "", contactoCargoHistorico: "", contactoTelefonoHistorico: "",
              } : {}),
            }));
            if (cambioDeVerdad) { setTarifasRuta([]); setContactoClienteIdSeleccionado(null); }
          }}
        />
      </div>
      <div className={bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}>
        <RutaSelect
          slug={slug}
          clienteId={form.clienteId}
          value={form.rutaCodigo}
          inputClassName={inputCls}
          onSeleccionar={(ruta) => {
            // PROGRAMACION-PERSISTENCIA — la ruta maestra es solo plantilla: se aplica al elegir una ruta DISTINTA.
            // Re-elegir la misma ruta nunca pisa la hora/destino/paradas ya editados para este viaje.
            if (debeAplicarRuta(form.rutaId, ruta.id)) aplicarRuta(ruta);
          }}
        />
      </div>
      {/* PROGRAMACION-PARADAS-FUENTE — el destino se captura UNA sola vez, en «Paradas del viaje». Esta opción (colapsada)
          solo existe para el caso en que Operaciones necesite en el reporte un texto distinto a la primera descarga. */}
      <details
        open={descReporteAbierta}
        onToggle={(e) => setDescReporteAbierta(e.currentTarget.open)}
        className={`text-xs text-[var(--muted)] md:col-span-2 ${bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}`}
      >
        <summary className="cursor-pointer select-none">Usar descripción distinta en el reporte (opcional)</summary>
        <label className="mt-1 block">
          Descripción del lugar de descarga para el reporte
          <input
            className={`${inputCls} mt-1 w-full`}
            placeholder="Ej. RUTA-A - punto1-punto2-punto3"
            value={form.lugarDescargaHistorico}
            onChange={(e) => setForm((f) => ({ ...f, lugarDescargaHistorico: e.target.value }))}
          />
          <span className="mt-0.5 block text-[10px]">
            Déjalo vacío para que el reporte use la primera descarga/entrega de las paradas (lo normal). Solo se llena si el
            reporte tradicional debe mostrar un texto distinto al de la parada.
          </span>
        </label>
      </details>
      <div className={`md:col-span-3 space-y-2 rounded border border-[var(--border)] p-2 ${bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}`}>
        <p className="text-[11px] font-medium text-[var(--muted)]">
          Contacto operativo — viene del cliente (o de la ruta elegida). El teléfono no se edita
          aquí; se copia tal cual quedará guardado en este viaje.
        </p>

        {contactosCliente.length ? (
          <label className="block text-[11px] text-[var(--muted)]">
            Contacto
            <select
              className={`${inputCls} mt-0.5 block w-full max-w-xs`}
              value={contactoClienteIdSeleccionado ?? ""}
              onChange={(e) => aplicarContactoCliente(Number(e.target.value))}
            >
              <option value="">— Sin contacto —</option>
              {contactosCliente.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                  {c.cargo ? ` (${c.cargo})` : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {form.contactoNombreHistorico ? (
          <div className="rounded bg-black/10 p-2 text-xs">
            <p>Nombre: {form.contactoNombreHistorico}</p>
            <p>Cargo: {form.contactoCargoHistorico || "—"}</p>
            <p>Teléfono: {form.contactoTelefonoHistorico || "Sin teléfono registrado"}</p>
          </div>
        ) : (
          <p className="text-xs text-amber-300">
            {form.clienteId ? "Sin contacto registrado para este cliente." : "Selecciona un cliente o una ruta para ver su contacto."}
          </p>
        )}

        {form.clienteId && (!form.contactoNombreHistorico || !form.contactoTelefonoHistorico) ? (
          <Link
            href={`/e/${slug}/tms#cliente-contactos`}
            target="_blank"
            rel="noreferrer"
            className="inline-block text-[11px] text-sky-300 underline"
          >
            Editar contacto del cliente →
          </Link>
        ) : null}
      </div>
      {esEdicion ? (
        <p className="md:col-span-3 mt-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
          Ajustes operativos
        </p>
      ) : null}
      {/* PROGRAMACION-VIAJES-TERCERIZADOS-1 — Propio (default, compatibilidad
          con el flujo de siempre) usa los catálogos internos tal cual;
          Tercerizado cambia piloto/auxiliares/unidad a captura de texto
          libre (nunca crea empleado/tms_personal ni tms_unidades — ver el
          PATCH dedicado en el backend) y agrega Transportista + Costo
          tercerizado (informativo). El resto del formulario NO cambia de
          estructura. */}
      <label className="text-xs text-[var(--muted)]">
        Tipo de viaje
        <select
          className={`${inputCls} mt-1 w-full`}
          value={form.tipoViaje}
          disabled={bloqueadoParaPreCierre || bloqueado}
          onChange={(e) => setForm((f) => ({ ...f, tipoViaje: e.target.value as "Propio" | "Tercerizado" }))}
        >
          <option value="Propio">Propio</option>
          <option value="Tercerizado">Tercerizado</option>
        </select>
        <span className="mt-0.5 block text-[10px]">
          {form.tipoViaje === "Tercerizado"
            ? "Otra empresa ejecuta el viaje físicamente — el cliente/tarifa/programación siguen siendo tuyos."
            : "Piloto, auxiliares y unidad propios (RRHH/Flota)."}
        </span>
      </label>

      {/* PROGRAMACION-VEHICULO-SOLICITADO — dato COMERCIAL del viaje (Propio y Tercerizado), distinto de la Unidad.
          Mismo gate pre-cierre que la tarifa comercial. Cambiarlo no toca la unidad ni la tarifa (ni viceversa). */}
      <label className={`text-xs text-[var(--muted)] ${bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}`}>
        {ETIQUETA_VEHICULO_SOLICITADO_LARGA} <span aria-hidden="true">*</span>
        <select
          className={`${inputCls} mt-1 w-full`}
          value={form.vehiculoSolicitadoPerfilId}
          disabled={bloqueadoParaPreCierre || bloqueado}
          aria-describedby={msgVehiculo ? "ayuda-vehiculo-solicitado error-vehiculo-solicitado" : "ayuda-vehiculo-solicitado"}
          ref={vehiculoRef}
          required
          aria-required="true"
          aria-invalid={msgVehiculo ? true : undefined}
          onChange={(e) => { setErrorVehiculo(""); setForm((f) => ({ ...f, vehiculoSolicitadoPerfilId: Number(e.target.value) })); }}
        >
          <option value={0}>— Selecciona el vehículo solicitado —</option>
          {opcionesVehiculoSolicitado(vehiculosSolicitables, {
            id: plan?.vehiculo_solicitado_perfil_id ?? null,
            nombre: plan?.vehiculo_solicitado_nombre ?? null,
          }, estadoCatalogos === "listo").map((o) => (
            <option key={o.id} value={o.id}>
              {o.etiqueta}
            </option>
          ))}
        </select>
        <span id="ayuda-vehiculo-solicitado" className="mt-0.5 block text-[10px]">
          {AYUDA_VEHICULO_SOLICITADO}
        </span>
        {esEdicion && !plan!.vehiculo_solicitado_perfil_id && form.vehiculoSolicitadoPerfilId === 0 && !msgVehiculo && exigeVehiculoSolicitadoAlEditar(plan!.estado, pendienteCierre) ? (
          <span className="mt-0.5 block text-[10px] text-amber-500">Este viaje es anterior a esta regla y no tiene vehículo solicitado: selecciónalo para poder guardar cambios.</span>
        ) : null}
        {msgVehiculo ? <span id="error-vehiculo-solicitado" role="alert" className="mt-0.5 block text-[11px] font-medium text-red-500">{msgVehiculo}</span> : null}
      </label>

      {/* FONDOS DIARIOS — empresa requirente del viaje: agrupa los viáticos en UNA solicitud de fondos por fecha y empresa requirente. Opcional; sin ella el viaje no genera solicitud. */}
      {fondosDiarios ? (
        <label className={`text-xs text-[var(--muted)] ${bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}`}>
          Empresa requirente (fondos)
          <select
            className={`${inputCls} mt-1 w-full`}
            value={form.entidadRequirenteId}
            disabled={bloqueadoParaPreCierre || bloqueado}
            aria-describedby="ayuda-entidad-requirente"
            onChange={(e) => setForm((f) => ({ ...f, entidadRequirenteId: Number(e.target.value) }))}
          >
            <option value={0}>— Sin empresa requirente (no genera solicitud de fondos) —</option>
            {entidadesRequirentes.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}
            {plan?.entidad_requirente_id && !entidadesRequirentes.some((e) => e.id === plan.entidad_requirente_id) ? (
              <option value={plan.entidad_requirente_id}>{plan.entidad_requirente_nombre ?? `Empresa #${plan.entidad_requirente_id}`}</option>
            ) : null}
          </select>
          <span id="ayuda-entidad-requirente" className="mt-0.5 block text-[10px]">
            Los viáticos de los viajes del mismo día y empresa requirente se consolidan en una sola solicitud de fondos. El requirente inicial es quien programa (si es de Operaciones) y se puede cambiar en Solicitudes de fondo.
          </span>
        </label>
      ) : null}

      {/* OPS-3.2c: unidad/piloto/auxiliares pasan de `soloNotas` a
          `bloqueadoParaPreCierre` — se habilitan en pendiente de cierre.
          fecha/hora/paradas siguen atadas a `soloNotas` sin cambios. */}
      {form.tipoViaje === "Propio" ? (
        <>
          <div className={bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}>
            <PlacaSelect
              value={form.placa}
              options={unidadesOpciones}
              resumen={resumenFlota}
              inputClassName={inputCls}
              onChange={(placa) => setForm((f) => ({ ...f, placa }))}
              ocupadas={ocupacionUnidades}
              cargando={catalogosCargando}
            />
          </div>
          {/* PROGRAMACION-TC-CAJA-REMOLQUE-1 — TC / caja / remolque: recurso distinto de la
              Unidad, opcional, solo TC clasificados en Flota. Mismo comportamiento de
              disponibilidad que Unidad: asignado ese día -> visible pero deshabilitado. */}
          <div className={bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}>
            <PlacaSelect
              value={form.tcPlaca}
              options={tcOpciones}
              inputClassName={inputCls}
              onChange={(tcPlaca) => setForm((f) => ({ ...f, tcPlaca }))}
              ocupadas={ocupacionTcs}
              cargando={catalogosCargando}
              label="TC (buscar placa/marca/modelo)"
              ayuda="Opcional · solo TC clasificados en Flota"
              placeholderVacio="Sin TC registrados…"
            />
          </div>
          <div className={bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}>
            <PilotoSelect
              pilotos={pilotosParaPrincipal}
              empleadoId={form.pilotoEmpleadoId}
              nombre={form.pilotoNombre}
              inputClassName={inputCls}
              onChange={({ empleadoId, nombre }) => setForm((f) => ({ ...f, pilotoEmpleadoId: empleadoId, pilotoNombre: nombre }))}
              ocupados={ocupacionPersonal}
              cargando={catalogosCargando}
            />
          </div>

          {/* PILOTO EXTRA (máximo 1, solo viajes Propios): el mismo catálogo RRHH y las mismas reglas de disponibilidad que el
              principal, sin texto libre. No se muestra fila vacía si no se pide. */}
          <div className={`md:col-span-2 ${bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}`}>
            {form.mostrarPilotoExtra && (
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <PilotoSelect
                    pilotos={pilotosParaExtra}
                    empleadoId={form.pilotoExtraEmpleadoId}
                    nombre={form.pilotoExtraNombre}
                    inputClassName={inputCls}
                    etiqueta="Piloto extra"
                    soloCatalogo
                    onChange={({ empleadoId, nombre }) => setForm((f) => ({ ...f, pilotoExtraEmpleadoId: empleadoId, pilotoExtraNombre: nombre }))}
                    ocupados={ocupacionPersonal}
                  />
                </div>
                <button
                  type="button"
                  className="mb-1 rounded border border-[var(--border)] px-2 py-1.5 text-xs text-red-300"
                  onClick={() => setForm((f) => ({ ...f, mostrarPilotoExtra: false, pilotoExtraEmpleadoId: 0, pilotoExtraNombre: "" }))}
                >
                  Quitar
                </button>
              </div>
            )}
            {!form.mostrarPilotoExtra && (
              <button
                type="button"
                className="rounded border border-[var(--border)] px-2 py-1.5 text-xs text-[var(--muted)] hover:bg-[var(--nav-hover)]"
                onClick={() => setForm((f) => ({ ...f, mostrarPilotoExtra: true }))}
              >
                + Agregar piloto extra
              </button>
            )}
          </div>

          <div
            className={`md:col-span-3 rounded border border-[var(--border)] p-3 ${
              bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""
            }`}
          >
            <AuxiliaresSelect
              auxiliares={auxiliares}
              empleadoIds={form.auxiliarEmpleadoIds}
              nombresLibres={form.auxiliarNombres}
              max={8}
              inputClassName={inputCls}
              onChange={({ empleadoIds, nombresLibres }) =>
                setForm((f) => ({ ...f, auxiliarEmpleadoIds: empleadoIds, auxiliarNombres: nombresLibres }))
              }
              ocupados={ocupacionPersonal}
            />
          </div>
        </>
      ) : (
        <div
          className={`md:col-span-3 grid grid-cols-1 gap-2 rounded border border-amber-700/60 bg-amber-950/10 p-2 md:grid-cols-2 ${
            bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""
          }`}
        >
          <label className="text-xs text-[var(--muted)]">
            Piloto (texto libre — no consulta RRHH)
            <input
              className={`${inputCls} mt-1 w-full`}
              placeholder="Ej. Juan Pérez - Transportes XYZ"
              value={form.pilotoExternoNombre}
              onChange={(e) => setForm((f) => ({ ...f, pilotoExternoNombre: e.target.value }))}
            />
          </label>
          <label className="text-xs text-[var(--muted)]">
            Transportista / proveedor
            <input
              className={`${inputCls} mt-1 w-full`}
              placeholder="Ej. Transportes Pérez, S.A."
              value={form.transportistaExterno}
              onChange={(e) => setForm((f) => ({ ...f, transportistaExterno: e.target.value }))}
            />
          </label>
          <label className="text-xs text-[var(--muted)]">
            Unidad / placa (texto libre — no consulta Flota)
            <input
              className={`${inputCls} mt-1 w-full font-mono uppercase`}
              placeholder="Ej. C-987XYZ"
              value={form.unidadExternaPlaca}
              onChange={(e) => setForm((f) => ({ ...f, unidadExternaPlaca: e.target.value.toUpperCase() }))}
            />
          </label>
          <label className="text-xs text-[var(--muted)]">
            Descripción de la unidad
            <input
              className={`${inputCls} mt-1 w-full`}
              placeholder="Ej. Camión 5 toneladas"
              value={form.unidadExternaDescripcion}
              onChange={(e) => setForm((f) => ({ ...f, unidadExternaDescripcion: e.target.value }))}
            />
          </label>
          <label className="text-xs text-[var(--muted)] md:col-span-2">
            Auxiliares externos (uno por línea — no consulta RRHH)
            <textarea
              rows={3}
              className={`${inputCls} mt-1 w-full`}
              placeholder={"Pedro López\nCarlos Gómez"}
              value={form.auxiliaresExternosTexto}
              onChange={(e) => setForm((f) => ({ ...f, auxiliaresExternosTexto: e.target.value }))}
            />
          </label>
          <label className="text-xs text-[var(--muted)]">
            TC externo (texto libre — no consulta Flota)
            <input
              className={`${inputCls} mt-1 w-full font-mono uppercase`}
              placeholder="Ej. TC-778"
              value={form.tcExternoPlaca}
              onChange={(e) => setForm((f) => ({ ...f, tcExternoPlaca: e.target.value.toUpperCase() }))}
            />
          </label>
          <label className="text-xs text-[var(--muted)]">
            Costo tercerizado (opcional — control interno)
            <input
              type="number"
              min="0"
              step="0.01"
              className={`${inputCls} mt-1 w-full`}
              placeholder="Q0.00"
              value={form.costoTercerizado}
              onChange={(e) => setForm((f) => ({ ...f, costoTercerizado: e.target.value }))}
            />
          </label>
          <p className="text-[10px] text-[var(--muted)] md:col-span-2">
            Nunca crea empleados en RRHH ni unidades en Flota — se guarda solo como texto de este viaje.
            No genera viáticos ni valida disponibilidad interna (el recurso no pertenece a tus catálogos).
          </p>
        </div>
      )}

      {/* OPS-AJUSTES (sección 3) — motivo obligatorio, solo visible cuando
          piloto/unidad/auxiliares realmente cambian respecto al plan
          original (cambioSensible). El backend lo vuelve a exigir. */}
      {cambioSensible || cuadrillaCambio ? (
        <div className="md:col-span-3 space-y-1 rounded border border-amber-700/60 bg-amber-950/10 p-2 text-xs">
          <label className="block text-[var(--muted)]">
            Motivo del cambio (piloto/unidad/auxiliares)
            <select
              className={`${inputCls} mt-0.5 w-full`}
              value={motivoPreset}
              onChange={(e) => setMotivoPreset(e.target.value)}
            >
              <option value="">{asignacionInicial ? `${MOTIVO_ASIGNACION_INICIAL} (primera asignación)` : "Selecciona un motivo…"}</option>
              {MOTIVOS_PRESET.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="block text-[var(--muted)]">
            {motivoPreset === "Otro" ? "Detalle (obligatorio)" : "Detalle adicional (opcional)"}
            <input
              className={`${inputCls} mt-0.5 w-full`}
              value={motivoTexto}
              onChange={(e) => setMotivoTexto(e.target.value)}
            />
          </label>
        </div>
      ) : null}

      <CuadrillaSelect integrantes={cuadrilla} empleados={empleadosCuadrilla} ocupados={ocupacionPersonal}
        excluidos={[form.pilotoEmpleadoId, form.mostrarPilotoExtra ? form.pilotoExtraEmpleadoId : 0, ...form.auxiliarEmpleadoIds]}
        disabled={bloqueadoParaPreCierre || bloqueado} onChange={setCuadrilla} />
      <label className={`text-xs text-[var(--muted)] ${soloNotas || bloqueado ? "pointer-events-none opacity-50" : ""}`}>
        Tipo de traslado
        <input
          className={`${inputCls} mt-1 w-full`}
          value={form.tipoTraslado}
          placeholder="Ej. Carga completa, paquetería…"
          onChange={(e) => setForm((f) => ({ ...f, tipoTraslado: e.target.value }))}
        />
      </label>
      <div className={bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}>
        {/* OPERACIONES-HORA-12H-1 ("Regreso estimado") — UI en fecha +
            hora 12h con AM/PM (reutiliza Hora12Input tal cual);
            internamente `form.regresoEstimado` sigue siendo EXACTAMENTE
            "YYYY-MM-DDTHH:mm" — mismo contrato que valida la API (regex
            en .../tms/planes/route.ts) y que usa la comparación
            lexicográfica de más abajo (salidaProgramada). Sin cambios en
            esos dos puntos. */}
        <FechaHora12Input
          label="Regreso estimado (opcional)"
          inputClassName={inputCls}
          value={form.regresoEstimado}
          onChange={(value) => setForm((f) => ({ ...f, regresoEstimado: value }))}
        />
        <span className="mt-0.5 block text-[10px] text-[var(--muted)]">
          Si no se conoce todavía, puede dejarse vacío. El regreso real se registrará automáticamente cuando
          finalice el viaje.
        </span>
      </div>
      {tarifasRuta.length ? (
        <label className={`text-xs text-[var(--muted)] ${bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}`}>
          Tarifa de la ruta
          <select
            className={`${inputCls} mt-1 w-full`}
            value={form.tarifaId}
            onChange={(e) => {
              const id = Number(e.target.value);
              const t = tarifasRuta.find((x) => x.id === id);
              setForm((f) => ({
                ...f,
                tarifaId: id,
                tarifaComercial: t ? String(t.monto) : f.tarifaComercial,
              }));
            }}
          >
            <option value={0}>— Sin tarifa del catálogo (monto manual) —</option>
            {tarifasRuta.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nombre} · {t.moneda} {t.monto.toLocaleString("es-GT", { minimumFractionDigits: 2 })}
                {t.predeterminada ? " (predeterminada)" : ""}
              </option>
            ))}
          </select>
          <span className="mt-0.5 block text-[10px]">
            El monto de abajo se toma de la tarifa elegida — puedes ajustarlo para este viaje sin cambiar la tarifa maestra.
          </span>
        </label>
      ) : null}
      <label className={`text-xs text-[var(--muted)] ${bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""}`}>
        {tarifasRuta.length ? "Monto del viaje (GTQ) — override" : "Tarifa comercial (GTQ)"}
        <input
          type="number"
          min="0"
          step="0.01"
          className={`${inputCls} mt-1 w-full`}
          value={form.tarifaComercial}
          onChange={(e) => setForm((f) => ({ ...f, tarifaComercial: e.target.value }))}
        />
      </label>
      {esEdicion ? (
        <div className="md:col-span-3 space-y-1.5 text-xs text-[var(--muted)]">
          {/*
            OPS-AJUSTES (sección 7) — el <select> libre de estado se retira:
            permitía elegir "En ruta" (responsabilidad exclusiva del piloto
            desde Portal) o "Cancelado" como cualquier otro valor, sin una
            confirmación explícita. "Cerrado"/"Descargado" ya no eran
            seleccionables (OPS-1). Ahora solo quedan dos acciones directas:
            - "Marcar como Cargado" (Programado → Cargado, opcional — Programado
              → En ruta directo desde Portal sigue siendo válido, sección 7).
            - "Cancelar viaje" (control administrativo YA existente en el
              backend, reutilizado, con confirmación explícita).
          */}
          <p>Estado actual: <span className="font-medium text-[var(--foreground)]">{plan!.estado}</span></p>
          <div className="flex flex-wrap gap-2">
            {plan!.estado === "Programado" ? (
              <button
                type="button"
                disabled={marcandoCargado}
                onClick={() => void marcarCargado()}
                className="rounded border border-[var(--border)] px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                {marcandoCargado ? "Marcando…" : "Marcar como Cargado"}
              </button>
            ) : null}
            {!bloqueado && plan!.estado !== "Cancelado" && !confirmandoCancelar ? (
              <button
                type="button"
                onClick={() => setConfirmandoCancelar(true)}
                className="rounded border border-rose-800/60 px-3 py-1.5 text-xs font-medium text-rose-300"
              >
                Cancelar viaje
              </button>
            ) : null}
          </div>
          {confirmandoCancelar ? (
            <div className="space-y-2 rounded border border-rose-800/60 bg-black/20 p-2">
              <p>Esta acción cancelará administrativamente el viaje. No podrá reactivarse desde aquí.</p>
              {errorCancelar ? <p className="text-red-300">{errorCancelar}</p> : null}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={cancelando}
                  onClick={() => void cancelarViaje()}
                  className="rounded bg-rose-800 px-3 py-1.5 font-medium text-white disabled:opacity-50"
                >
                  {cancelando ? "Cancelando…" : "Confirmar cancelación"}
                </button>
                <button
                  type="button"
                  className="rounded border border-[var(--border)] px-3 py-1.5"
                  onClick={() => { setConfirmandoCancelar(false); setErrorCancelar(""); }}
                >
                  Volver
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* OPS-3.2d: paradas pasan de `soloNotas` a `bloqueadoParaPreCierre` —
          se habilitan en pendiente de cierre (backend las guarda por
          identidad, sin romper evidencias ya asociadas a una parada
          existente). fecha/hora siguen atadas a `soloNotas` sin cambios. */}
      <div
        className={`md:col-span-3 space-y-2 rounded border border-[var(--border)] p-3 ${
          bloqueadoParaPreCierre || bloqueado ? "pointer-events-none opacity-50" : ""
        }`}
      >
        <p className="text-xs font-medium">Paradas del viaje</p>
        <p className="text-[10px] text-[var(--muted)]">
          Las paradas definen el lugar de carga y los destinos del viaje. El primer punto de carga y la primera
          descarga/entrega se usan también en los reportes y el Portal del piloto.
        </p>

        {form.clienteId ? (
          <div className="rounded border border-[var(--border)] bg-black/10 p-2">
            <p className="text-[11px] text-[var(--muted)]">
              {ubicacionesCliente.length
                ? `${ubicacionesCliente.length} ubicación(es) guardada(s) de ${form.clienteNombre || "este cliente"} — elígelas en el selector de cada fila.`
                : `Sin ubicaciones guardadas de ${form.clienteNombre || "este cliente"} todavía.`}
            </p>
            <div className="mt-1">
              <button
                type="button"
                className="rounded border border-[var(--border)] px-2 py-1 text-xs text-[var(--muted)] hover:border-[var(--accent)]/60"
                onClick={() => setMostrarNuevaUbicacion((v) => !v)}
              >
                {mostrarNuevaUbicacion ? "Cancelar" : "+ Guardar nueva ubicación"}
              </button>
            </div>
            {mostrarNuevaUbicacion ? (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="text-[11px] text-[var(--muted)]">
                  Nombre/alias
                  <input
                    className={`${inputCls} mt-0.5 block w-40`}
                    placeholder="Ej. Bodega Central"
                    value={nuevaUbicacion.nombre}
                    onChange={(e) => setNuevaUbicacion((n) => ({ ...n, nombre: e.target.value }))}
                  />
                </label>
                <label className="text-[11px] text-[var(--muted)]">
                  Dirección
                  <input
                    className={`${inputCls} mt-0.5 block w-56`}
                    value={nuevaUbicacion.direccion}
                    onChange={(e) => setNuevaUbicacion((n) => ({ ...n, direccion: e.target.value }))}
                  />
                </label>
                <button
                  type="button"
                  disabled={guardandoUbicacion}
                  onClick={() => void guardarNuevaUbicacion()}
                  className="rounded bg-[var(--accent)] px-2 py-1 text-xs text-white disabled:opacity-50"
                >
                  {guardandoUbicacion ? "Guardando…" : "Guardar ubicación"}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {paradasForm.map((p, idx) => (
          <div key={idx} className="flex flex-wrap items-center gap-2">
            <span className="w-6 text-xs text-[var(--muted)]">{idx + 1}.</span>
            <input
              className={`${inputCls} min-w-[160px] flex-1`}
              value={p.lugarNombre}
              onChange={(e) =>
                setParadasForm((list) =>
                  list.map((x, i) =>
                    // Escribir a mano desvincula la fila de la ubicación guardada
                    // que tuviera antes — lugarNombre vuelve a ser texto libre.
                    i === idx ? { ...x, lugarNombre: e.target.value, clienteUbicacionId: null } : x,
                  ),
                )
              }
            />
            <select
              className={inputCls}
              value={p.tipo}
              onChange={(e) =>
                setParadasForm((list) => list.map((x, i) => (i === idx ? { ...x, tipo: e.target.value as ParadaForm["tipo"] } : x)))
              }
            >
              <option value="Carga">Carga</option>
              <option value="Descarga">Descarga</option>
              <option value="Entrega">Entrega (legado)</option>
            </select>
            {form.clienteId ? (
              <select
                className={`${inputCls} max-w-[200px]`}
                value={p.clienteUbicacionId ?? ""}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  if (id) seleccionarUbicacionParaFila(idx, id);
                }}
                title="Rellena esta fila con una ubicación guardada del cliente — no cambia el tipo Carga/Descarga/Entrega."
              >
                <option value="">— Ubicación guardada —</option>
                {ubicacionesParaFila(p.tipo).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nombre} ({u.tipo === "AMBOS" ? "Carga/Entrega" : u.tipo === "CARGA" ? "Carga" : "Entrega"})
                  </option>
                ))}
              </select>
            ) : null}
            <label className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={p.requiereEvidencia}
                onChange={(e) =>
                  setParadasForm((list) => list.map((x, i) => (i === idx ? { ...x, requiereEvidencia: e.target.checked } : x)))
                }
              />
              Evidencia
            </label>
            <button type="button" className="text-xs text-red-300" onClick={() => setParadasForm((list) => list.filter((_, i) => i !== idx))}>
              Quitar
            </button>
          </div>
        ))}
        <button
          type="button"
          className="rounded bg-[#334155] px-2 py-1 text-xs text-white"
          onClick={() => setParadasForm((list) => [...list, { lugarNombre: "", tipo: "Descarga", requiereEvidencia: true }])}
        >
          + Agregar parada
        </button>
      </div>

      {esEdicion ? <NotificarPersonal plan={plan!} /> : null}

      {/* PROGRAMACION-RECHAZADO-AVISO-1 — aviso NO bloqueante: alguna
          persona (re)asignada ya tiene un viático RECHAZADO para ESTE
          MISMO viaje/plan. RECHAZADO sigue siendo terminal — este aviso
          solo explica por qué no se generó un viático nuevo para esa
          persona; la asignación operativa del viaje sigue guardada
          normalmente. Se agrupan todos los colaboradores en un solo
          bloque (nunca uno por render). */}
      {avisosRechazoPlan.length ? (
        <div className="md:col-span-3 rounded-lg border border-amber-700/40 bg-amber-950/10 p-3 text-sm">
          <p className="font-medium text-amber-300">Viático rechazado</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--muted)]">
            {avisosRechazoPlan.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Si necesita un nuevo viático, debe corresponder a un viaje/plan distinto.
          </p>
        </div>
      ) : null}

      {esEdicion ? (
        <div className="md:col-span-3 space-y-2">
          <ViaticosPanel key={viaticosVersion} slug={slug} planId={plan!.id} onMontosChange={setMontosViaticosGuardados} />
          {/* PREVISUALIZACIÓN (no persistida): personal que el formulario ya asignó y el viaje guardado todavía no (p. ej. un piloto extra
              recién agregado). Se muestra al instante, sin recargar; al guardar, el servidor crea su viático y el panel lo trae persistido.
              Quien ya está guardado nunca aparece aquí (no se duplica con el viático real). */}
          {previewViaticosEdicion.length ? (
            <div className="rounded border border-dashed border-[var(--border)] p-2 text-xs" data-preview-viaticos>
              <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted)]">Viáticos por crear al guardar</p>
              {previewViaticosEdicion.map((f) => (
                <div key={f.key} className="mt-1 flex flex-wrap items-center gap-3">
                  <div className="min-w-[140px] flex-1">
                    <p className="text-sm">{f.nombre}</p>
                    <p className="text-[10px] text-[var(--muted)]">{f.rol}</p>
                  </div>
                  <p className="text-[11px] text-[var(--muted)]">Sugerido Q{f.sugerido.toFixed(2)} · se crea al guardar; luego puedes ajustar el monto en la lista de arriba.</p>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="md:col-span-3 space-y-2 rounded border border-[var(--border)] p-3">
          <p className="text-xs font-medium">Viáticos del viaje</p>
          {filasViaticos.length ? (
            <div className="space-y-2">
              {[{ titulo: tituloGrupoPilotos(gruposViaticos.pilotos.length), filas: gruposViaticos.pilotos }, { titulo: "Auxiliares", filas: gruposViaticos.auxiliares }]
                .filter((g) => g.filas.length)
                .map((g) => (
              <div key={g.titulo} className="space-y-2" data-grupo-viaticos={g.titulo}>
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted)]">{g.titulo}</p>
                {g.filas.map((f) => (
                <div key={f.key} className="flex flex-wrap items-center gap-3 rounded border border-[var(--border)] p-2 text-xs">
                  <div className="min-w-[140px] flex-1">
                    <p className="text-sm">{f.nombre}</p>
                    <p className="text-[10px] text-[var(--muted)]">{f.rol}</p>
                  </div>
                  <div className="text-[11px] text-[var(--muted)]">
                    Sugerido
                    <br />
                    Q{f.sugerido.toFixed(2)}
                  </div>
                  {f.empleadoId != null ? (
                    <label className="text-[11px] text-[var(--muted)]">
                      Asignado
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={`${inputCls} mt-0.5 block w-24`}
                        value={viaticosMontos[f.key] ?? String(f.sugerido)}
                        onChange={(e) => setViaticosMontos((m) => ({ ...m, [f.key]: e.target.value }))}
                      />
                    </label>
                  ) : (
                    <p className="text-[11px] text-[var(--muted)]">
                      Usará el sugerido (Q{f.sugerido.toFixed(2)}) — el ajuste inicial solo aplica a personal de RRHH.
                    </p>
                  )}
                </div>
                ))}
              </div>
              ))}
              <p className="text-[10px] text-[var(--muted)]">
                Se guarda junto con el viaje. Mientras el viático esté PROGRAMADO puede seguir ajustándose desde aquí; una vez AUTORIZADO queda bloqueado.
              </p>
            </div>
          ) : (
            <p className="text-xs text-[var(--muted)]">Selecciona piloto y/o auxiliares para definir sus viáticos.</p>
          )}
        </div>
      )}

      {/* Resumen automático del viaje (solo visual: se recalcula al editar; lo persistido sigue siendo el guardado del viaje). */}
      {form.tipoViaje === "Propio" && (resumenViaje.totalGeneral > 0 || filasViaticos.length > 0 || esEdicion) ? (
        <div className="md:col-span-3 flex flex-wrap gap-x-6 gap-y-1 rounded border border-[var(--border)] p-3 text-xs" data-resumen-fondos-viaje>
          <span>Total de viáticos: <strong>Q{formatoQ(resumenViaje.totalViaticos)}</strong></span>
          <span>Total de otros fondos: <strong>Q{formatoQ(resumenViaje.totalOtros)}</strong></span>
          <span>Total general del viaje: <strong>Q{formatoQ(resumenViaje.totalGeneral)}</strong></span>
        </div>
      ) : null}

      {/* FONDOS DIARIOS Fase 3 — «Otros fondos del viaje», debajo de los viáticos. Solo con la migración aplicada y para viajes Propios. */}
      {otrosCatalogo && form.tipoViaje === "Propio" ? (
        <OtrosFondosViaje
          slug={slug}
          items={otrosFondos}
          onChange={setOtrosFondos}
          catalogo={otrosCatalogo}
          empleadosDelViaje={[form.pilotoEmpleadoId, form.mostrarPilotoExtra ? form.pilotoExtraEmpleadoId : null, ...form.auxiliarEmpleadoIds].filter((x): x is number => typeof x === "number" && x > 0)}
          habilitado={form.entidadRequirenteId > 0}
          deshabilitado={bloqueadoParaPreCierre || bloqueado}
        />
      ) : null}

      {/* OPS-AJUSTES (sección 4) — "Bitácora del viaje": visible en
          cualquier estado, incluido Cerrado (sección 12: "Bitácora sigue
          visible"). Reutiliza la auditoría existente, sin tabla nueva. */}
      {esEdicion ? (
        <div className="md:col-span-3 rounded border border-[var(--border)] p-3 text-xs">
          <button type="button" className="font-semibold uppercase tracking-wide text-[var(--muted)]" onClick={() => void cargarBitacora()}>
            {mostrarBitacora ? "▾" : "▸"} Bitácora del viaje
          </button>
          {mostrarBitacora ? (
            cargandoBitacora ? (
              <p className="mt-2 text-[var(--muted)]">Cargando…</p>
            ) : !bitacora.length ? (
              <p className="mt-2 text-[var(--muted)]">Sin cambios registrados todavía.</p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {bitacora.map((ev) => (
                  <li key={ev.id} className="border-t border-[var(--border)] pt-1.5 first:border-t-0 first:pt-0">
                    <p className="text-[10px] text-[var(--muted)]">{ev.creadoEn} · {ev.usuario ?? "—"}</p>
                    <p>{ev.detalle}</p>
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </div>
      ) : null}

      {/* PORTAL-HARDENING-2 (corrección final PR #107) — "Vincular viaje
          técnico": solo visible con permiso administrativo (UX; la
          autoridad real la valida el endpoint). Reemplaza el aviso vacío
          que antes prometía un vínculo manual inexistente. */}
      {esEdicion && puedeVincularViaje ? (
        <div className="md:col-span-3 rounded border border-[var(--border)] p-3 text-xs">
          <button type="button" className="font-semibold uppercase tracking-wide text-[var(--muted)]" onClick={() => void cargarCandidatosVinculo()}>
            {mostrarVinculo ? "▾" : "▸"} Vincular viaje técnico
          </button>
          {mostrarVinculo ? (
            <div className="mt-2">
              <p className="text-[var(--muted)]">
                Viajes técnicos de Flota sin plan vinculado, con el mismo piloto, unidad y fecha de este plan.
              </p>
              {errorVinculo ? <p className="mt-2 text-red-300">{errorVinculo}</p> : null}
              {cargandoVinculo ? (
                <p className="mt-2 text-[var(--muted)]">Cargando…</p>
              ) : !candidatosVinculo?.length ? (
                <p className="mt-2 text-[var(--muted)]">No hay viajes técnicos compatibles sin vincular.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {candidatosVinculo.map((c) => (
                    <li key={c.viajeId} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2 first:border-t-0 first:pt-0">
                      {/* OPERACIONES-HORA-12H-1 (Grupo C, corrección
                          post-revisión PR #264) — c.horaSalida es un
                          DATETIME real de flota_viajes; la consulta que
                          arma estos candidatos ya filtra por
                          DATE(v.hora_salida) = fecha del plan (mismo
                          día siempre), así que solo se muestra la HORA
                          (horaCorta de rrhh/dates.ts ya normaliza
                          Date/string/ISO antes de convertir a 12h) —
                          repetir la fecha aquí sería redundante con la
                          fecha del plan que ya se ve en el resto del
                          formulario. */}
                      <span>Viaje técnico #{c.viajeId} · {c.placa} · salida {formatearHora12(horaCorta(c.horaSalida))}</span>
                      {confirmandoVinculo === c.viajeId ? (
                        <span className="flex items-center gap-2">
                          <span>Vincular el viaje técnico #{c.viajeId} con {plan?.codigo}. Esta acción no cambia el estado del plan.</span>
                          <button type="button" className="rounded bg-[var(--accent)] px-2 py-1 text-white disabled:opacity-50" disabled={vinculando === c.viajeId} onClick={() => void confirmarVincularViaje(c.viajeId)}>
                            {vinculando === c.viajeId ? "Vinculando…" : "Confirmar"}
                          </button>
                          <button type="button" className="rounded border border-[var(--border)] px-2 py-1" onClick={() => setConfirmandoVinculo(null)}>Cancelar</button>
                        </span>
                      ) : (
                        <button type="button" className="rounded border border-[var(--border)] px-2 py-1" onClick={() => setConfirmandoVinculo(c.viajeId)}>Vincular</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {catalogosCargando ? <p data-testid="catalogos-cargando" className="md:col-span-3 text-xs text-[var(--muted)]">{MSG_CATALOGOS_CARGANDO}</p> : null}
      {estadoCatalogos === "error" ? <p data-testid="catalogos-error" className="md:col-span-3 text-sm text-amber-300">{MSG_CATALOGOS_ERROR}</p> : null}
      {error ? <p className="md:col-span-3 text-sm text-red-300">{error}</p> : null}
      {errores.length ? <div className="md:col-span-3"><ErroresFormulario errores={errores} /></div> : null}
      {msg ? <p className="md:col-span-3 text-sm text-emerald-300">{msg}</p> : null}

      <button
        type="submit"
        disabled={saving || bloqueado || !puedeGuardarConCatalogos(estadoCatalogos)}
        className="md:col-span-3 rounded bg-[var(--accent)] px-3 py-1.5 text-sm text-white disabled:opacity-50"
      >
        {saving ? "Guardando…" : catalogosCargando ? "Cargando catálogos…" : esEdicion ? "Guardar cambios" : "Crear viaje"}
      </button>
    </form>
  );
}
