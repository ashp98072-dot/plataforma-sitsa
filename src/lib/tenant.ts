import { NextResponse } from "next/server";
import {
  empresasParaUsuario,
  obtenerEmpresaPorSlug,
  type Empresa,
} from "./empresas";
import { derivarModulosEmpresa } from "./roles";
import { tieneAccionCatalogo, tienePermisoBase, tienePermisoOperativo } from "./permisos-catalogo";
import { capacidadesFacturacion } from "./facturacion/capacidades";
import { puedeUsarPortalesProveedores } from "./proveedores/acceso";
import {
  puedeEditarModulo,
  modulosPorRol,
  type Modulo,
  type RolGlobal,
} from "./roles";
import {
  createSessionToken,
  getSession,
  setSessionCookie,
  type SessionPayload,
} from "./session";
import {
  esFlotaSubmodulo,
  esPlataformaPermisible,
  esRrhhSubmodulo,
  modulosPlataformaDesdePermisos,
  permisosEfectivos,
  tienePermiso,
  type AccionPermiso,
  type PermisoModulo,
  type FlotaSubmodulo,
  type RrhhSubmodulo,
} from "./permisos";
import { actorDesdeSesion, puedeUsarEntregas } from "./entregas/actor";
import type { ActorEntrega } from "./entregas/reglas";
import { puedeCombustible, type AccionCombustible } from "./flota/combustible-permisos";

type Ok = { session: SessionPayload; empresa: Empresa; error?: undefined };
type Fail = { session?: undefined; empresa?: undefined; error: NextResponse };

export async function requireTenantPortalesProveedores(slug: string, accion: AccionPermiso = "ver"): Promise<(Ok & { permisos: PermisoModulo[] }) | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;
  if (tenant.session.rol === "Admin") return { ...tenant, permisos: [] };
  const permisos = await permisosEfectivos(tenant.session.id, tenant.session.rol);
  if (!puedeUsarPortalesProveedores(tenant.session.rol) || !tienePermisoBase(permisos, "proveedor_portales") ||
      !tienePermiso(permisos, "proveedor_portales", accion)) {
    return { error: NextResponse.json({error:"Sin permiso para accesos proveedores."},{status:403}) };
  }
  return { ...tenant, permisos };
}

export async function requireTenantProgramacionExportar(slug: string): Promise<Ok | Fail> {
  const guard = await requireTenantProgramacionOTms(slug, "ver");
  if (guard.error || guard.session.rol === "Admin") return guard;
  const permisos = await permisosEfectivos(guard.session.id, guard.session.rol);
  if (!tieneAccionCatalogo(permisos,"programacion","exportar")) {
    return { error: NextResponse.json({error:"Sin permiso para exportar Programación."},{status:403}) };
  }
  return guard;
}

/** Multas tiene permiso propio: nunca hereda autoridad de TMS/Flota. */
export async function requireTenantMultas(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;
  const { session, empresa } = tenant;
  if (session.rol === "Admin") return tenant;
  const modulos = empresa.modulos.length ? empresa.modulos : modulosPorRol(session.rol);
  if (!modulos.includes("tms")) {
    return { error: NextResponse.json({ error: "Esta empresa no tiene el módulo TMS." }, { status: 403 }) };
  }
  const permisos = await permisosEfectivos(session.id, session.rol);
  if (!tienePermiso(permisos, "multas", accion)) {
    return { error: NextResponse.json({ error: `Sin permiso para ${accion} multas.` }, { status: 403 }) };
  }
  return tenant;
}

export async function requireTenant(slug: string, opciones: { soloLectura?: boolean } = {}): Promise<Ok | Fail> {
  const session = await getSession();
  if (!session) {
    return {
      error: NextResponse.json({ error: "No autenticado." }, { status: 401 }),
    };
  }

  // Empresa + lista de acceso en paralelo (misma latencia, menos round-trips).
  const [empresa, permitidas] = await Promise.all([
    obtenerEmpresaPorSlug(slug),
    empresasParaUsuario({
      usuarioId: session.id,
      rol: session.rol,
      accesoTodas: Boolean(session.accesoTodas),
    }),
  ]);
  if (!empresa || !empresa.activa) {
    return {
      error: NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 }),
    };
  }
  if (!permitidas.some((e) => e.id === empresa.id)) {
    return {
      error: NextResponse.json({ error: "Sin acceso a esta empresa." }, { status: 403 }),
    };
  }

  if (!opciones.soloLectura && session.empresaId !== empresa.id) {
    const token = await createSessionToken({
      ...session,
      empresaId: empresa.id,
      empresaSlug: empresa.slug,
      empresaNombre: empresa.nombre,
    });
    await setSessionCookie(token);
    session.empresaId = empresa.id;
    session.empresaSlug = empresa.slug;
    session.empresaNombre = empresa.nombre;
  }

  return { session, empresa };
}

