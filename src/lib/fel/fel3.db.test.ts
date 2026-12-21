import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({
  getPool: () => {
    if (!holder.pool) throw new Error("Sin conexión local fixture");
    return holder.pool;
  },
}));

import type { FelProvider } from "./provider";
import { MockFelProvider, type OpcionesMockFel } from "./providers/mock";
import { ejecutarReconciliacionLab, ejecutarSiCorrespondeLab, guardarProgramaLab, historialReconciliacionLab, consultarInciertosLab, ErrorReconciliacion, ARRENDAMIENTO_SEGUNDOS } from "./reconciliacion-laboratorio";
import { crearServicioFel, type ActorFel, type ResultadoFel } from "./servicio";
import { certificadosSinXml, guardarArtefactosTx, listarArtefactos, obtenerArtefacto, sha256, verificarIntegridad } from "./artefactos";

/**
 * FEL-3a/3b (artefactos y reconciliación) contra MariaDB DESECHABLE. Se OMITE salvo FEL3_ARNES_DESTRUCTIVO=SI y FEL3_DB_PORT.
 * Ejecuta el código REAL de servicio.ts y el SQL REAL de la migración (dos veces). Datos 100 % sintéticos; no hay red.
 *   FEL3_ARNES_DESTRUCTIVO=SI FEL3_DB_PORT=3410 npx vitest run src/lib/fel/fel3.db.test.ts --no-file-parallelism   (CI: 3411 con FEL3_EXIGIR_11_8_9=SI)
 */
const port = process.env.FEL3_ARNES_DESTRUCTIVO === "SI" ? Number(process.env.FEL3_DB_PORT ?? 0) : 0;
const database = `fel3_test_${randomUUID().replaceAll("-", "")}`;
const actor: ActorFel = { empresaId: 7, usuarioId: 4, usuario: "fixture" };
const otroActor: ActorFel = { empresaId: 8, usuarioId: 4, usuario: "fixture" };
const clave = () => randomUUID();

let sigId = 100;

async function sql<T extends RowDataPacket = RowDataPacket>(texto: string, params: unknown[] = []): Promise<T[]> {
  const [r] = await holder.pool!.query<T[]>(texto, params);
  return r;
}
const conteo = async (tabla: string, where = "1=1", params: unknown[] = []) =>
  Number((await sql<RowDataPacket>(`SELECT COUNT(*) AS n FROM ${tabla} WHERE ${where}`, params))[0].n);

async function factura(delta: { empresa?: number; entidad?: number | null; estado?: string; moneda?: string; retencion?: number; lineas?: boolean; cliente?: number } = {}) {
  const id = sigId++;
  const entidad = delta.entidad === undefined ? 9 : delta.entidad;
  await holder.pool!.execute(
    `INSERT INTO fact_facturas (id, empresa_id, cliente_id, entidad_id, estado_admin, moneda, fecha_emision, monto_total, retencion_iva_pct)
     VALUES (?, ?, ?, ?, ?, ?, '2026-10-13', 112.00, ?)`,
    [id, delta.empresa ?? 7, delta.cliente ?? 1, entidad, delta.estado ?? "Borrador", delta.moneda ?? "GTQ", delta.retencion ?? 0],
  );
  if (delta.lineas !== false) {
    await holder.pool!.execute(
      `INSERT INTO fact_factura_lineas (factura_id, orden, cantidad, descripcion, precio_unitario, valor, clasificacion, precio_incluye_iva, porcentaje_iva, base_monto, iva_monto, total_linea)
       VALUES (?, 1, 1, 'Servicio de prueba', 100, 100, 'SERVICIO', 0, 12, 100.00, 12.00, 112.00)`,
      [id],
    );
  }
  return id;
}

