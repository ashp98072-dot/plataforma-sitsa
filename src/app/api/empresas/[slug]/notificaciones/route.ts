import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { sincronizarVacacionesEmpleadosActivos } from "@/lib/rrhh/vacaciones";
import { resumenNotificacionesVacaciones } from "@/lib/rrhh/vacaciones-alertas-ui";
import { query } from "@/lib/db";
import { requireTenant } from "@/lib/tenant";
import { kmPendienteServicio } from "@/lib/flota/import-excel";
import { listarVehiculosParaAlertasKm } from "@/lib/flota/acceso";
import { KM_INTERVALO_SERVICIO_DEFAULT } from "@/lib/flota/constants";
import { permisosEfectivos, tienePermiso } from "@/lib/permisos";
import type { RolGlobal } from "@/lib/roles";
import { listarRecordatorios } from "@/lib/rrhh/recordatorios";
import { ahoraLocal, formatearTimestampVisible } from "@/lib/rrhh/dates";

type Ctx = { params: Promise<{ slug: string }> };

type AlertaCache = {
  at: number;
  alertas: number;
  muestras: string[];
};
const alertasKmCache = new Map<number, AlertaCache>();
const ALERTAS_TTL_MS = 90_000;

export type NotificacionItem = {
  id: string;
  tipo: "aprobacion" | "alerta" | "mensaje";
  titulo: string;
  detalle: string;
  enlace: string;
  creadoAt: string | null;
  refTipo?: string;
  refId?: number;
  acciones?: ("aprobar" | "rechazar")[];
};

/**
 * Feed unificado: aprobaciones operativas, alertas de Flota y alertas de RRHH.
 */