export async function requireTenantModulo(
  slug: string,
  modulo: Modulo,
  editar = false,
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const rolMods = modulosPorRol(session.rol);
  const empresaMods = empresa.modulos.length ? empresa.modulos : rolMods;
  const empresaOk =
    empresaMods.includes(modulo) ||
    modulo === "usuarios" ||
    modulo === "gerencia";

  const perms = await permisosEfectivos(
    session.id,
    session.rol as RolGlobal,
  );
  const accion: AccionPermiso = editar ? "editar" : "ver";
  const porRol = rolMods.includes(modulo);
  const porPermiso =
    tienePermiso(perms, modulo, accion) ||
    (modulo === "rrhh" &&
      perms.some(
        (p) =>
          esRrhhSubmodulo(p.modulo) &&
          tienePermiso(perms, p.modulo, accion),
      )) ||
    (modulo !== "rrhh" &&
      modulosPlataformaDesdePermisos(perms).includes(modulo));

  // Si hay matriz de permisos, un módulo de plataforma desmarcado no se
  // abre por rol (menú y API alineados).
  if (
    perms.length > 0 &&
    esPlataformaPermisible(modulo) &&
    !tienePermiso(perms, modulo, "ver")
  ) {
    return {
      error: NextResponse.json({ error: "Sin permiso de módulo." }, { status: 403 }),
    };
  }

  if (!empresaOk || (!porRol && !porPermiso)) {
    return {
      error: NextResponse.json({ error: "Sin permiso de módulo." }, { status: 403 }),
    };
  }

  if (editar) {
    const accionGeneral = modulo === "cms" ? "publicar" : "gestionar";
    const usaAccionGeneral = ["tms","reciclaje","tarimas","cms"].includes(modulo);
    if (usaAccionGeneral &&
        !tieneAccionCatalogo(perms,modulo,accionGeneral)) {
      return { error: NextResponse.json({ error: "Solo lectura." }, { status: 403 }) };
    }
    // Contabilidad: una revocación explícita no se recupera por el rol.
    // Mantiene el contrato legado crear O editar de este guard, sin afectar otros módulos.
    if (modulo === "contabilidad" &&
        !tienePermiso(perms, modulo, "crear") &&
        !tienePermiso(perms, modulo, "editar")) {
      return { error: NextResponse.json({ error: "Solo lectura." }, { status: 403 }) };
    }
    const puedeEditar =
      (usaAccionGeneral && tieneAccionCatalogo(perms,modulo,accionGeneral)) ||
      puedeEditarModulo(session.rol, modulo) ||
      tienePermiso(perms, modulo, "editar") ||
      tienePermiso(perms, modulo, "crear") ||
      (modulo === "rrhh" &&
        perms.some(
          (p) =>
            esRrhhSubmodulo(p.modulo) &&
            (tienePermiso(perms, p.modulo, "editar") ||
              tienePermiso(perms, p.modulo, "crear")),
        )) ||
      (modulo === "flota" &&
        perms.some(
          (p) =>
            (esFlotaSubmodulo(p.modulo) || p.modulo === "flota") &&
            (tienePermiso(perms, p.modulo, "editar") ||
              tienePermiso(perms, p.modulo, "crear")),
        ));
    if (!puedeEditar) {
      return {
        error: NextResponse.json({ error: "Solo lectura." }, { status: 403 }),
      };
    }
  }
  return { session, empresa };
}

/**
 * Acceso Flota / Predios por submódulo (vehículos, servicios, lecturas…).
 * Compatible con permiso legado "flota".
 */