async function emisor(empresa: number, entidad: number, modo: string, ambientes: [string, string][] = [["TEST", "MOCK"]], conFiscales = true) {
  const [e] = await holder.pool!.execute<mysql.ResultSetHeader>(
    "INSERT INTO fel_emisores (empresa_id, entidad_id, modo) VALUES (?, ?, ?)", [empresa, entidad, modo],
  );
  for (const [ambiente, proveedor] of ambientes) {
    await holder.pool!.execute(
      "INSERT INTO fel_emisor_ambientes (empresa_id, emisor_id, ambiente, proveedor, nit_emisor, nombre_fiscal) VALUES (?, ?, ?, ?, ?, ?)",
      [empresa, e.insertId, ambiente, proveedor, conFiscales ? "NIT-PRUEBA-EMISOR" : null, conFiscales ? "Emisor de prueba" : null],
    );
  }
  return Number(e.insertId);
}

function servicio(mock: FelProvider, extra: Partial<Parameters<typeof crearServicioFel>[0]> = {}) {
  return crearServicioFel({ proveedores: (n) => (n === mock.nombre ? mock : null), ...extra });
}
const mockCon = (o: OpcionesMockFel = {}) => new MockFelProvider(o);
const doc = (r: ResultadoFel) => {
  if (r.resultado !== "DOCUMENTO") throw new Error(`Se esperaba DOCUMENTO y llegó ${r.resultado}`);
  return r.documento;
};
async function documentoRaw(id: number) {
  return (await sql("SELECT * FROM fel_documentos WHERE id = ?", [id]))[0];
}

async function insertarDocRaw(delta: Record<string, unknown>) {
  const base: Record<string, unknown> = {
    empresa_id: 7, factura_id: 0, emisor_id: 0, entidad_id: 9, ambiente: "TEST", proveedor: "MOCK", tipo_documento: "FACTURA",
    estado: "PENDIENTE", referencia_emisor: randomUUID(), huella_dto: "h", dto_json: "{}", creado_por: 4,
  };
  const fila = { ...base, ...delta };
  const cols = Object.keys(fila);
  return holder.pool!.execute(`INSERT INTO fel_documentos (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`, cols.map((c) => fila[c] as string | number | null));
}

