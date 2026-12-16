import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { crearEjercicioConPeriodos } from "../calendario";
import { crearCuentaBancaria } from "@/lib/tesoreria/cuentas";
import { crearCliente } from "@/lib/clientes/repository";
import type { AmbitoContable } from "../ambito";
import { escritor, lector, ErrorMigracion, cent, dec } from "./importador";
import { promoverCxcAbiertoTx, reversarCxcAbiertoTx } from "@/lib/contabilidad/cxc/abiertos-neutros-lab";

/**
 * Promoción CONTROLADA de registros PREPARADOS (MIL-ACEL-18 A). Cada clase se promueve SOLO mediante el escritor propietario de su módulo; este módulo no inserta en tablas ajenas.
 * Reglas: autorización explícita de B1 «aprobación» + `autorizo: true`; nunca contabiliza (no crea partidas ni asientos); idempotente (un registro ya existente en destino se marca promovido sin escribir otra vez);
 * lo promovido bloquea la reversión del lote. Clases sin política o sin escritor aprobado se rechazan con un código y un motivo (no se inventa nada).
 * Sin transacción compartida con los escritores propietarios (cada uno abre la suya y toma sus propios bloqueos): el orden es autorizar → escribir en el propietario → marcar.
 * EXCEPCIÓN MIL-ACEL-20: CXC_ABIERTO usa el PUERTO TRANSACCIONAL de Codex (MIL-ACEL-CXC-09) dentro de UNA transacción del motor: documento + marca «promovido» son atómicos y no se crea otro escritor de cartera.
 */
export type ClasePromovible = "PERIODO" | "CLIENTE" | "SALDO_BANCARIO" | "CXC_ABIERTO";
export type ClasePreparada = ClasePromovible | "PROVEEDOR" | "CHEQUE_PENDIENTE" | "DOC_CXP";
export const CLASES_PREPARADAS: ClasePreparada[] = ["PERIODO", "CLIENTE", "PROVEEDOR", "SALDO_BANCARIO", "CHEQUE_PENDIENTE", "DOC_CXP", "CXC_ABIERTO"];
/** Motivos de las clases que NO se promueven todavía: dependen de decisiones de negocio o de contratos de otros propietarios. */
export const NO_PROMOVIBLES: Record<string, string> = {
  PROVEEDOR: "Requiere régimen fiscal y configuración de retenciones por entidad (cxp_proveedor_fiscal), que son decisiones de Contabilidad: no se inventan.",
  CHEQUE_PENDIENTE: "Requiere un contrato de Tesorería para documentos de apertura (numeración, voucher y efecto contable); crear cheques emitidos sin él alteraría correlativos y bancos.",
  DOC_CXP: "El saldo ya forma parte del saldo contable inicial: promoverlo por el escritor de facturas duplicaría el asiento. Requiere el contrato de documentos de apertura de CxP y la política de IVA/ISR.",
};
export interface Puertos {
  crearEjercicio: typeof crearEjercicioConPeriodos;
  crearCuentaBancaria: typeof crearCuentaBancaria;
  crearCliente: (empresaId: number, d: { codigo: string; nombre: string; nit: string | null; estado: string }) => Promise<unknown>;
  existeCliente: (c: PoolConnection, empresaId: number, codigo: string) => Promise<boolean>;
  promoverCxcAbierto: typeof promoverCxcAbiertoTx;
  reversarCxcAbierto: typeof reversarCxcAbiertoTx;
}
export const PUERTOS: Puertos = {
  crearEjercicio: crearEjercicioConPeriodos,
  crearCuentaBancaria,
  crearCliente: (e, d) => crearCliente(e, { codigo: d.codigo, nombre: d.nombre, nit: d.nit ?? undefined, estado: d.estado === "INACTIVO" ? "Inactivo" : "Activo" } as never),
  promoverCxcAbierto: promoverCxcAbiertoTx,
  reversarCxcAbierto: reversarCxcAbiertoTx,
  existeCliente: async (c, e, codigo) => { const [r] = await c.query<RowDataPacket[]>("SELECT 1 FROM clientes WHERE empresa_id=? AND codigo=? LIMIT 1", [e, codigo]); return r.length > 0; },
};
const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v) as Record<string, unknown>;