export async function requireTenantFlota(
  slug: string,
  submodulo: FlotaSubmodulo,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("flota")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo Flota / Predios." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(
    session.id,
    session.rol as RolGlobal,
  );
  if (!tienePermiso(perms, submodulo, accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} en Predios (${submodulo}).` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * Acceso RRHH por submódulo + acción (ver/crear/editar/eliminar).
 * Admin siempre pasa. Permite acceso cruzado (ej. Operaciones → Planillas)
 * si el usuario tiene el permiso aunque su rol no incluya RRHH completo.
 */
export async function requireTenantRrhh(
  slug: string,
  submodulo: RrhhSubmodulo,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("rrhh")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo RRHH." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(
    session.id,
    session.rol as RolGlobal,
  );
  if (!tienePermiso(perms, submodulo, accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} en ${submodulo}.` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * VIAT-1 — autorizar/entregar/liquidar viáticos. Permiso EXPLÍCITO e
 * independiente de ser supervisor o de tener acceso general a TMS: un
 * usuario puede ver/editar TMS por completo y aun así no tener
 * `viaticos:editar` — deben concedérselo aparte desde Usuarios. Mismo
 * patrón exacto que requireTenantRrhh, solo que el módulo padre es "tms"
 * en vez de "rrhh" (los viáticos viven dentro de TMS).
 */
export async function requireTenantViaticos(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "viaticos", accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} viáticos.` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * VIAT-2 — "OPERACIONES AUTORIZA, FACTURADOR PAGA": autorizar
 * (PROGRAMADO -> AUTORIZADO) es un permiso propio, separado de
 * pagar/entregar y de ser supervisor del empleado. Mismo patrón que
 * requireTenantViaticos, solo que el módulo checado es
 * "viaticos_autorizar".
 */
export async function requireTenantViaticosAutorizar(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "viaticos_autorizar", accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} la autorización de viáticos.` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * VIAT-2 — pagar/registrar entrega (AUTORIZADO -> ENTREGADO) es un permiso
 * propio, separado de autorizar. Quien solo tiene `viaticos_pagar` puede
 * ver la bandeja "Viáticos por pagar" (incluye dato bancario existente del
 * empleado) y registrar la entrega — nunca autorizar ni modificar montos
 * (eso lo bloquea actualizarMontoViatico independientemente del permiso,
 * ver src/lib/tms/viaticos.ts).
 */
export async function requireTenantViaticosPagar(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "viaticos_pagar", accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} el pago/entrega de viáticos.` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * VIATICOS-FIRMA — liquidar (ENTREGADO -> LIQUIDADO) es un permiso propio,
 * separado de autorizar/pagar y del genérico `viaticos` — mismo patrón
 * exacto que requireTenantViaticosAutorizar/Pagar. Facturador lo trae por
 * defecto (junto con viaticos_pagar); NUNCA por tener solo `viaticos:editar`
 * ni por ser supervisor del empleado — un usuario que antes liquidaba solo
 * con el permiso genérico necesita este permiso nuevo asignado
 * explícitamente (sin fallback automático, ver reporte de entrega).
 */
export async function requireTenantViaticosLiquidar(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "viaticos_liquidar", accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} la liquidación de viáticos.` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * VIATICOS-COMPROBANTE-PDF — descargar el comprobante en PDF de los
 * viáticos ya autorizados (incluye firma electrónica interna). Permiso
 * propio y explícito, mismo patrón exacto que
 * requireTenantViaticosAutorizar/Pagar/Liquidar — ningún rol lo trae por
 * defecto, un Admin debe otorgarlo persona por persona desde Usuarios.
 * Deliberadamente NO se agrega a requireTenantViaticosAny: ese guard es
 * para "ver el historial de firmas" (lectura puntual, ya compartida con
 * Facturador); este es para "descargar en lote", una capacidad más
 * sensible que se mantiene independiente a propósito.
 */
export async function requireTenantViaticosComprobantes(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "viaticos_comprobantes", accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} los comprobantes de autorización de viáticos.` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * COMBUSTIBLES C-1 — captura, edición pendiente y revisión por Operaciones. Permiso propio y
 * explícito ("flota_combustible") — no es un FlotaSubmodulo (no se
 * reutiliza requireTenantFlota) a propósito: ese tipo se reparte por
 * completo ("...FLOTA_SUBMODULOS") a varios roles que nunca pidieron
 * autoridad de aprobación de gastos de combustible (ver comentario en
 * PLATAFORMA_PERMISIBLES, permisos-shared.ts). GerenteOperaciones/
 * JefeOperaciones lo traen por defecto ("los de operaciones son los que
 * autorizan", confirmado por el usuario); cualquier otro rol puede
 * recibirlo desde Usuarios. Gatea sobre el módulo de empresa "tms" (Operaciones), sin acceso completo a Flota.
 */
export async function requireTenantFlotaCombustible(
  slug: string,
  accion: AccionCombustible = "ver",
  opciones: { soloLectura?: boolean } = {},
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug, opciones);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo Operaciones / TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!puedeCombustible(perms, accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso de Combustibles: ${accion}.` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * FLOTA-EDITAR-VEHICULOS-OTRAS-EMPRESAS — ¿puede esta sesión editar vehículos de OTRAS empresas? Acción «Editar vehículos de otras empresas» del catálogo
 * central (Flota / Predios → Vehículos) Y la base «Ver vehículos» (sin base la acción no da ningún acceso). Admin conserva el bypass administrativo ya
 * existente. No mira `username` ni `rol` fuera de ese bypass. Es solo una CAPACIDAD: el endpoint además exige que el vehículo sea accesible desde la
 * empresa activa (obtenerVehiculoAccesible: propio o compartido con ella; ver decidirEdicionVehiculo) y nunca consulta empresasParaUsuario.
 */
export async function sesionPuedeEditarVehiculosOtrasEmpresas(session: { id: number; rol: string }): Promise<boolean> {
  if (session.rol === "Admin") return true;
  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  return tienePermisoBase(perms, "flota_vehiculos") && tieneAccionCatalogo(perms, "flota_vehiculos", "editar_otras_empresas");
}

/**
 * OPS-1 — cerrar administrativamente un viaje (Descargado -> Cerrado).
 * Permiso EXPLÍCITO e independiente del rol — JefeOperaciones/
 * GerenteOperaciones lo traen por defecto, pero cualquier rol puede
 * recibirlo desde Usuarios y ningún endpoint de cierre confía en
 * `rol === "JefeOperaciones"` como autoridad. Mismo patrón exacto que
 * requireTenantViaticosAutorizar/Pagar.
 */
export async function requireTenantViajesCerrar(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "viajes_cerrar", accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} el cierre de viajes.` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * LIQUIDACIÓN DE VIAJES (Fase 2) — confirmar que el piloto entregó su reporte. Permiso EXPLÍCITO `viajes_confirmar_reporte:editar`,
 * independiente del rol y de `viajes_cerrar` (quien confirma no necesariamente liquida ni cierra). Mismo patrón que
 * requireTenantViajesCerrar; exige que la empresa tenga el módulo TMS.
 */
export async function requireTenantViajesConfirmarReporte(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "viajes_confirmar_reporte", accion)) {
    return {
      error: NextResponse.json(
        { error: "Sin permiso para confirmar el reporte recibido de viajes." },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * LIQUIDACIÓN DE VIAJES (Fase 3) — guard común de las filas `viajes_liquidar` y `viajes_reabrir_liquidacion`: permiso EXPLÍCITO e
 * independiente del rol, de `viajes_cerrar` y de `viajes_confirmar_reporte` (quien confirma, liquida, reabre y cierra no es
 * necesariamente la misma persona). Mismo patrón que requireTenantViajesCerrar; exige el módulo TMS de la empresa.
 */
async function requireTenantFilaLiquidacionViaje(
  slug: string,
  fila: "viajes_liquidar" | "viajes_reabrir_liquidacion" | "viajes_cargos_adicionales",
  accion: AccionPermiso,
  mensajeSinPermiso: string,
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, fila, accion)) {
    return { error: NextResponse.json({ error: mensajeSinPermiso }, { status: 403 }) };
  }
  return { session, empresa };
}

export function requireTenantViajesLiquidar(slug: string, accion: AccionPermiso = "ver"): Promise<Ok | Fail> {
  return requireTenantFilaLiquidacionViaje(slug, "viajes_liquidar", accion, "Sin permiso para liquidar viajes.");
}

export function requireTenantViajesReabrirLiquidacion(slug: string, accion: AccionPermiso = "ver"): Promise<Ok | Fail> {
  return requireTenantFilaLiquidacionViaje(slug, "viajes_reabrir_liquidacion", accion, "Sin permiso para reabrir la liquidación de viajes.");
}

/** Fase 4 — cargos adicionales facturables: permiso EXPLÍCITO `viajes_cargos_adicionales`, separado de liquidar, reabrir y cerrar. */
export function requireTenantViajesCargosAdicionales(slug: string, accion: AccionPermiso = "ver"): Promise<Ok | Fail> {
  return requireTenantFilaLiquidacionViaje(slug, "viajes_cargos_adicionales", accion, "Sin permiso para gestionar cargos adicionales.");
}

/**
 * CUENTAS POR COBRAR (Contabilidad) — guard de las filas `cxc_cuentas` y `cxc_cobros`: permiso EXPLÍCITO e independiente del rol y de Facturación
 * (ningún rol lo trae por defecto; Admin pasa). Exige el módulo Contabilidad de la empresa. NO exige ni concede `facturacion:*`; nunca hay
 * fallback a `contabilidad:editar` ni a permisos de Facturación.
 */
export async function requireTenantCxc(
  slug: string,
  fila: "cxc_cuentas" | "cxc_cobros" | "cxc_bitacora" | "cxc_anular_cobro",
  accion: AccionPermiso,
  mensajeSinPermiso = "Sin permiso para Cuentas por cobrar.",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length ? empresa.modulos : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("contabilidad")) {
    return { error: NextResponse.json({ error: "Esta empresa no tiene el módulo Contabilidad." }, { status: 403 }) };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, fila, accion)) {
    return { error: NextResponse.json({ error: mensajeSinPermiso }, { status: 403 }) };
  }
  return { session, empresa };
}

/**
 * REPORTES CONTABLES (M-4) — guard de las filas `contabilidad_diario`, `contabilidad_mayor` y `contabilidad_balance`: permiso EXPLÍCITO por reporte, solo
 * lectura, independiente del rol (ningún rol lo trae por defecto; Admin pasa). Exige el módulo Contabilidad de la empresa. Sin fallback a `contabilidad:ver`.
 */
export async function requireTenantContReporte(
  slug: string,
  fila: "contabilidad_diario" | "contabilidad_mayor" | "contabilidad_balance",
  mensajeSinPermiso = "Sin permiso para este reporte contable.",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length ? empresa.modulos : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("contabilidad")) {
    return { error: NextResponse.json({ error: "Esta empresa no tiene el módulo Contabilidad." }, { status: 403 }) };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, fila, "ver")) {
    return { error: NextResponse.json({ error: mensajeSinPermiso }, { status: 403 }) };
  }
  return { session, empresa };
}

/**
 * CUENTAS POR PAGAR (M-3A/M-3B1) — guard común de las filas `cxp_facturas`, `cxp_anular`, `cxp_proveedor_fiscal`, `cxp_pagos` y `cxp_reversar_pago`: permiso EXPLÍCITO e independiente
 * del rol (ningún rol lo trae por defecto; Admin pasa). Exige que la empresa tenga el módulo Contabilidad. Mismo patrón que
 * requireTenantFilaLiquidacionViaje; nunca hay fallback a `contabilidad:editar` (quien registra CxC o asientos no puede mover CxP).
 */
export async function requireTenantCxp(
  slug: string,
  fila: "cxp_facturas" | "cxp_anular" | "cxp_proveedor_fiscal" | "cxp_pagos" | "cxp_reversar_pago" | "cxp_bitacora",
  accion: AccionPermiso,
  mensajeSinPermiso = "Sin permiso para Cuentas por pagar.",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("contabilidad")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo Contabilidad." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, fila, accion)) {
    return { error: NextResponse.json({ error: mensajeSinPermiso }, { status: 403 }) };
  }
  return { session, empresa };
}


/** Tesorería (MIL-TES-01 T1): mismo contrato que requireTenantCxp (módulo Contabilidad + fila propia; sin fallback a contabilidad:editar). */
export async function requireTenantTes(
  slug: string,
  fila: "tes_bancos" | "tes_chequeras" | "tes_numeros" | "tes_politica" | "tes_bitacora" | "tes_desembolsos" | "tes_autorizar" | "tes_cheques" | "tes_conciliacion",
  accion: AccionPermiso,
  mensajeSinPermiso = "Sin permiso para Tesorería.",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("contabilidad")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo Contabilidad." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, fila, accion)) {
    return { error: NextResponse.json({ error: mensajeSinPermiso }, { status: 403 }) };
  }
  return { session, empresa };
}

/**
 * Corrección de matriz de permisos — Programación deja de depender
 * exclusivamente de "tms": mismo patrón que requireTenantViajesCerrar
 * (permiso propio, permisosEfectivos ya trae el default por rol —
 * GerenteOperaciones/JefeOperaciones/AuxiliarOperaciones/Operaciones
 * (legado) lo traen completo por defecto, Facturador no). Sigue exigiendo
 * que la empresa tenga "tms" habilitado — Programación vive dentro de
 * TMS, no es un módulo de empresa aparte. Usado por las acciones de
 * ESCRITURA de Programación (crear/editar viajes) — nunca por "ver": un
 * usuario con programacion:ver pero sin programacion:crear/editar no
 * debe poder crear/editar solo porque puede ver (ver requireTenant
 * ProgramacionOTms para la lectura compartida con TMS).
 */
export async function requireTenantProgramacion(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "programacion", accion)) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} en Programación.` },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * OPS-5.2a — Rutas (catálogo maestro de rutas/servicios por cliente,
 * VIAT-4) deja de depender exclusivamente de "tms": permiso propio
 * (rutas:ver/crear/editar/eliminar). A diferencia de Programación (que
 * separa lectura compartida de escritura exclusiva en dos funciones),
 * Rutas siempre vivió dentro de "tms" sin distinguir acción — por
 * compatibilidad histórica, TODA acción acepta rutas:<accion> O
 * tms:<accion> (quien hoy edita rutas vía tms:editar debe seguir
 * pudiendo hacerlo sin regresión). Sigue exigiendo que la empresa tenga
 * "tms" habilitado — Rutas vive dentro de TMS, no es una capacidad de
 * empresa aparte (no se crea ningún flag/tabla nuevo).
 */