describe.skipIf(!port)("FEL-3a/3b / MariaDB desechable", () => {
  let emisor7 = 0;
  let emisorEmpresa8 = 0;

  beforeAll(async () => {
    const c = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "", multipleStatements: true });
    try {
      const [v] = await c.query<RowDataPacket[]>("SELECT VERSION() AS v");
      if (process.env.FEL3_EXIGIR_11_8_9 === "SI") expect(String(v[0].v)).toContain("11.8.9");
      await c.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => c.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4`));
      await c.query(`USE ${database}`);
      await c.query(`
        CREATE TABLE empresas(id INT PRIMARY KEY) ENGINE=InnoDB;
        CREATE TABLE usuarios(id INT PRIMARY KEY, username VARCHAR(100)) ENGINE=InnoDB;
        CREATE TABLE cont_entidades(id INT PRIMARY KEY, empresa_id INT, UNIQUE(empresa_id,id)) ENGINE=InnoDB;
        CREATE TABLE clientes(id INT PRIMARY KEY, empresa_id INT, razon_social VARCHAR(250) NULL, nit VARCHAR(40) NULL, email VARCHAR(160) NULL, direccion VARCHAR(300) NULL) ENGINE=InnoDB;
        CREATE TABLE fact_facturas(id INT PRIMARY KEY, empresa_id INT NOT NULL, cliente_id INT NOT NULL, entidad_id INT NULL,
          estado_admin VARCHAR(20) NOT NULL, moneda CHAR(3) NOT NULL, fecha_emision DATE NULL, monto_total DECIMAL(14,2) NOT NULL,
          retencion_iva_pct TINYINT UNSIGNED NOT NULL DEFAULT 0) ENGINE=InnoDB;
        CREATE TABLE fact_factura_lineas(id INT AUTO_INCREMENT PRIMARY KEY, factura_id INT NOT NULL, orden SMALLINT NOT NULL, cantidad DECIMAL(12,2) NOT NULL,
          descripcion VARCHAR(500) NOT NULL, precio_unitario DECIMAL(14,2) NOT NULL, valor DECIMAL(14,2) NOT NULL, clasificacion VARCHAR(10) NOT NULL,
          precio_incluye_iva TINYINT(1) NOT NULL, porcentaje_iva DECIMAL(5,2) NOT NULL, base_monto DECIMAL(14,2) NOT NULL, iva_monto DECIMAL(14,2) NOT NULL,
          total_linea DECIMAL(14,2) NOT NULL) ENGINE=InnoDB;
        CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT) ENGINE=InnoDB;
        CREATE TABLE cont_eventos(id INT PRIMARY KEY) ENGINE=InnoDB;
        CREATE TABLE cont_asientos(id INT PRIMARY KEY) ENGINE=InnoDB;
        INSERT INTO empresas VALUES (7),(8);
        INSERT INTO usuarios VALUES (4,'fixture');
        INSERT INTO cont_entidades VALUES (9,7),(10,7),(11,8);
        INSERT INTO clientes VALUES (1,7,'Cliente Prueba S.A.','NIT-PRUEBA-CLI','c@example.test','Dirección de prueba'),
                                    (2,7,NULL,NULL,NULL,NULL),(3,8,'Cliente Otra Empresa','NIT-PRUEBA-OTRO',NULL,NULL);
      `);
      const ddl = readFileSync("sql/migrate-2026-10-fel-2a-modelo.sql", "utf8");
      await c.query(ddl);
      await c.query(readFileSync("src/lib/fel/sql/fel-3a-laboratorio.sql", "utf8"));
      await c.query(readFileSync("src/lib/fel/sql/fel-reconciliacion-laboratorio.sql", "utf8"));
    } finally {
      await c.end();
    }
    holder.pool = mysql.createPool({ host: "127.0.0.1", port, user: "root", password: "", database, connectionLimit: 12, multipleStatements: true });
    emisor7 = await emisor(7, 9, "TEST");
    emisorEmpresa8 = await emisor(8, 11, "TEST");
  });
  afterAll(async () => {
    await holder.pool?.end();
    if (port) { const c = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "" }); await c.query(`DROP DATABASE IF EXISTS ${database}`); await c.end(); }
  });

  const certificar = async (mock: FelProvider, empresa: ActorFel = actor, entidad = 9) => {
    const f = await factura({ empresa: empresa.empresaId, entidad, cliente: empresa.empresaId === 8 ? 3 : 1 });
    return doc(await servicio(mock).solicitarCertificacion(empresa, { facturaId: f, claveSolicitud: clave() }));
  };
  const conTx = async <T,>(fn: (c: mysql.PoolConnection) => Promise<T>) => { const c = await holder.pool!.getConnection(); try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); } };

  it("FEL-3a: una certificación con XML y PDF los conserva con su huella, en la misma transacción", async () => {
    const mock = mockCon({ conArtefactos: true });
    const d = await certificar(mock);
    expect(d.estado).toBe("CERTIFICADO");
    const lista = await listarArtefactos(7, d.documentoId);
    expect(lista.map(a => [a.tipo, a.origen])).toEqual([["PDF", "MOCK"], ["XML", "MOCK"]]);
    const xml = await obtenerArtefacto(7, d.documentoId, "XML");
    expect(xml.contenido.toString()).toContain(`autorizacion="${d.identidad!.autorizacion}"`);
    expect(xml.sha256).toBe(sha256(xml.contenido)); expect(xml.bytes).toBe(xml.contenido.length);
    expect((await obtenerArtefacto(7, d.documentoId, "PDF")).contenido.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await verificarIntegridad(7, d.documentoId)).every(r => r.ok)).toBe(true);
    expect(await conteo("auditoria", "accion='fel_artefactos_guardados'")).toBeGreaterThanOrEqual(1);
  });

  it("FEL-3a: idempotente (mismo contenido), nunca sobrescribe (contenido distinto) y solo se inserta", async () => {
    const mock = mockCon({ conArtefactos: true });
    const d = await certificar(mock);
    const xml = await obtenerArtefacto(7, d.documentoId, "XML");
    const rep = await conTx(c => guardarArtefactosTx(c, 7, d.documentoId, [{ tipo: "XML", contenido: xml.contenido }], "MOCK"));
    expect(rep).toEqual({ guardados: 0, repetidos: 1 });
    await expect(conTx(c => guardarArtefactosTx(c, 7, d.documentoId, [{ tipo: "XML", contenido: Buffer.from("<otro/>") }], "MOCK"))).rejects.toMatchObject({ codigoFel: "CONFLICTO_IDEMPOTENCIA" });
    expect((await obtenerArtefacto(7, d.documentoId, "XML")).sha256).toBe(xml.sha256);                    // el original sigue intacto
    expect(await conteo("fel_artefactos", "documento_id=?", [d.documentoId])).toBe(2);
    await expect(holder.pool!.query("UPDATE fel_artefactos SET bytes=bytes WHERE documento_id=?", [d.documentoId])).rejects.toThrow(/solo inserción/);
    await expect(holder.pool!.query("DELETE FROM fel_artefactos WHERE documento_id=?", [d.documentoId])).rejects.toThrow(/solo inserción/);
  });

  it("FEL-3a: la lectura verifica la huella; un contenido alterado NO se entrega y el informe lo señala", async () => {
    const d = await certificar(mockCon({ conArtefactos: true }));
    const c = await holder.pool!.getConnection();
    try {   // simula corrupción/manipulación saltándose la aplicación (en laboratorio se retira el trigger un instante)
      await c.query("DROP TRIGGER trg_fel_art_sin_update");
      await c.query("UPDATE fel_artefactos SET contenido = CAST('<manipulado/>' AS BINARY) WHERE documento_id=? AND tipo='XML'", [d.documentoId]);
      await c.query("CREATE TRIGGER trg_fel_art_sin_update BEFORE UPDATE ON fel_artefactos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fel_artefactos es de solo inserción'");
    } finally { c.release(); }
    await expect(obtenerArtefacto(7, d.documentoId, "XML")).rejects.toMatchObject({ codigoFel: "INTEGRIDAD_ARTEFACTO" });
    expect((await obtenerArtefacto(7, d.documentoId, "PDF")).bytes).toBeGreaterThan(0);                  // el otro artefacto sigue sano
    const inf = await verificarIntegridad(7, d.documentoId);
    expect(inf.find(r => r.tipo === "XML")).toMatchObject({ ok: false }); expect(inf.find(r => r.tipo === "PDF")).toMatchObject({ ok: true });
  });

  it("FEL-3a: solo un documento certificado conserva artefactos; el contenido se valida; otra empresa no ve nada", async () => {
    const mock = mockCon({ certificar: "PENDIENTE" });
    const pendiente = await certificar(mock);
    expect(pendiente.estado).toBe("PENDIENTE");
    await expect(conTx(c => guardarArtefactosTx(c, 7, pendiente.documentoId, [{ tipo: "XML", contenido: Buffer.from("<a/>") }], "MOCK"))).rejects.toMatchObject({ codigoFel: "ESTADO_NO_PERMITE" });
    const d = await certificar(mockCon());
    for (const malo of [{ tipo: "PDF" as const, contenido: Buffer.from("no es pdf") }, { tipo: "XML" as const, contenido: Buffer.from("") }, { tipo: "XML" as const, contenido: Buffer.from("texto sin etiqueta") }])
      await expect(conTx(c => guardarArtefactosTx(c, 7, d.documentoId, [malo], "MOCK"))).rejects.toMatchObject({ codigoFel: "SOLICITUD_INVALIDA" });
    await expect(conTx(c => guardarArtefactosTx(c, 7, d.documentoId, [{ tipo: "XML", contenido: Buffer.alloc(5 * 1024 * 1024 + 1, 60) }], "MOCK"))).rejects.toMatchObject({ codigoFel: "SOLICITUD_INVALIDA" });
    await expect(conTx(c => guardarArtefactosTx(c, 8, d.documentoId, [{ tipo: "XML", contenido: Buffer.from("<a/>") }], "MOCK"))).rejects.toMatchObject({ codigoFel: "NO_ENCONTRADO" });   // documento de otra empresa
    await conTx(c => guardarArtefactosTx(c, 7, d.documentoId, [{ tipo: "XML", contenido: Buffer.from("<a/>") }], "MOCK"));
    await expect(obtenerArtefacto(8, d.documentoId, "XML")).rejects.toMatchObject({ codigoFel: "NO_ENCONTRADO" });
    expect(await listarArtefactos(8, d.documentoId)).toEqual([]);
  });

  it("FEL-3a: artefactos inválidos del proveedor NO deshacen la certificación: se audita y el documento queda detectable", async () => {
    const mock = mockCon({ conArtefactos: true });
    const original = mock.certificar.bind(mock);
    mock.certificar = async s => { const r = await original(s); return r.tipo === "CERTIFICADO" ? { ...r, artefactos: { xml: "<ok/>", pdf: new TextEncoder().encode("basura") } } : r; };
    const d = await certificar(mock);
    expect(d.estado).toBe("CERTIFICADO");
    expect(await conteo("auditoria", "accion='fel_artefacto_rechazado'")).toBeGreaterThanOrEqual(1);
    expect(await listarArtefactos(7, d.documentoId)).toEqual([]);                       // la transacción de guardado no dejó nada a medias (XML tampoco)
    expect(await certificadosSinXml(7)).toContain(d.documentoId);
    // el lote lo recupera consultando (el mock sí tiene artefactos válidos en la consulta) y deja el estado limpio para las demás pruebas
    const r = await servicio(mock).reconciliarPendientes(actor, { limite: 200 });
    expect(r.artefactosRecuperados).toBeGreaterThanOrEqual(1);
    expect(await certificadosSinXml(7)).not.toContain(d.documentoId);
  });

  it("FEL-3a: si el certificador no entrega los artefactos al certificar, se recuperan CONSULTANDO (sin reenviar)", async () => {
    const mock = mockCon({ conArtefactos: true, artefactosSoloEnConsulta: true });
    const d = await certificar(mock);
    expect(d.estado).toBe("CERTIFICADO");
    expect(await listarArtefactos(7, d.documentoId)).toEqual([]);
    expect(await certificadosSinXml(7)).toContain(d.documentoId);
    const r = doc(await servicio(mock).reconciliarDocumento(actor, d.documentoId));
    expect(r.estado).toBe("CERTIFICADO");
    expect((await listarArtefactos(7, d.documentoId)).map(a => a.tipo)).toEqual(["PDF", "XML"]);
    expect(await certificadosSinXml(7)).not.toContain(d.documentoId);
    expect(mock.llamadas.certificar).toBe(1); expect(mock.llamadas.consultar).toBe(1); expect(mock.certificacionesEfectivas).toBe(1);   // una sola certificación real
    // con el XML ya conservado, reconciliar es una lectura (no consulta de nuevo)
    await servicio(mock).reconciliarDocumento(actor, d.documentoId);
    expect(mock.llamadas.consultar).toBe(1);
  });

  it("FEL-3b: la reconciliación por lote consulta, nunca reenvía, resuelve lo que puede y aísla empresas", async () => {
    // estado limpio de candidatos: los documentos de pruebas anteriores que sigan PENDIENTE/INCIERTO/sin XML se reconcilian primero
    const mock = mockCon({ conArtefactos: true, certificar: "CERTIFICA" });
    const svc = servicio(mock);
    await svc.reconciliarPendientes(actor, { limite: 200 });
    const base = { enviadas: mock.llamadas.certificar, efectivas: mock.certificacionesEfectivas };

    const enviar = async (esc: "PROCESA_Y_PIERDE_RESPUESTA" | "TIMEOUT_ANTES_DE_PROCESAR" | "PENDIENTE", a: ActorFel = actor, entidad = 9) => {
      mock.programar({ certificar: esc });
      const f = await factura({ empresa: a.empresaId, entidad, cliente: a.empresaId === 8 ? 3 : 1 });
      return doc(await svc.solicitarCertificacion(a, { facturaId: f, claveSolicitud: clave() }));
    };
    const perdida = await enviar("PROCESA_Y_PIERDE_RESPUESTA");     // certificó pero perdí la respuesta → INCIERTO
    const timeout = await enviar("TIMEOUT_ANTES_DE_PROCESAR");      // nunca llegó → INCIERTO (el remoto no lo tiene)
    const enProceso = await enviar("PENDIENTE");                    // el certificador lo tiene en proceso
    const ajena = await enviar("PROCESA_Y_PIERDE_RESPUESTA", otroActor, 11);   // otra empresa
    expect([perdida.estado, timeout.estado, enProceso.estado, ajena.estado]).toEqual(["INCIERTO", "INCIERTO", "PENDIENTE", "INCIERTO"]);
    mock.programar({ certificar: "CERTIFICA" });
    const enviadas = mock.llamadas.certificar;

    const r1 = await svc.reconciliarPendientes(actor, { limite: 50 });
    expect(r1).toMatchObject({ revisados: 3, certificados: 1, noEncontrados: 1, siguenPendientes: 1, errores: 0 });
    expect(mock.llamadas.certificar).toBe(enviadas);                // NUNCA reenvía
    expect((await documentoRaw(perdida.documentoId)).estado).toBe("CERTIFICADO");
    expect((await documentoRaw(timeout.documentoId)).estado).toBe("NO_ENCONTRADO");
    expect((await documentoRaw(enProceso.documentoId)).estado).toBe("PENDIENTE");
    expect((await documentoRaw(ajena.documentoId)).estado).toBe("INCIERTO");  // otra empresa: intacta
    expect((await listarArtefactos(7, perdida.documentoId)).map(a => a.tipo)).toEqual(["PDF", "XML"]);   // el XML llegó al recuperar el documento certificado
    expect(mock.certificacionesEfectivas - base.efectivas).toBe(3);  // perdida, enProceso y ajena existen en el remoto; timeout jamás llegó

    mock.resolverPendientes();                                      // el certificador termina el documento en proceso
    const r2 = await svc.reconciliarPendientes(actor, { limite: 50 });
    expect(r2).toMatchObject({ certificados: 1, errores: 0 });
    expect((await documentoRaw(enProceso.documentoId)).estado).toBe("CERTIFICADO");
    const r3 = await svc.reconciliarPendientes(actor, { limite: 50 });   // idempotente: ya no hay nada que resolver
    expect(r3).toMatchObject({ revisados: 0, certificados: 0, noEncontrados: 0, errores: 0 });
    const rAjena = await servicio(mock).reconciliarPendientes(otroActor, { limite: 50 });
    expect(rAjena).toMatchObject({ revisados: 1, certificados: 1 });
    expect(mock.llamadas.certificar).toBe(enviadas);
  });

  it("FEL-3b: una consulta incierta o con excepción deja el documento incierto y no frena el lote", async () => {
    const mock = mockCon({ conArtefactos: true, certificar: "TIMEOUT_ANTES_DE_PROCESAR" });
    const svc = servicio(mock);
    await svc.reconciliarPendientes(actor, { limite: 200 });
    const a = await certificar(mock), b = await certificar(mock);
    expect([a.estado, b.estado]).toEqual(["INCIERTO", "INCIERTO"]);
    mock.programar({ consultar: (_ref, n) => (n % 2 ? "LANZA_EXCEPCION" : "INCIERTO") });
    const r = await svc.reconciliarPendientes(actor, { limite: 50 });
    expect(r).toMatchObject({ revisados: 2, siguenInciertos: 2, certificados: 0, noEncontrados: 0 });
    expect((await documentoRaw(a.documentoId)).estado).toBe("INCIERTO"); expect((await documentoRaw(b.documentoId)).estado).toBe("INCIERTO");
    expect(mock.llamadas.certificar).toBe(2);
  });

  it("D11 (MIL-CONSOL-11): ejecución controlada y periódica de la reconciliación: una activa por empresa, lote limitado, recuperación tras interrupción, historial, aislamiento y sin reenvíos", async () => {
    vi.stubEnv("FEL_ANULACION_SIMULADA", "LABORATORIO");
    try {
      const mock = mockCon({ conArtefactos: true, certificar: "CERTIFICA" }), svc = servicio(mock);
      await svc.reconciliarPendientes(actor, { limite: 200 }); await svc.reconciliarPendientes(otroActor, { limite: 200 });
      // fuera de laboratorio no existe
      vi.stubEnv("FEL_ANULACION_SIMULADA", "");
      await expect(ejecutarReconciliacionLab(svc, actor)).rejects.toMatchObject({ codigo: "NO_DISPONIBLE" });
      vi.stubEnv("FEL_ANULACION_SIMULADA", "LABORATORIO");
      const enviar = async (a: ActorFel, entidad: number) => { mock.programar({ certificar: "PROCESA_Y_PIERDE_RESPUESTA" }); return doc(await svc.solicitarCertificacion(a, { facturaId: await factura({ empresa: a.empresaId, entidad, cliente: a.empresaId === 8 ? 3 : 1 }), claveSolicitud: clave() })); };
      const d1 = await enviar(actor, 9), d2 = await enviar(actor, 9), ajeno = await enviar(otroActor, 11);
      mock.programar({ certificar: "CERTIFICA" });
      const enviadas = mock.llamadas.certificar, antes = await conteo("fel_documentos");
      // 1. el listado de inciertos es por empresa y entidad
      const q1 = await consultarInciertosLab(7, 9);
      expect(q1.inciertos.map(x => x.id).sort()).toEqual([d1.documentoId, d2.documentoId].sort());
      expect((await consultarInciertosLab(7, 10)).inciertos).toEqual([]);                      // otra entidad: vacío
      expect((await consultarInciertosLab(8)).inciertos.map(x => x.id)).toEqual([ajeno.documentoId]);
      // 2. lote limitado: solo 1 documento por ejecución
      const e1 = await ejecutarReconciliacionLab(svc, actor, { limite: 1, entidadId: 9 });
      expect(e1.estado).toBe("COMPLETADA"); expect(e1.resumen).toMatchObject({ revisados: 1, certificados: 1, errores: 0 });
      // 3. entidad ajena a la empresa → rechazo sin ejecución
      await expect(ejecutarReconciliacionLab(svc, actor, { entidadId: 11 })).rejects.toMatchObject({ codigo: "NO_ENCONTRADO" });
      await expect(ejecutarReconciliacionLab(svc, actor, { limite: 0 })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
      // 4. exclusión: dos ejecuciones concurrentes → una sola entra; la otra recibe EJECUCION_EN_CURSO
      const lenta = { reconciliarPendientes: async (a: ActorFel, o?: { limite?: number }) => { await new Promise(r => setTimeout(r, 400)); return svc.reconciliarPendientes(a, o); } };
      const [x, y] = await Promise.allSettled([ejecutarReconciliacionLab(lenta, actor, { limite: 10 }), ejecutarReconciliacionLab(lenta, actor, { limite: 10 })]);
      expect([x.status, y.status].sort()).toEqual(["fulfilled", "rejected"]);
      expect(((x.status === "rejected" ? x : y) as PromiseRejectedResult).reason).toBeInstanceOf(ErrorReconciliacion);
      expect(await conteo("fel_reconciliacion_ejecuciones_lab", "empresa_id=7 AND estado='EN_CURSO'")).toBe(0);
      // 5. la ejecución de otra empresa no se bloquea
      expect((await ejecutarReconciliacionLab(svc, otroActor, { limite: 10 })).resumen).toMatchObject({ certificados: 1 });
      // 6. interrupción: una ejecución EN_CURSO sin latido se marca INTERRUMPIDA y otra toma el relevo; con latido reciente bloquea
      await holder.pool!.execute("INSERT INTO fel_reconciliacion_ejecuciones_lab (empresa_id, modo, limite, iniciado_por) VALUES (7,'MANUAL',10,4)");
      await expect(ejecutarReconciliacionLab(svc, actor)).rejects.toMatchObject({ codigo: "EJECUCION_EN_CURSO" });
      await holder.pool!.execute("UPDATE fel_reconciliacion_ejecuciones_lab SET latido_en = DATE_SUB(NOW(3), INTERVAL ? SECOND) WHERE empresa_id=7 AND estado='EN_CURSO'", [ARRENDAMIENTO_SEGUNDOS + 5]);
      expect((await ejecutarReconciliacionLab(svc, actor)).estado).toBe("COMPLETADA");
      expect(await conteo("fel_reconciliacion_ejecuciones_lab", "empresa_id=7 AND estado='INTERRUMPIDA'")).toBe(1);
      // 7. una falla del proveedor marca la ejecución FALLIDA y libera el turno
      await expect(ejecutarReconciliacionLab({ reconciliarPendientes: async () => { throw Object.assign(new Error("x"), { codigo: "PROVEEDOR_CAIDO" }); } }, actor)).rejects.toBeTruthy();
      expect(await conteo("fel_reconciliacion_ejecuciones_lab", "empresa_id=7 AND estado='FALLIDA' AND error_codigo='PROVEEDOR_CAIDO'")).toBe(1);
      expect((await ejecutarReconciliacionLab(svc, actor)).estado).toBe("COMPLETADA");
      // 8. programa: no habilitado → no ejecuta; habilitado → ejecuta una vez por intervalo
      expect(await ejecutarSiCorrespondeLab(svc, actor)).toMatchObject({ ejecutada: false, motivo: "PROGRAMA_NO_HABILITADO" });
      await expect(guardarProgramaLab(actor, { intervaloMinutos: 1, habilitado: true })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
      await guardarProgramaLab(actor, { intervaloMinutos: 15, limite: 20, habilitado: true });
      expect(await ejecutarSiCorrespondeLab(svc, actor)).toMatchObject({ ejecutada: false, motivo: "NO_VENCIDO" });   // acaba de haber una ejecución
      await holder.pool!.execute("UPDATE fel_reconciliacion_ejecuciones_lab SET iniciado_en = DATE_SUB(NOW(3), INTERVAL 30 MINUTE) WHERE empresa_id=7");
      expect(await ejecutarSiCorrespondeLab(svc, actor)).toMatchObject({ ejecutada: true, estado: "COMPLETADA" });
      expect((await historialReconciliacionLab(7, { limite: 3 }))[0]).toMatchObject({ modo: "PROGRAMADA", estado: "COMPLETADA" });
      // 9. resultado final: ningún reenvío ni documento nuevo; todo certificado una sola vez; historial aislado por empresa
      expect(mock.llamadas.certificar).toBe(enviadas);
      expect(await conteo("fel_documentos")).toBe(antes);
      expect((await documentoRaw(d1.documentoId)).estado).toBe("CERTIFICADO"); expect((await documentoRaw(d2.documentoId)).estado).toBe("CERTIFICADO");
      expect((await historialReconciliacionLab(8)).every(h => h.iniciadoPor === 4)).toBe(true);
      expect(await conteo("fel_reconciliacion_ejecuciones_lab", "empresa_id=8")).toBeGreaterThan(0);
      await expect(holder.pool!.query("DELETE FROM fel_reconciliacion_ejecuciones_lab")).rejects.toThrow(/no se borra/);
    } finally { vi.unstubAllEnvs(); }
  });
});