export const listarPreparados = (e: number, a: AmbitoContable, clase?: string) => lector(e, a, async c => {
  if (clase && !(CLASES_PREPARADAS as string[]).includes(clase)) throw new ErrorMigracion("Clase inválida.", "CLASE_INVALIDA", 400);
  const [r] = await c.query<RowDataPacket[]>(`SELECT id, lote_id, clase, clave, datos, monto, promovido FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=?${clase ? " AND clase=?" : ""} ORDER BY clase, clave`, clase ? [e, a.entidadId, clase] : [e, a.entidadId]);
  return r.map(x => ({ id: Number(x.id), loteId: Number(x.lote_id), clase: String(x.clase), clave: String(x.clave), datos: json(x.datos), monto: String(x.monto), promovido: Number(x.promovido) === 1, promovible: !NO_PROMOVIBLES[String(x.clase)], motivoNoPromovible: NO_PROMOVIBLES[String(x.clase)] ?? null }));
});

export interface OpcionesPromocion { autorizo?: unknown; bancos?: Record<string, { banco?: unknown; alias?: unknown }>; codigoEjercicio?: unknown }
export async function promover(e: number, usuario: string, a: AmbitoContable, clase: string, o: OpcionesPromocion, puertos: Puertos = PUERTOS) {
  if (NO_PROMOVIBLES[clase]) throw new ErrorMigracion(NO_PROMOVIBLES[clase], "PROMOCION_NO_DISPONIBLE");
  if (!["PERIODO", "CLIENTE", "SALDO_BANCARIO", "CXC_ABIERTO"].includes(clase)) throw new ErrorMigracion("Clase inválida.", "CLASE_INVALIDA", 400);
  if (o.autorizo !== true) throw new ErrorMigracion("La promoción exige autorización explícita (autorizo=true).", "AUTORIZACION_EXPLICITA", 400);
  if (clase === "CXC_ABIERTO") return promoverCxcAbiertos(e, usuario, a, puertos);
  // 1) autorización B1 «aprobación» y lectura de los pendientes (bloqueados), en una transacción corta
  const pend = await escritor(e, a, async c => {
    const [r] = await c.query<RowDataPacket[]>("SELECT id, clave, datos FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase=? AND promovido=0 ORDER BY clave FOR UPDATE", [e, a.entidadId, clase]);
    return r.map(x => ({ id: Number(x.id), clave: String(x.clave), datos: json(x.datos) }));
  }, "aprobacion");
  if (!pend.length) return { clase, promovidos: 0, yaExistian: 0, repetido: true, detalle: [] as string[] };
  const marcar = (ids: number[]) => escritor(e, a, async c => { await c.query("UPDATE cont_mig_preparados_lab SET promovido=1 WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [e, a.entidadId, ids]); }, "aprobacion");
  const detalle: string[] = []; let creados = 0, existentes = 0;
  if (clase === "PERIODO") {
    const per = pend.map(p => ({ ini: String(p.datos.fecha_inicio), fin: String(p.datos.fecha_fin) })).sort((x, y) => x.ini.localeCompare(y.ini));
    const ini = per[0].ini, fin = per[per.length - 1].fin, codigo = typeof o.codigoEjercicio === "string" && o.codigoEjercicio.trim() ? o.codigoEjercicio.trim() : `MIG-${ini.slice(0, 4)}`;
    const periodos = per.map(p => ({ codigo: `P${p.ini.slice(0, 7).replace("-", "")}`, fechaInicio: p.ini, fechaFin: p.fin }));
    try { await puertos.crearEjercicio(e, usuario, a, { codigo, fechaInicio: ini, fechaFin: fin, periodos }); creados = pend.length; detalle.push(`Ejercicio ${codigo} creado en estado CONFIGURADO (no se abre ni activa el control de períodos).`); }
    catch (err) {
      const m = (err as Error).message ?? "";
      if (/Ya existe un ejercicio/.test(m)) { const ok = await ejercicioIgual(e, a, codigo, ini, fin, periodos.length); if (!ok) throw new ErrorMigracion("Ya existe un ejercicio con ese código o fechas distintas: no se promueve.", "EJERCICIO_EN_CONFLICTO"); existentes = pend.length; detalle.push(`Ejercicio ${codigo} ya existía con las mismas fechas y períodos.`); }
      else if (err instanceof Error && err.name === "ZodError") throw new ErrorMigracion("Los períodos preparados no forman un calendario válido (consecutivos, sin huecos, dentro de un ejercicio).", "CALENDARIO_INVALIDO");
      else throw err;
    }
    await marcar(pend.map(p => p.id));
  } else if (clase === "CLIENTE") {
    for (const p of pend) {
      const cod = String(p.datos.codigo ?? p.clave);
      const existe = await escritor(e, a, c => puertos.existeCliente(c, e, cod), "aprobacion").catch(() => false);
      if (existe) { existentes++; await marcar([p.id]); continue; }
      await puertos.crearCliente(e, { codigo: cod, nombre: String(p.datos.nombre), nit: p.datos.nit ? String(p.datos.nit) : null, estado: String(p.datos.estado ?? "ACTIVO") });
      creados++; await marcar([p.id]);
    }
  } else {
    const cfg = o.bancos ?? {};
    for (const p of pend) {
      const cuentaCod = String(p.datos.cuenta), b = cfg[cuentaCod];
      if (!b || typeof b.banco !== "string" || !b.banco.trim() || typeof b.alias !== "string" || !b.alias.trim()) throw new ErrorMigracion(`Indique banco y alias para la cuenta «${cuentaCod}»: no se inventan.`, "DATOS_BANCO_FALTANTES", 400);
    }
    for (const p of pend) {
      const cuentaCod = String(p.datos.cuenta), b = cfg[cuentaCod] as { banco: string; alias: string };
      const cuentaId = await escritor(e, a, async c => { const [r] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e, a.entidadId, cuentaCod]); return r.length ? Number(r[0].id) : null; }, "aprobacion");
      if (cuentaId == null) throw new ErrorMigracion(`La cuenta «${cuentaCod}» ya no existe.`, "CUENTA_INEXISTENTE");
      const ya = await escritor(e, a, async c => { const [r] = await c.query<RowDataPacket[]>("SELECT 1 FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND cuenta_id=?", [e, a.entidadId, cuentaId]); return r.length > 0; }, "aprobacion");
      if (ya) existentes++; else { await puertos.crearCuentaBancaria({ empresaId: e, entidadId: a.entidadId }, { id: a.usuarioId }, { cuentaContableId: cuentaId, banco: b.banco, alias: b.alias, moneda: String(p.datos.moneda ?? "GTQ") }); creados++; }
      await marcar([p.id]);
    }
    detalle.push("Se creó la cuenta bancaria; el saldo bancario inicial NO se asienta ni se concilia aquí (queda como evidencia preparada).");
  }
  return { clase, promovidos: creados, yaExistian: existentes, repetido: false, detalle };
}
/**
 * Promueve los documentos abiertos de CxC preparados con el puerto PROPIETARIO de Codex, todos en UNA transacción (todo o nada). Cada fila usa la identidad estable `CXCA:<cliente>|<documento>`;
 * un reintento idéntico es idempotente y un contenido distinto con la misma identidad rechaza. No crea facturas, partidas ni asientos.
 */
async function promoverCxcAbiertos(e: number, usuario: string, a: AmbitoContable, puertos: Puertos) {
  return escritor(e, a, async c => {
    const [r] = await c.query<RowDataPacket[]>("SELECT id, clave, datos, monto FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase='CXC_ABIERTO' AND promovido=0 ORDER BY clave FOR UPDATE", [e, a.entidadId]);
    if (!r.length) return { clase: "CXC_ABIERTO", promovidos: 0, yaExistian: 0, repetido: true, detalle: [] as string[] };
    let creados = 0, existentes = 0;
    for (const p of r) {
      const d = json(p.datos);
      try {
        const res = await puertos.promoverCxcAbierto(c, e, a, usuario, { clienteCodigo: String(d.cliente), documento: String(d.documento), fecha: String(d.fecha), vencimiento: String(d.vencimiento), saldo: String(p.monto), moneda: "GTQ", identidadMigracion: String(d.identidad ?? `CXCA:${p.clave}`) });
        if (res.repetido) existentes++; else creados++;
      } catch (err) {
        const x = err as { message?: string; codigo?: string; code?: string; status?: number };
        if (x.code === "ER_LOCK_DEADLOCK" || x.code === "ER_CHECKREAD") throw err;   // reintentable: se propaga intacta
        throw new ErrorMigracion(`Documento «${String(p.clave)}»: ${x.message ?? "rechazado"} (${x.codigo ?? "PUERTO_CXC"}). No se promovió ningún documento del lote.`, "PROMOCION_RECHAZADA", x.status === 403 ? 403 : 409);
      }
      await c.query("UPDATE cont_mig_preparados_lab SET promovido=1 WHERE empresa_id=? AND entidad_id=? AND id=?", [e, a.entidadId, p.id]);
    }
    return { clase: "CXC_ABIERTO", promovidos: creados, yaExistian: existentes, repetido: false, detalle: ["Documentos registrados en el puerto de laboratorio de CxC (sin factura fiscal ni asiento). NO son cartera operativa hasta que CxC publique sus recorridos."] };
  }, "aprobacion");
}

/** Reversión CONTROLADA de la promoción de documentos abiertos de CxC: reversa cada documento con el escritor propietario y desmarca «promovido» (la evidencia queda en CxC y en el historial). */
export async function revertirPromocionCxcAbiertos(e: number, usuario: string, a: AmbitoContable, o: { autorizo?: unknown; motivo?: unknown }, puertos: Puertos = PUERTOS) {
  if (o.autorizo !== true) throw new ErrorMigracion("La reversión de una promoción exige autorización explícita (autorizo=true).", "AUTORIZACION_EXPLICITA", 400);
  const motivo = typeof o.motivo === "string" ? o.motivo.trim() : "";
  if (motivo.length < 5 || motivo.length > 300) throw new ErrorMigracion("Indique el motivo de la reversión (5–300 caracteres).", "CAMPO_INVALIDO", 400);
  return escritor(e, a, async c => {
    const [r] = await c.query<RowDataPacket[]>("SELECT id, clave, datos FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase='CXC_ABIERTO' AND promovido=1 ORDER BY clave FOR UPDATE", [e, a.entidadId]);
    let n = 0;
    for (const p of r) {
      const identidad = String(json(p.datos).identidad ?? `CXCA:${p.clave}`);
      const [d] = await c.query<RowDataPacket[]>("SELECT id FROM cxc_abiertos_neutros_lab WHERE empresa_id=? AND entidad_id=? AND identidad_migracion=? FOR UPDATE", [e, a.entidadId, identidad]);
      if (d.length !== 1) throw new ErrorMigracion(`El documento «${String(p.clave)}» no se encuentra en CxC: no se revierte nada.`, "VINCULO_NO_ACREDITADO", 409);
      try { await puertos.reversarCxcAbierto(c, e, a, usuario, Number(d[0].id), motivo); }
      catch (err) { const x = err as { message?: string; codigo?: string; code?: string }; if (x.code === "ER_LOCK_DEADLOCK" || x.code === "ER_CHECKREAD") throw err; throw new ErrorMigracion(`Documento «${String(p.clave)}»: ${x.message ?? "rechazado"} (${x.codigo ?? "PUERTO_CXC"}). No se revirtió ningún documento.`, "REVERSION_RECHAZADA"); }
      await c.query("UPDATE cont_mig_preparados_lab SET promovido=0 WHERE empresa_id=? AND entidad_id=? AND id=?", [e, a.entidadId, p.id]); n++;
    }
    return { clase: "CXC_ABIERTO", revertidos: n };
  }, "aprobacion");
}

async function ejercicioIgual(e: number, a: AmbitoContable, codigo: string, ini: string, fin: string, n: number) {
  return lector(e, a, async c => {
    const [r] = await c.query<RowDataPacket[]>("SELECT id FROM cont_ejercicios WHERE empresa_id=? AND entidad_id=? AND codigo=? AND fecha_inicio=? AND fecha_fin=?", [e, a.entidadId, codigo, ini, fin]);
    if (!r.length) return false;
    const [p] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_periodos WHERE empresa_id=? AND entidad_id=? AND ejercicio_id=?", [e, a.entidadId, r[0].id]);
    return Number(p[0].n) === n;
  });
}

/**
 * Conciliación entre los AUXILIARES preparados y la APERTURA del Mayor (saldos contables importados a una fecha de corte). Solo informa diferencias: no ajusta, no asienta y no decide política.
 * Bancos: saldo bancario preparado vs saldo deudor-acreedor de su cuenta en la apertura. CxP: total de documentos abiertos vs saldo acreedor de la cuenta con rol PROVEEDORES en la apertura.
 */
export const conciliarAuxiliarApertura = (e: number, a: AmbitoContable, corte: string) => lector(e, a, async c => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(corte) || Number.isNaN(Date.parse(`${corte}T00:00:00Z`))) throw new ErrorMigracion("Fecha de corte inválida.", "CAMPO_INVALIDO", 400);
  const [lin] = await c.query<RowDataPacket[]>("SELECT r.datos FROM cont_mig_registros r JOIN cont_mig_lotes l ON l.id=r.lote_id WHERE r.empresa_id=? AND r.entidad_id=? AND l.formato='NEUTRO-SALDOS-CONTABLES-1' AND l.estado='IMPORTADO' AND r.estado='ACEPTADO' AND r.clave_origen=?", [e, a.entidadId, `SI-${corte}`]);
  const apertura = new Map<string, bigint>();
  for (const r of lin) for (const l of (json(r.datos).lineas as { cuenta?: string; debe: string; haber: string }[]) ?? []) if (l.cuenta) apertura.set(l.cuenta, (apertura.get(l.cuenta) ?? BigInt(0)) + (cent(l.debe) ?? BigInt(0)) - (cent(l.haber) ?? BigInt(0)));
  const [prep] = await c.query<RowDataPacket[]>("SELECT clase, clave, datos, monto FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase IN ('SALDO_BANCARIO','DOC_CXP','CXC_ABIERTO')", [e, a.entidadId]);
  const f = (v: bigint) => (v < BigInt(0) ? `-${dec(-v)}` : dec(v)), cs = (m: unknown) => { const t = String(m), neg = t.startsWith("-"), v = cent(neg ? t.slice(1) : t) ?? BigInt(0); return neg ? -v : v; };
  const bancos = prep.filter(p => p.clase === "SALDO_BANCARIO" && json(p.datos).fecha_corte === corte).map(p => { const cu = String(json(p.datos).cuenta), aux = cs(p.monto), ap = apertura.get(cu) ?? null; return { cuenta: cu, auxiliar: f(aux), apertura: ap == null ? null : f(ap), diferencia: ap == null ? null : f(aux - ap), cuadra: ap != null && aux === ap }; });
  const cxp = prep.filter(p => p.clase === "DOC_CXP").reduce((s, p) => s + cs(p.monto), BigInt(0));
  const [rol] = await c.query<RowDataPacket[]>("SELECT cu.codigo FROM cont_cuentas_rol r JOIN cont_cuentas cu ON cu.id=r.cuenta_id WHERE r.empresa_id=? AND r.entidad_id=? AND r.rol='PROVEEDORES' LIMIT 1", [e, a.entidadId]).catch(() => [[]] as unknown as [RowDataPacket[]]);
  const cuentaCxp = rol[0] ? String(rol[0].codigo) : null, apCxp = cuentaCxp ? -(apertura.get(cuentaCxp) ?? BigInt(0)) : null;
  const cxc = prep.filter(p => p.clase === "CXC_ABIERTO").reduce((s, p) => s + cs(p.monto), BigInt(0)), hayCxc = prep.some(p => p.clase === "CXC_ABIERTO");
  const [rolC] = await c.query<RowDataPacket[]>("SELECT cu.codigo FROM cont_cuentas_rol r JOIN cont_cuentas cu ON cu.id=r.cuenta_id WHERE r.empresa_id=? AND r.entidad_id=? AND r.rol='CLIENTES' LIMIT 1", [e, a.entidadId]).catch(() => [[]] as unknown as [RowDataPacket[]]);
  const cuentaCxc = rolC[0] ? String(rolC[0].codigo) : null, apCxc = cuentaCxc ? (apertura.get(cuentaCxc) ?? BigInt(0)) : null;
  return {
    corte, aviso: "Solo informa diferencias: no ajusta el Mayor ni crea partidas. Las diferencias son partidas conciliatorias pendientes de decisión de Contabilidad.",
    aperturaDisponible: lin.length > 0, bancos,
    cxp: { cuentaRol: cuentaCxp, auxiliar: f(cxp), apertura: apCxp == null ? null : f(apCxp), diferencia: apCxp == null ? null : f(cxp - apCxp), cuadra: apCxp != null && cxp === apCxp },
    cxc: { cuentaRol: cuentaCxc, auxiliar: f(cxc), apertura: apCxc == null ? null : f(apCxc), diferencia: apCxc == null ? null : f(cxc - apCxc), cuadra: apCxc != null && cxc === apCxc, hayDocumentos: hayCxc },
    cuadra: lin.length > 0 && bancos.every(b => b.cuadra) && apCxp != null && cxp === apCxp && (!hayCxc || (apCxc != null && cxc === apCxc)),
  };
});