export async function requireTenantRutas(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (
    tienePermisoOperativo(perms, "rutas", accion)
  ) {
    return { session, empresa };
  }
  return {
    error: NextResponse.json(
      { error: `Sin permiso para ${accion} en Rutas.` },
      { status: 403 },
    ),
  };
}

/**
 * TMS-GASTOS-REPORTES-1 — Gastos operativos, solicitudes de fondo y sus
 * reportes. Mismo criterio que requireTenantRutas: permiso propio
 * (gastos:<accion>) O tms:<accion> (compatibilidad — quien ya administra
 * TMS no debe quedar fuera de un módulo nuevo dentro de TMS por no tener
 * una fila explícita "gastos" en su matriz). Sigue exigiendo que la
 * empresa tenga "tms" habilitado — Gastos vive dentro de TMS, no es una
 * capacidad de empresa aparte (no se crea ningún flag/tabla nuevo).
 */
export async function requireTenantGastos(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (
    tienePermisoOperativo(perms, "gastos", accion)
  ) {
    return { session, empresa };
  }
  return {
    error: NextResponse.json(
      { error: `Sin permiso para ${accion} en Gastos.` },
      { status: 403 },
    ),
  };
}

/**
 * FONDOS-AUTORIZAR-PERMISO-1 — autorizar una solicitud de fondo
 * (Pendiente -> Autorizada) es una acción INDEPENDIENTE. Mismo patrón que
 * requireTenantViaticosAutorizar: exige el permiso propio
 * "gastos_autorizar" y NUNCA acepta un fallback a gastos:editar /
 * tms:editar — un usuario sin "gastos_autorizar" no puede autorizar por
 * más que administre TMS/Gastos. Admin pasa siempre.
 */