async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenant(slug);
  if (guard.error) return guard.error;

  const items: NotificacionItem[] = [];
  const rol = guard.session.rol;
  const puedeAprobar =
    rol === "Admin" ||
    rol === "Operaciones" ||
    rol === "CoordinadorPredios";

  // OPS-1: perms se calcula UNA vez aquí y se reutiliza en todas las
  // secciones de abajo (antes cada sección recalculaba las suyas por
  // separado) — mismo criterio ya usado en la sección de recordatorios,
  // ahora extendido a viáticos/cierre/facturación. Admin siempre puede
  // ver todo, sin consultar la matriz.
  const empresaId = guard.empresa.id;
  const perms =
    rol === "Admin" ? null : await permisosEfectivos(guard.session.id, rol as RolGlobal);
  const puede = (modulo: string, accion: "ver" | "editar" = "ver") =>
    rol === "Admin" || Boolean(perms && tienePermiso(perms, modulo, accion));

  // Permisos externos pendientes
  try {
    const rows = await query<RowDataPacket[]>(
      `SELECT id, piloto_nombre, motivo, solicitado_por, creado_at
       FROM flota_permisos_externos
       WHERE empresa_id = ? AND estado = 'pendiente'
       ORDER BY creado_at DESC
       LIMIT 30`,
      [guard.empresa.id],
    );
    for (const r of rows) {
      if (!puedeAprobar) continue;
      items.push({
        id: `permiso-${r.id}`,
        tipo: "aprobacion",
        titulo: `Piloto externo: ${r.piloto_nombre}`,
        detalle: `${r.motivo ?? ""}${
          r.solicitado_por ? ` · Solicitó: ${r.solicitado_por}` : ""
        }`,
        enlace: `/e/${slug}/flota?tab=piloto`,
        creadoAt: r.creado_at ? String(r.creado_at) : null,
        refTipo: "permiso_externo",
        refId: Number(r.id),
        acciones: ["aprobar", "rechazar"],
      });
    }
  } catch {
    /* tabla ausente */
  }

  // Alertas de servicio (km) — query liviana + TTL (sin sync KM / schema)
  if (puedeAprobar) {
    try {
      const empresaId = guard.empresa.id;
      const hit = alertasKmCache.get(empresaId);
      let alertas: number;
      let muestras: string[];
      if (hit && Date.now() - hit.at < ALERTAS_TTL_MS) {
        alertas = hit.alertas;
        muestras = hit.muestras;
      } else {
        const vehiculos = await listarVehiculosParaAlertasKm(empresaId);
        alertas = 0;
        muestras = [];
        for (const v of vehiculos) {
          if (Number(v.activo ?? 1) === 0) continue;
          const pend = kmPendienteServicio(
            Number(v.km_actual ?? 0),
            v.km_ultimo_servicio == null ? null : Number(v.km_ultimo_servicio),
            Number(v.km_intervalo_servicio ?? KM_INTERVALO_SERVICIO_DEFAULT),
          );
          if (pend != null && pend <= 1500) {
            alertas += 1;
            if (muestras.length < 3) {
              muestras.push(
                `${v.placa}${pend <= 0 ? " (vencido)" : ` (${pend} km)`}`,
              );
            }
          }
        }
        alertasKmCache.set(empresaId, {
          at: Date.now(),
          alertas,
          muestras,
        });
      }
      if (alertas > 0) {
        items.push({
          id: "alerta-servicio",
          tipo: "alerta",
          titulo: `${alertas} unidad(es) cerca de servicio`,
          detalle: muestras.join(", ") + (alertas > 3 ? "…" : ""),
          enlace: `/e/${slug}/flota?tab=dashboard`,
          creadoAt: null,
        });
      }
    } catch {
      /* ok */
    }
  }

  // Recordatorios urgentes — cada tipo se muestra solo a quien le corresponde:
  // Licencia de conducir y papelería de vehículo son asunto de Flota (los
  // pilotos/vehículos no pueden operar sin eso), el resto es asunto de RRHH.
  try {
    const puedeFlota =
      rol === "Admin" || (perms && tienePermiso(perms, "flota_vehiculos", "ver"));
    const puedeRrhh =
      rol === "Admin" ||
      rol === "RRHH" ||
      (perms && tienePermiso(perms, "recordatorios", "ver"));

    if (puedeFlota || puedeRrhh) {
      const recordatorios = await listarRecordatorios(guard.empresa.id, {
        soloPendientesProximos: true,
      });
      for (const r of recordatorios) {
        const esDeFlota = r.tipo === "Licencia" || r.tipo === "DocumentoVehiculo";
        if (esDeFlota && !puedeFlota) continue;
        if (!esDeFlota && !puedeRrhh) continue;
        items.push({
          id: r.id != null ? `recordatorio-${r.id}` : `recordatorio-${r.tipo}-${r.titulo}-${r.fecha}`,
          tipo: "alerta",
          titulo: r.titulo,
          detalle:
            r.diasRestantes < 0
              ? `Vencido hace ${Math.abs(r.diasRestantes)} día(s)`
              : r.diasRestantes === 0
                ? "Vence hoy"
                : `Vence en ${r.diasRestantes} día(s)`,
          enlace: esDeFlota
            ? `/e/${slug}/flota?tab=vehiculos`
            : `/e/${slug}/rrhh/recordatorios`,
          creadoAt: null,
        });
      }
    }
  } catch (e) {
    console.error("[notificaciones] recordatorios:", e);
  }

  // Alertas agrupadas de vacaciones. Se conserva la sincronización existente
  // y los IDs de resumen son estables para no duplicar el feed.
  try {
    const puedeVacaciones =
      puede("vacaciones", "ver");

    if (puedeVacaciones) {
      await sincronizarVacacionesEmpleadosActivos(guard.empresa.id);
      const solicitudes = await query<RowDataPacket[]>(
        `SELECT sv.id, sv.dias_habiles, sv.fecha_inicio, sv.fecha_fin,
                sv.creado_en, e.nombre AS empleado_nombre
         FROM solicitudes_vacaciones sv
         INNER JOIN empleados e
           ON e.id = sv.id_empleado AND e.empresa_id = sv.empresa_id
         WHERE sv.empresa_id = ? AND sv.estado = 'Pendiente'
         ORDER BY sv.creado_en ASC`,
        [guard.empresa.id],
      ).catch(() => [] as RowDataPacket[]);


      const saldos = await query<RowDataPacket[]>(
        `SELECT e.id, e.nombre, ROUND(SUM(s.dias_disponibles), 2) AS dias_disponibles
         FROM saldos_vacaciones s
         INNER JOIN empleados e
           ON e.id = s.id_empleado AND e.empresa_id = s.empresa_id
         WHERE s.empresa_id = ? AND s.estado = 'Vigente'
           AND e.estado = 'Activo' AND s.dias_disponibles > 0
         GROUP BY e.id, e.nombre
         HAVING SUM(s.dias_disponibles) >= 15
         ORDER BY dias_disponibles DESC, e.nombre`,
        [guard.empresa.id],
      ).catch(() => [] as RowDataPacket[]);

      items.push(...resumenNotificacionesVacaciones(slug, solicitudes.length, saldos.length));
    }
  } catch (e) {
    console.error("[notificaciones] vacaciones:", e);
  }

  // OPS-1 — alertas derivadas de estados reales, reutilizando esta MISMA
  // campana (sin tabla de notificaciones nueva, sin segundo sistema): cada
  // conteo es un COUNT(...) directo sobre la máquina de estados ya
  // existente, gateado por el permiso explícito correspondiente — nunca
  // por rol. Un usuario sin el permiso simplemente no ve esa fila (ni el
  // conteo se calcula para él).
  if (puede("viaticos_autorizar", "ver")) {
    try {
      const rows = await query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM tms_viaticos WHERE empresa_id = ? AND estado = 'PROGRAMADO'`,
        [empresaId],
      );
      const c = Number(rows[0]?.c ?? 0);
      if (c > 0) {
        items.push({
          id: "alerta-viaticos-autorizar",
          tipo: "alerta",
          titulo: "Viáticos pendientes de autorización",
          detalle: `${c} viático(s) en estado PROGRAMADO`,
          enlace: `/e/${slug}/viaticos`,
          creadoAt: null,
        });
      }
    } catch (e) {
      console.error("[notificaciones] viaticos_autorizar:", e);
    }
  }

  if (puede("viaticos_pagar", "ver")) {
    try {
      const rows = await query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM tms_viaticos WHERE empresa_id = ? AND estado = 'AUTORIZADO'`,
        [empresaId],
      );
      const c = Number(rows[0]?.c ?? 0);
      if (c > 0) {
        items.push({
          id: "alerta-viaticos-pagar",
          tipo: "alerta",
          titulo: "Viáticos por pagar",
          detalle: `${c} viático(s) autorizado(s), pendiente de entrega`,
          enlace: `/e/${slug}/viaticos`,
          creadoAt: null,
        });
      }
    } catch (e) {
      console.error("[notificaciones] viaticos_pagar:", e);
    }
  }

  // VIATICOS-FIRMA: liquidar ya no depende del permiso genérico
  // "viaticos" — Facturador (que ya NO recibe notificación de
  // autorización, arriba solo gatea por viaticos_autorizar) ve esta en
  // vez de eso, con viaticos_liquidar:ver.
  if (puede("viaticos_liquidar", "ver")) {
    try {
      const rows = await query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM tms_viaticos WHERE empresa_id = ? AND estado = 'ENTREGADO'`,
        [empresaId],
      );
      const c = Number(rows[0]?.c ?? 0);
      if (c > 0) {
        items.push({
          id: "alerta-viaticos-liquidar",
          tipo: "alerta",
          titulo: "Viáticos pendientes de liquidación",
          detalle: `${c} viático(s) entregado(s), pendiente de liquidar`,
          enlace: `/e/${slug}/viaticos`,
          creadoAt: null,
        });
      }
    } catch (e) {
      console.error("[notificaciones] viaticos_liquidar:", e);
    }
  }

  if (puede("viajes_cerrar", "ver")) {
    try {
      // OPS-1 (corregido): mismo criterio que el pendiente_cierre calculado
      // en GET /tms/planes — ya no es estado = 'Descargado' únicamente,
      // sino "no Cerrado/Cancelado" + llegada real registrada en
      // flota_viajes para ese plan.
      const rows = await query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM tms_planes_viaje p
         WHERE p.empresa_id = ?
           AND p.estado NOT IN ('Cerrado', 'Cancelado')
           AND EXISTS (
             SELECT 1 FROM flota_viajes fv
             WHERE fv.plan_id = p.id AND fv.empresa_id = p.empresa_id AND fv.estado = 'cerrado'
           )`,
        [empresaId],
      );
      const c = Number(rows[0]?.c ?? 0);
      if (c > 0) {
        items.push({
          id: "alerta-viajes-cerrar",
          tipo: "alerta",
          titulo: "Viajes pendientes de cierre",
          detalle: `${c} viaje(s) con llegada registrada, sin cierre administrativo`,
          enlace: `/e/${slug}/programacion`,
          creadoAt: null,
        });
      }
    } catch (e) {
      console.error("[notificaciones] viajes_cerrar:", e);
    }
  }

  // OPS-4.2d — "Viaje atrasado": viaje físicamente iniciado (En ruta /
  // Cargado — mismo criterio de OPS-4.2b, ver
  // ESTADOS_OCUPACION_INDEFINIDA_SIN_LLEGADA en
  // src/lib/tms/disponibilidad-traslapes.ts, no importado aquí para no
  // crear una dependencia cruzada — mismo criterio que ya justifica
  // SQL_LLEGADA_TECNICA en ese archivo) cuyo regreso_estimado ya venció
  // y que TODAVÍA no registra llegada técnica.
  //
  // Deliberadamente EXCLUYE "Programado": un Programado vencido es "no
  // iniciado"/"programación vencida", un concepto distinto que no se
  // mezcla aquí (ver ticket OPS-4.2d).
  //
  // "Llegada técnica" es EXACTAMENTE el mismo NOT EXISTS que la alerta
  // "Viajes pendientes de cierre" de arriba usa en positivo — ambas
  // alertas son mutuamente excluyentes por diseño: si YA hay llegada,
  // el viaje aparece ahí como "pendiente de cierre", nunca aquí como
  // "atrasado". Evidencias NO cuentan como llegada — no se consultan.
  //
  // "Ahora" se resuelve con ahoraLocal() (America/Guatemala vía
  // Intl.DateTimeFormat, ver src/lib/rrhh/dates.ts) y se pasa como
  // parámetro — NO se usa NOW() de MySQL (el timezone de la conexión no
  // está garantizado) ni new Date().toISOString() (UTC).
  //
  // Una notificación POR PLAN (a diferencia de las alertas agregadas de
  // arriba) — id estable `viaje-atrasado-${id}` para que el polling no
  // duplique entradas. Mismo permiso que ya usa Programación
  // (programacion:ver — Gerente/Jefe/Auxiliar de Operaciones lo traen
  // por defecto, Facturador no).
  if (puede("programacion", "ver")) {
    try {
      // CORRECCIÓN PR #85: sin LIMIT — un viaje atrasado real nunca debe
      // quedar invisible para Operaciones solo porque hay más de N. La
      // query ya está acotada por empresa/estado/regreso_estimado/
      // llegada técnica; no hace falta (ni corresponde en este ticket)
      // paginación ni un COUNT aparte.
      const rows = await query<RowDataPacket[]>(
        `SELECT p.id, p.codigo, p.regreso_estimado
         FROM tms_planes_viaje p
         WHERE p.empresa_id = ?
           AND p.estado IN ('En ruta', 'Cargado')
           AND p.regreso_estimado IS NOT NULL
           AND p.regreso_estimado < ?
           AND NOT EXISTS (
             SELECT 1 FROM flota_viajes fv
             WHERE fv.plan_id = p.id AND fv.empresa_id = p.empresa_id AND fv.estado = 'cerrado'
           )
         ORDER BY p.regreso_estimado ASC`,
        [empresaId, ahoraLocal()],
      );
      for (const r of rows) {
        items.push({
          id: `viaje-atrasado-${Number(r.id)}`,
          tipo: "alerta",
          titulo: "Viaje atrasado",
          detalle: `El viaje ${String(r.codigo)} superó su regreso estimado (${formatearTimestampVisible(r.regreso_estimado as string | Date | null)}) y aún no registra llegada.`,
          enlace: `/e/${slug}/programacion`,
          creadoAt: null,
        });
      }
    } catch (e) {
      console.error("[notificaciones] viajes_atrasados:", e);
    }
  }

  // FACT-1-TMS-REPORTES (Fase L): ahora que FACT-1 existe, "listos para
  // facturación" cuenta REALMENTE Cerrado + sin ninguna fila viva en
  // fact_factura_viajes + con el bridge clientes.tms_cliente_id ya
  // resuelto — la MISMA semántica que listarViajesPendientes/
  // condicionesViajesPendientes en src/lib/facturacion/facturas.ts
  // (nunca dos criterios que puedan divergir). Antes de FACT-1 esto solo
  // contaba estado='Cerrado' sin saber si ya tenía factura.
  if (puede("facturacion", "ver")) {
    try {
      const rows = await query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c
         FROM tms_planes_viaje p
         LEFT JOIN clientes cli ON cli.tms_cliente_id = p.cliente_id AND cli.empresa_id = p.empresa_id
         WHERE p.empresa_id = ? AND p.estado = 'Cerrado'
           AND cli.id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM fact_factura_viajes ffv WHERE ffv.plan_id = p.id)`,
        [empresaId],
      );
      const c = Number(rows[0]?.c ?? 0);
      if (c > 0) {
        items.push({
          id: "alerta-viajes-facturables",
          tipo: "alerta",
          titulo: "Viajes cerrados listos para facturación",
          detalle: `${c} viaje(s) cerrado(s) pendiente(s) de facturación`,
          enlace: `/e/${slug}/facturacion?vista=viajes-pendientes`,
          creadoAt: null,
        });
      }
    } catch (e) {
      console.error("[notificaciones] viajes_facturables:", e);
    }
  }

  // COMPRAS-NOTIFICACIONES (Parte E): mismo patrón que las alertas de
  // arriba (COUNT liviano, sin JOIN, gateado por el permiso explícito
  // correspondiente — nunca por rol ni por compras_requerimientos/tms).
  // tipo "aprobacion" (no "alerta"): contribuye al badge `pendientes` ya
  // existente, igual que las aprobaciones de flota. Autoautorización
  // (COMPRAS-NOTIFICACIONES Parte D): el propio requerimiento del
  // autorizante SIGUE contando aquí — la campana refleja el estado real
  // de la tabla, no quién lo creó; el guard del endpoint de decisión ya
  // decide quién puede actuar. Sin acciones directas aprobar/rechazar:
  // esa decisión exige firma + version vigente, solo desde el listado.
  if (puede("compras_autorizar", "editar")) {
    try {
      const rows = await query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM compras_requerimientos WHERE empresa_id = ? AND estado = 'Pendiente'`,
        [empresaId],
      );
      const c = Number(rows[0]?.c ?? 0);
      if (c > 0) {
        items.push({
          id: "alerta-compras-autorizar",
          tipo: "aprobacion",
          titulo: "Requerimientos de compra pendientes de autorización",
          detalle: `${c} requerimiento(s) pendiente(s) de autorización`,
          enlace: `/e/${slug}/compras/requerimientos`,
          creadoAt: null,
        });
      }
    } catch (e) {
      console.error("[notificaciones] compras_autorizar:", e);
    }
  }

  return NextResponse.json({
    notificaciones: items,
    pendientes: items.filter((i) => i.tipo === "aprobacion").length,
  });
}

export const GET = protegerSaturacion(GET_b10);
