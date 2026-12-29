import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { query, type SqlParams } from "@/lib/db";
import { requireTenantGastos } from "@/lib/tenant";
import { listarVehiculosActivosAccesibles, predicadoVehiculoAccesible } from "@/lib/flota/acceso";
import { canonicosDeAlias } from "@/lib/flota/vehiculos-alias";
import { CATEGORIAS_GASTO, METODOS_PAGO_GASTO } from "@/lib/tms/gastos";
import { esUsuarioSolicitanteFondosGastos } from "@/lib/tms/identidad-administrativa";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * Catálogos livianos para los formularios de Gastos/Fondos (empleado,
 * vehículo, cliente, viaje) — bajo el MISMO permiso que el resto del
 * módulo (requireTenantGastos), para no depender de permisos de otros
 * módulos (RRHH/Flota) que un usuario de Gastos podría no tener. Solo
 * lee id + etiqueta de cada catálogo existente — no duplica ninguna
 * tabla ni lógica de negocio.
 */
async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantGastos(slug, "ver");
  if (guard.error) return guard.error;
  const eid = guard.empresa.id;

  const consultar = async (catalogo: string, sql: string, params: SqlParams) => {
    try {
      return await query<RowDataPacket[]>(sql, params);
    } catch (error) {
      console.error(`[tms/gastos/catalogos] Falló catálogo ${catalogo}`, error);
      throw new Error(`No se pudo cargar el catálogo de ${catalogo}.`);
    }
  };

  try {
    const [empleados, vehiculos, clientes, planes, usuarios, entidadesRequirentes] = await Promise.all([
    consultar("empleados",
      "SELECT id, codigo, nombre, puesto, cuenta_bancaria, telefono FROM empleados WHERE empresa_id = ? AND estado = 'Activo' ORDER BY nombre LIMIT 1000",
      [eid],
    ),
    // Vehículos PROPIOS + COMPARTIDOS con la empresa activa (la regla real de Flota), solo activos, sin duplicados (helper único de acceso.ts).
    // Antes: solo `WHERE empresa_id = ?`, que dejaba fuera las unidades compartidas (p. ej. C-091BXF de Frescofresh visto desde Mónaco).
    (async () => {
      try {
        return await listarVehiculosActivosAccesibles(eid);
      } catch (error) {
        console.error("[tms/gastos/catalogos] Falló catálogo vehículos", error);
        throw new Error("No se pudo cargar el catálogo de vehículos.");
      }
    })(),
    consultar("clientes",
      "SELECT id, nombre, nit FROM tms_clientes WHERE empresa_id = ? AND estado = 'Activo' ORDER BY nombre LIMIT 1000",
      [eid],
    ),
    consultar("planes",
      `SELECT p.id, p.codigo, p.cliente_id, c.nombre AS cliente_nombre, DATE_FORMAT(p.fecha_plan, '%Y-%m-%d') AS fecha_plan,
              u.flota_vehiculo_id AS vehiculo_id, fv.placa,
              pil.id_empleado AS empleado_id, e.nombre AS empleado_nombre,
              e.puesto AS empleado_puesto, e.cuenta_bancaria AS empleado_cuenta, e.telefono AS empleado_telefono
       FROM tms_planes_viaje p
       LEFT JOIN tms_clientes c ON c.id = p.cliente_id AND c.empresa_id = p.empresa_id
       LEFT JOIN tms_unidades u ON u.id = p.unidad_id AND u.empresa_id = p.empresa_id
       LEFT JOIN flota_vehiculos fv ON fv.id = u.flota_vehiculo_id AND ${predicadoVehiculoAccesible("fv", "p.empresa_id")}
       LEFT JOIN tms_personal pil ON pil.id = p.piloto_id AND pil.empresa_id = p.empresa_id
       LEFT JOIN empleados e ON e.id = pil.id_empleado AND e.empresa_id = p.empresa_id
       WHERE p.empresa_id = ? ORDER BY p.id DESC LIMIT 500`,
      [eid],
    ),
    // SOLICITUD-FONDOS-PDF-AUTORIZADO-1 (§3) — usuarios reales con acceso
    // a esta empresa (usuario_empresa o acceso_todas_empresas), para el
    // selector opcional "Requirente (usuario)" — solo un usuario real
    // puede tener firma en "Mi firma" (usuario_firmas está keyed por
    // usuario_id, NUNCA por empleado_id, ver src/lib/firmas/usuario-firmas.ts),
    // mismo criterio inverso que empresasParaUsuario() en src/lib/empresas.ts.
    consultar("usuarios",
      `SELECT DISTINCT u.id, u.nombre, u.rol_global
       FROM usuarios u
       LEFT JOIN usuario_empresa ue ON ue.usuario_id = u.id AND ue.empresa_id = ?
       WHERE u.activo = 1 AND (ue.usuario_id IS NOT NULL OR u.acceso_todas_empresas = 1)
       ORDER BY u.nombre LIMIT 1000`,
      [eid],
    ),
    consultar("entidades requirentes",
      `SELECT id, codigo, nombre
       FROM cont_entidades
       WHERE empresa_id = ? AND activa = 1 AND codigo IN ('KT', 'MONACO')
       ORDER BY codigo`,
      [eid],
    ),
    ]);

    // Una unidad TMS puede seguir ligada a un vehículo absorbido por una fusión: el formulario debe recibir el canónico (el absorbido ya no
    // es seleccionable y la base rechaza referencias nuevas a él). La historia no se toca.
    const canonicos = await canonicosDeAlias(planes.map((r) => Number(r.vehiculo_id)).filter((v) => Number.isInteger(v) && v > 0), eid);

    return NextResponse.json(
    {
      empleados: empleados.map((r) => ({ id: Number(r.id), codigo: String(r.codigo), nombre: String(r.nombre), puesto: r.puesto != null ? String(r.puesto) : null, cuentaBancaria: r.cuenta_bancaria != null ? String(r.cuenta_bancaria) : null, telefono: r.telefono != null ? String(r.telefono) : null })),
      // `compartido`/`empresaDuena*` son aditivos: los consumidores anteriores solo leían id/placa/marca/modelo.
      vehiculos: vehiculos.map((r) => ({
        id: Number(r.id), placa: String(r.placa), marca: r.marca != null ? String(r.marca) : null, modelo: r.modelo != null ? String(r.modelo) : null,
        compartido: Number(r.compartido ?? 0) === 1,
        empresaDuenaId: r.empresa_id != null ? Number(r.empresa_id) : null,
        empresaDuenaNombre: r.empresa_duena_nombre != null ? String(r.empresa_duena_nombre) : null,
      })),
      clientes: clientes.map((r) => ({ id: Number(r.id), codigo: null, nombre: String(r.nombre), nit: r.nit != null ? String(r.nit) : null })),
      planes: planes.map((r) => ({
        id: Number(r.id), codigo: String(r.codigo),
        clienteId: r.cliente_id != null ? Number(r.cliente_id) : null,
        clienteNombre: r.cliente_nombre != null ? String(r.cliente_nombre) : null,
        fechaPlan: String(r.fecha_plan),
        vehiculoId: r.vehiculo_id != null ? (canonicos.get(Number(r.vehiculo_id))?.id ?? Number(r.vehiculo_id)) : null,
        placa: r.vehiculo_id != null && canonicos.get(Number(r.vehiculo_id))?.placa != null ? String(canonicos.get(Number(r.vehiculo_id))!.placa) : (r.placa != null ? String(r.placa) : null),
        empleadoId: r.empleado_id != null ? Number(r.empleado_id) : null,
        empleadoNombre: r.empleado_nombre != null ? String(r.empleado_nombre) : null,
        empleadoPuesto: r.empleado_puesto != null ? String(r.empleado_puesto) : null,
        empleadoCuenta: r.empleado_cuenta != null ? String(r.empleado_cuenta) : null,
        empleadoTelefono: r.empleado_telefono != null ? String(r.empleado_telefono) : null,
      })),
      usuarios: usuarios.map((r) => ({ id: Number(r.id), nombre: String(r.nombre) })),
      usuariosOperaciones: usuarios.filter((r) => esUsuarioSolicitanteFondosGastos(r.rol_global)).map((r) => ({ id: Number(r.id), nombre: String(r.nombre) })),
      solicitantes: usuarios.filter((r) => esUsuarioSolicitanteFondosGastos(r.rol_global)).map((r) => ({ id: Number(r.id), nombre: String(r.nombre) })),
      entidadesRequirentes: entidadesRequirentes.map((r) => ({ id: Number(r.id), codigo: String(r.codigo), nombre: String(r.nombre) })),
      // FONDOS-GASTOS-METODO-PAGO-1 — catálogo compartido: Fondos ya
      // reutiliza este endpoint para empleados/vehículos/clientes/planes,
      // ahora también para el selector de método de pago (mismo catálogo
      // que ya usa Gastos, sin duplicarlo).
      metodosPago: METODOS_PAGO_GASTO,
      // GASTOS-COMPROBANTE-404-1 — mismo criterio: Fondos tenía un
      // arreglo de categorías propio, hardcodeado y desactualizado
      // (nunca recibió "Comida"/"Aceite"/"Medicamento"/"Bonificación" ni
      // ahora "Reintegro de gastos", aunque el backend ya las acepta —
      // ver categoria: z.enum(CATEGORIAS_GASTO) en fondos/route.ts). Se
      // expone aquí, la MISMA fuente que ya usa Gastos, para que
      // fondos/page.tsx deje de duplicarlo.
      categorias: CATEGORIAS_GASTO,
    },
    { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : "No se pudieron cargar los catálogos.";
    return NextResponse.json({ error: mensaje }, { status: 500, headers: { "Cache-Control": "private, no-store" } });
  }
}

export const GET = protegerSaturacion(GET_b10);