export async function requireTenantGastosAutorizar(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "gastos_autorizar", accion)) {
    return {
      error: NextResponse.json(
        { error: "Sin permiso para autorizar solicitudes de fondo." },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * CONTROL DE ENTREGA DE DOCUMENTOS (PR 2) — puerta de los endpoints de entregas. Resuelve empresa, usuario, nombre, rol y
 * permisos SIEMPRE desde la sesión del servidor y devuelve el `actor` que consumen los servicios de `src/lib/entregas`.
 *
 * Exige que la empresa tenga TMS (Fondos/Gastos/Compras viven ahí) y que el usuario tenga alguna razón para usarlo (alguna fila de
 * entrega, o —si el endpoint lo acepta— ver Solicitudes de fondo). Qué puede hacer en cada área lo decide el servicio con las
 * reglas comunes: aquí NO se duplican. Admin conserva el bypass administrativo del sistema.
 */
export async function requireTenantEntregas(
  slug: string,
  opciones: { aceptaGastosVer?: boolean } = {},
): Promise<(Ok & { actor: ActorEntrega }) | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  const esAdmin = session.rol === "Admin";
  if (!esAdmin) {
    const empresaMods = empresa.modulos.length ? empresa.modulos : modulosPorRol(session.rol);
    if (empresaMods.length && !empresaMods.includes("tms")) {
      return { error: NextResponse.json({ error: "Esta empresa no tiene el módulo TMS." }, { status: 403 }) };
    }
  }
  const permisos = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!puedeUsarEntregas(permisos, esAdmin, opciones)) {
    return { error: NextResponse.json({ error: "Sin permiso para el control de entrega de documentos." }, { status: 403 }) };
  }
  return { session, empresa, actor: actorDesdeSesion(session, permisos) };
}

/** Autorizar o rechazar Gastos operativos, sin fallback al permiso general. */
export async function requireTenantGastosOperativosAutorizar(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length ? empresa.modulos : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return { error: NextResponse.json({ error: "Esta empresa no tiene el módulo TMS." }, { status: 403 }) };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "gastos_operativos_autorizar", accion)) {
    return {
      error: NextResponse.json(
        { error: "Sin permiso para autorizar o rechazar gastos operativos." },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/**
 * COTIZADOR-TMS-1 — Cotizaciones comerciales de TMS. Mismo criterio que
 * requireTenantRutas/requireTenantGastos: permiso propio
 * (cotizaciones:<accion>) O tms:<accion> (compatibilidad — quien ya
 * administra TMS no debe quedar fuera de un módulo nuevo dentro de TMS
 * por no tener una fila explícita "cotizaciones" en su matriz). Sigue
 * exigiendo que la empresa tenga "tms" habilitado — Cotizaciones vive
 * dentro de TMS, no es una capacidad de empresa aparte.
 */
export async function requireTenantCotizaciones(
  slug: string,
  accion: AccionPermiso | "estado" = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (
    accion === "estado"
      ? ((tienePermisoBase(perms, "cotizaciones") || tienePermisoBase(perms, "tms")) && tieneAccionCatalogo(perms, "cotizaciones", "estado"))
      : tienePermisoOperativo(perms, "cotizaciones", accion)
  ) {
    return { session, empresa };
  }
  return {
    error: NextResponse.json(
      { error: `Sin permiso para ${accion} en Cotizaciones.` },
      { status: 403 },
    ),
  };
}

/**
 * COTIZACIONES-COSTEO (Fase 3) — el costeo interno es CONFIDENCIAL (costo
 * operativo, combustible, salarios, margen, utilidad, precio sugerido).
 * Exige el permiso propio "cotizaciones_costeo:<accion>" SIN fallback a
 * tms:* ni cotizaciones:* — tener tms:ver o cotizaciones:ver NO revela
 * nada del costeo. Mismo patrón que requireTenantGastosOperativosAutorizar:
 * exige TMS en la empresa y Admin pasa siempre.
 */
export async function requireTenantCotizacionesCosteo(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length ? empresa.modulos : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return { error: NextResponse.json({ error: "Esta empresa no tiene el módulo TMS." }, { status: 403 }) };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "cotizaciones_costeo", accion)) {
    return {
      error: NextResponse.json(
        { error: "Sin permiso para el costeo interno de cotizaciones." },
        { status: 403 },
      ),
    };
  }
  return { session, empresa };
}

/** Administración de parámetros/perfiles; permiso explícito, sin fallbacks. */
export async function requireTenantCotizacionesAjustes(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;
  const { session, empresa } = tenant;
  const empresaMods = empresa.modulos.length ? empresa.modulos : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return { error: NextResponse.json({ error: "Esta empresa no tiene el módulo TMS." }, { status: 403 }) };
  }
  if (session.rol === "Admin") return { session, empresa };
  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (!tienePermiso(perms, "cotizaciones_ajustes", accion)) {
    return { error: NextResponse.json({ error: "Sin permiso para administrar los ajustes de costeo." }, { status: 403 }) };
  }
  return { session, empresa };
}

/**
 * Lectura/escritura de dependencias compartidas entre Programación y
 * TMS: acepta CUALQUIERA de los dos permisos para la MISMA acción
 * (programacion:<accion> O tms:<accion>), mismo patrón OR que
 * requireTenantViaticosAny. Evita que un usuario con programacion:ver
 * pero tms:ver=false (o viceversa) se quede sin poder cargar datos.
 *
 * Originalmente exclusivo de GET /tms/planes (alimenta TANTO el tablero
 * de Programación como la tabla de solo lectura de TMS, único caller
 * antes de OPS-5.2b, siempre con accion="ver" implícito). OPS-5.2b
 * generaliza el parámetro `accion` (default "ver", 100% compatible con
 * los callers existentes que solo pasaban `slug`) para reutilizarlo
 * también en los endpoints que Programación consume como dependencias
 * operativas reales (catálogos, disponibilidad de personal, ubicaciones/
 * contactos de cliente, configuración de viáticos de solo lectura) —
 * NUNCA para convertir programacion:* en acceso administrativo general a
 * TMS: cada endpoint decide, caso por caso y verificado por lectura de
 * su consumidor real, si su escritura es realmente una dependencia
 * operativa de Programación antes de usar accion="crear"/"editar" aquí.
 */
export async function requireTenantProgramacionOTms(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  if (
    tienePermiso(perms, "programacion", accion) ||
    tienePermiso(perms, "tms", accion)
  ) {
    return { session, empresa };
  }
  return {
    error: NextResponse.json(
      { error: `Sin permiso para ${accion} en Programación/TMS.` },
      { status: 403 },
    ),
  };
}

/**
 * OPS-5.2c — catálogo operativo de cliente (contactos/ubicaciones):
 * unifica el acceso de lectura entre Programación, Rutas y TMS, que
 * comparten las mismas dependencias operativas de tms_clientes. Agrega
 * `rutas:ver` al mismo OR que ya usa requireTenantProgramacionOTms —
 * OPS-5.2c.1 confirmó por barrido de consumidores que un usuario con
 * SOLO rutas:ver (sin programacion:ver ni tms:ver) puede abrir
 * Operaciones > Rutas, pero antes de este cambio recibía 403 al pedir
 * los contactos/ubicaciones del cliente para armar la ruta — su
 * formulario quedaba parcialmente roto. Misma capacidad de empresa que
 * los tres helpers anteriores: exige "tms" habilitado (Programación y
 * Rutas viven dentro de esa capacidad, no son módulos de empresa
 * aparte).
 *
 * Además calcula `accesoCompleto` (true solo para Admin o para quien
 * tenga tms:ver) para que el endpoint decida qué payload devolver:
 * completo para las pantallas administrativas de TMS
 * (cliente-contactos-admin.tsx/cliente-ubicaciones-admin.tsx), reducido
 * a los campos operativos para Programación/Rutas (que nunca los
 * necesitaron completos — confirmado por lectura de sus consumidores en
 * OPS-5.2c/OPS-5.2c.1). La señal se calcula aquí, en el servidor, a
 * partir de permisos efectivos reales — nunca se expone la lista
 * completa de permisos al cliente, y el endpoint NO debe decidir el
 * payload por rol, pathname, Referer ni querystring.
 */
export async function requireTenantCatalogoOperativoCliente(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<(Ok & { accesoCompleto: boolean }) | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") {
    return { session, empresa, accesoCompleto: true };
  }

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  const puedeTms = tienePermiso(perms, "tms", accion);
  const puedeProgramacion = tienePermiso(perms, "programacion", accion);
  const puedeRutas = tienePermiso(perms, "rutas", accion);

  if (!puedeTms && !puedeProgramacion && !puedeRutas) {
    return {
      error: NextResponse.json(
        { error: `Sin permiso para ${accion} en Programación/Rutas/TMS.` },
        { status: 403 },
      ),
    };
  }

  return { session, empresa, accesoCompleto: puedeTms };
}

/**
 * VIAT-3 — módulo "Operaciones > Viáticos": acepta CUALQUIERA de los tres
 * permisos de viáticos (`viaticos`, `viaticos_autorizar`, `viaticos_pagar`)
 * con la acción pedida — no crea un permiso nuevo, solo reutiliza los tres
 * ya existentes con un OR, igual que requireTenantFlotaAny/RrhhAny. Sirve
 * para la vista general (resumen + listado global): un usuario con
 * únicamente `viaticos_pagar:ver` (el facturador) debe poder verla para
 * ubicar sus AUTORIZADOS, igual que uno con únicamente `viaticos_autorizar`
 * o con el `viaticos` general de supervisión. Cada ACCIÓN puntual
 * (autorizar/pagar/liquidar) sigue exigiendo su propio permiso específico
 * en su propio endpoint — este gate solo cubre la lectura del listado.
 */
export async function requireTenantViaticosAny(
  slug: string,
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("tms")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo TMS." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  // VIATICOS-FIRMA: viaticos_liquidar se agrega al OR por el mismo motivo
  // que viaticos_pagar — un usuario con SOLO viaticos_liquidar (p.ej. un
  // Facturador configurado a mano sin el "viaticos" general) debe poder
  // ver este listado para ubicar sus ENTREGADOS pendientes de liquidar.
  const permisosViaticos = ["viaticos", "viaticos_autorizar", "viaticos_pagar", "viaticos_liquidar"] as const;
  if (permisosViaticos.some((m) => tienePermiso(perms, m, accion))) {
    return { session, empresa };
  }
  return {
    error: NextResponse.json(
      { error: `Sin permiso para ${accion} viáticos.` },
      { status: 403 },
    ),
  };
}

/** Acepta cualquiera de varios submódulos de Predios. */
export async function requireTenantFlotaAny(
  slug: string,
  submodulos: FlotaSubmodulo[],
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("flota")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo Flota / Predios." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(
    session.id,
    session.rol as RolGlobal,
  );
  if (submodulos.some((sub) => tienePermiso(perms, sub, accion))) {
    return { session, empresa };
  }
  return {
    error: NextResponse.json(
      { error: `Sin permiso para ${accion} en Predios.` },
      { status: 403 },
    ),
  };
}

/** Acepta cualquiera de varios submódulos (ej. evidencias: vacaciones o incidencias). */
export async function requireTenantRrhhAny(
  slug: string,
  submodulos: RrhhSubmodulo[],
  accion: AccionPermiso = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol);
  if (empresaMods.length && !empresaMods.includes("rrhh")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo RRHH." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(
    session.id,
    session.rol as RolGlobal,
  );
  if (submodulos.some((sub) => tienePermiso(perms, sub, accion))) {
    return { session, empresa };
  }
  return {
    error: NextResponse.json(
      { error: `Sin permiso para ${accion}.` },
      { status: 403 },
    ),
  };
}

/**
 * FACT-1 — Facturación (facturas de cliente vinculadas a viajes TMS
 * cerrados + pagos). Permiso PROPIO ("facturacion"), independiente de
 * "tms": el rol Facturador debe poder crear/emitir facturas y registrar
 * pagos SIN recibir "tms" (no debe editar viajes) — ver
 * modulosPropiosDelRol("Facturador") en permisos-shared.ts, que ya lo
 * deja así por diseño. Este guard NUNCA cae en el módulo "tms" como
 * fallback (a diferencia de requireTenantRutas/Multas, que si aceptan
 * "tms" como alternativa) — mantenerlos separados es precisamente lo que
 * impide que dar acceso a TMS implique acceso a facturación, o viceversa.
 */
export type AccionConfigFacturacion = "ver_empresa" | "editar_empresa" | "ver_requisitos" | "editar_requisitos";
const MENSAJE_CONFIG_FACTURACION: Record<AccionConfigFacturacion, string> = {
  ver_empresa: "Sin permiso para ver la configuración de facturación de la empresa.",
  editar_empresa: "Sin permiso para editar la configuración de facturación de la empresa.",
  ver_requisitos: "Sin permiso para ver los requisitos de facturación de clientes.",
  editar_requisitos: "Sin permiso para editar los requisitos de facturación de clientes.",
};
export async function requireTenantFacturacion(
  slug: string,
  accion: AccionPermiso | "emitir" | "anular" | "pagos" | "ver_confirmaciones_bancarias" | "confirmar_banco" | "anular_confirmacion" | "ver_bitacora" | AccionConfigFacturacion = "ver",
): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug);
  if (tenant.error) return tenant;

  const { session, empresa } = tenant;
  if (session.rol === "Admin") return { session, empresa };

  const empresaMods = derivarModulosEmpresa((empresa.modulos.length
    ? empresa.modulos
    : modulosPorRol(session.rol)) as Modulo[]);
  if (empresaMods.length && !empresaMods.includes("facturacion")) {
    return {
      error: NextResponse.json(
        { error: "Esta empresa no tiene el módulo Facturación." },
        { status: 403 },
      ),
    };
  }

  const perms = await permisosEfectivos(session.id, session.rol as RolGlobal);
  // Configuración de la empresa / requisitos de clientes: permisos PROPIOS (capacidades.ts), nunca el rol ni «emitir/editar factura».
  if (accion in MENSAJE_CONFIG_FACTURACION) {
    const cap = capacidadesFacturacion(perms, session.rol);
    const permitido = {
      ver_empresa: cap.verEmpresa, editar_empresa: cap.editarEmpresa,
      ver_requisitos: cap.verClientes, editar_requisitos: cap.editarClientes,
    }[accion as AccionConfigFacturacion];
    if (permitido) return { session, empresa };
    return { error: NextResponse.json({ error: MENSAJE_CONFIG_FACTURACION[accion as AccionConfigFacturacion] }, { status: 403 }) };
  }
  const autorizado = accion === "emitir" || accion === "anular" || accion === "pagos" || accion === "ver_confirmaciones_bancarias" || accion === "confirmar_banco" || accion === "anular_confirmacion" || accion === "ver_bitacora"
    ? tieneAccionCatalogo(perms, "facturacion", accion)
    : tienePermiso(perms, "facturacion", accion as AccionPermiso);
  if (tienePermisoBase(perms, "facturacion") && autorizado) {
    return { session, empresa };
  }
  return {
    error: NextResponse.json(
      { error: `Sin permiso para ${accion} facturación.` },
      { status: 403 },
    ),
  };
}

/** C3C-1: capacidades explícitas. Crear requiere también ver; sin fallback de contabilidad:editar. */
export async function requireTenantCalendario(slug: string, accion: "ver" | "crear"): Promise<Ok | Fail> {
  // También se usa desde Server Components: autorizar nunca debe seleccionar empresa ni escribir cookies.
  const g = await requireTenant(slug, { soloLectura: true });
  if (g.error || g.session.rol === "Admin") return g;
  const mods = g.empresa.modulos.length ? g.empresa.modulos : modulosPorRol(g.session.rol);
  if (!mods.includes("contabilidad")) return { error: NextResponse.json({ error: "Esta empresa no tiene el módulo Contabilidad." }, { status: 403 }) };
  const p = await permisosEfectivos(g.session.id, g.session.rol);
  if (!tienePermiso(p, "contabilidad_calendario_ver", "ver") ||
      (accion === "crear" && !tienePermiso(p, "contabilidad_calendario_crear", "crear"))) {
    return { error: NextResponse.json({ error: "Sin permiso para el calendario contable." }, { status: 403 }) };
  }
  return g;
}
