import { aplicarCompensacionCxcLab, autorizarCompensacionCxcLab, reversarCompensacionCxcLab } from './compensaciones-integradas-lab';
import { contabilizarFacturaTx } from '@/lib/facturacion/contabilizacion';
import { contabilizarTx } from '@/lib/contabilidad/motor';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {SignJWT} from 'jose';
import ExcelJS from 'exceljs';
import {estadoCuentaAExcel} from '@/lib/contabilidad/cxc/estado-cuenta-excel';
import {aplicarAnticipoAbiertoLab,reversarAnticipoAbiertoLab} from '@/lib/contabilidad/cxc/anticipos-abiertos-lab';
import {cobrarAbiertoLab,reversarCobroAbiertoLab} from '@/lib/contabilidad/cxc/cobros-abiertos-lab';
import {anularDevolucionLab,autorizarDevolucionLab,emitirDevolucionLab,sincronizarDevolucionLab} from '@/lib/contabilidad/cxc/devolucion-integrada-lab';
import {ORIGENES_DESEMBOLSO} from '@/lib/tesoreria/desembolsos-origenes';
import {TIPO_LIQUIDADO,REGLAS_TES_SINTETICAS} from '@/lib/tesoreria/contabilizacion';
import {conciliarAutomatico,deshacerConciliacion} from '@/lib/tesoreria/conciliacion';
import { estadoCuentaLab } from '@/lib/contabilidad/cxc/estado-cuenta-lab';
import { readFileSync } from 'node:fs';
import mysql, { type Connection, type RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPool } from '@/lib/db';
import { anularCobro, registrarCobro, facturasPendientesCliente, crearPlanCuotasLab } from '@/lib/facturacion/cobros';
import { emitirFactura } from '@/lib/facturacion/facturas';
import { listarAntiguedadCxc, listarAntiguedadParaExportar } from '@/lib/facturacion/antiguedad-cxc';
import { listarCuentasPorCobrar, listarParaExportar } from '@/lib/facturacion/cuentas-por-cobrar';
import { cuentasPorCobrarAExcel } from '@/lib/facturacion/cuentas-por-cobrar-excel';
import { importarExtracto } from '@/lib/tesoreria/conciliacion';
import { conciliarIngresosAutomatico, deshacerConciliacionIngreso, historialConciliacionesIngreso } from '@/lib/tesoreria/conciliacion-ingresos';
import { definirReglaTx } from '@/lib/contabilidad/motor';
import { ORIGENES_INGRESO } from '@/lib/tesoreria/ingresos-origenes';
import { listarAnticiposLab, registrarAnticipoLab, reversarAnticipoIntegradoLab } from '@/lib/facturacion/anticipos-lab';
import { aplicarAnticipoLab, reversarAplicacionAnticipoLab } from '@/lib/facturacion/aplicaciones-anticipo-lab';
import { reservarDevolucionLab } from '@/lib/contabilidad/cxc/devolucion-reserva-lab';
import { aplicarEfectoNotaLab } from '@/lib/contabilidad/cxc/efectos-notas-lab';
import {crearPoliticaCreditoLab,transicionarPoliticaCreditoLab,listarPoliticasCreditoLab,consultarExposicionCreditoLab} from '@/lib/contabilidad/cxc/limite-credito-lab';
import {controlarEmisionCreditoLabTx} from '@/lib/contabilidad/cxc/credito-emision-lab';
import { promoverCxcAbiertoTx, reversarCxcAbiertoTx, consultarCxcAbiertosTx } from '@/lib/contabilidad/cxc/abiertos-neutros-lab';
import { migrarCuotasCi } from '@/lib/contabilidad/cxc/migrar-cuotas-ci';

const enabled = process.env.CXC_FINANCIERO_CI === 'si';
const db = 'mil06_ci_desechable';
let admin: Connection;
const actor = { empresaId: 1, usuarioId: 91, usuario: 'u91' };
const sql = (file: string) => readFileSync(file, 'utf8');
const rows = async (query: string, params: unknown[] = []) => (await admin.query<RowDataPacket[]>(query, params))[0];

describe.skipIf(!enabled)('cobro integrado con Tesorería en MariaDB real', () => {
  beforeAll(async () => {
    if (process.platform !== 'linux' || process.env.GITHUB_ACTIONS !== 'true') throw Error('Se requiere CI Linux desechable');
    admin = await mysql.createConnection({ host:'127.0.0.1', port:3407, user:'root', multipleStatements:true });
    const [identity] = await admin.query<RowDataPacket[]>('SELECT @@datadir d, @@port p, VERSION() v');
    if (identity[0].d !== '/var/lib/mysql/' || Number(identity[0].p) !== 3306 || !String(identity[0].v).startsWith('11.8.9-MariaDB')) throw Error('Servidor inesperado');
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`);
    await admin.query(`USE ${db}`);
    const schema = sql('sql/schema.sql');
    const table = (name: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${name} (`); if (i < 0) throw Error(name); return schema.slice(i, schema.indexOf(';', i) + 1); };
    await admin.query(`CREATE TABLE empresas(id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES(1);
      CREATE TABLE usuarios(id INT PRIMARY KEY,username VARCHAR(50),activo TINYINT NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO usuarios VALUES(91,'u91',1);
      CREATE TABLE usuario_empresa(empresa_id INT NOT NULL,usuario_id INT NOT NULL,PRIMARY KEY(empresa_id,usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES(1,91);
      CREATE TABLE clientes(id INT PRIMARY KEY,empresa_id INT NOT NULL,nombre VARCHAR(100)) ENGINE=InnoDB; INSERT INTO clientes VALUES(20,1,'Cliente sintético');
      CREATE TABLE fact_facturas(id INT PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT NOT NULL,cliente_id INT NOT NULL,estado_admin VARCHAR(20),monto_total DECIMAL(14,2),moneda CHAR(3),numero_factura VARCHAR(40)) ENGINE=InnoDB;
      INSERT INTO fact_facturas VALUES(101,1,10,20,'Emitida',1000.00,'GTQ','F-101');
      CREATE TABLE fact_pagos(id INT PRIMARY KEY,factura_id INT,monto DECIMAL(14,2),empresa_id INT,fecha_pago DATE) ENGINE=InnoDB;
      CREATE TABLE fact_anticipo_aplicacion_lab(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,factura_id INT,monto DECIMAL(14,2),moneda CHAR(3),reversado_en DATETIME) ENGINE=InnoDB;
      CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT,creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ['cont_entidades','cont_cuentas','cont_asientos','cont_asiento_detalle','cont_cxc','cont_cxp','cont_cuentas_rol','cont_eventos']) await admin.query(table(t));
    await admin.query(`INSERT INTO cont_entidades(id,empresa_id,codigo,nombre,activa) VALUES(10,1,'A','Entidad sintética',1);
      INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES(1,10,'1101','Bancos sintético','Activo'),(1,10,'1103','Clientes sintético','Activo');
      CREATE TABLE cont_control_libro(empresa_id INT,entidad_id INT,estado VARCHAR(20) DEFAULT 'NO_ACTIVADO',version INT DEFAULT 0,cambios BIGINT DEFAULT 0,operadores_version INT DEFAULT 0,activado_en DATETIME,PRIMARY KEY(empresa_id,entidad_id)) ENGINE=InnoDB;
      INSERT INTO cont_control_libro VALUES(1,10,'ACTIVO',0,0,0,NOW());
      CREATE TABLE cont_periodos(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,entidad_id INT,fecha_inicio DATE,fecha_fin DATE,estado VARCHAR(10),version INT DEFAULT 0,revision_cierre INT DEFAULT 0) ENGINE=InnoDB;
      INSERT INTO cont_periodos(empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES(1,10,'2026-12-01','2026-12-31','ABIERTO');
      CREATE TABLE cont_cuentas_bancarias(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT NOT NULL,cuenta_id INT NOT NULL,banco VARCHAR(120) NOT NULL,alias VARCHAR(120) NOT NULL,referencia VARCHAR(60),moneda CHAR(3) NOT NULL DEFAULT 'GTQ',activa TINYINT NOT NULL DEFAULT 1,creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,UNIQUE KEY uq_cont_cb_ambito(empresa_id,entidad_id,id),UNIQUE KEY uq_cb_cuenta(empresa_id,entidad_id,cuenta_id)) ENGINE=InnoDB;
      INSERT INTO cont_cuentas_bancarias(empresa_id,entidad_id,cuenta_id,banco,alias,moneda) SELECT 1,10,id,'Banco QA','QA','GTQ' FROM cont_cuentas WHERE codigo='1101';`);
    for (const f of ['tes-t1-laboratorio.sql','tes-t2t3-laboratorio.sql','tes-t4-laboratorio.sql','tes-t5-ingresos-laboratorio.sql','tes-t6-conciliacion-ingresos-laboratorio.sql','tes-t7-ingresos-clientes-laboratorio.sql']) await admin.query(sql(`src/lib/tesoreria/sql/${f}`));
    for (const f of ['lab-2026-12-motor-contable-migrate.sql','lab-2026-12-roles-unificados-migrate.sql','lab-2026-12-motor-marca-laboratorio.sql','migrate-2026-12-fiscal-fuente-preparada.sql','migrate-2026-12-fiscal-version-asignacion.sql','migrate-2026-12-fiscal-permisos-b1.sql']) await admin.query(sql(`sql/${f}`));
    await admin.query(`INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES(1,10,91,1,91,1,1,1);
      INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,cuenta_id,rol) SELECT 1,10,id,IF(codigo='1101','BANCOS','CLIENTES') FROM cont_cuentas WHERE codigo IN ('1101','1103');
      INSERT INTO tes_politica_entidad(empresa_id,entidad_id,contabilizacion,actualizado_por) VALUES(1,10,'LABORATORIO',91);`);
    for(const t of ['fact_cobros','fact_cobro_aplicaciones'])await admin.query(table(t));
    await admin.query(sql('src/lib/tesoreria/sql/tes-e11-cheques-recibidos-laboratorio.sql').replace(/^\uFEFF/,''));
    await admin.query(sql('sql/mil-cxc-cheque-cobro-lab.sql'));
    await admin.query('CREATE TABLE fact_pago_confirmaciones(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,cobro_id INT,estado VARCHAR(20)) ENGINE=InnoDB');
    await admin.query(`ALTER TABLE fact_facturas ADD COLUMN fecha_emision DATE NOT NULL DEFAULT '2026-12-01', ADD COLUMN cliente_nombre_snapshot VARCHAR(100) NULL, ADD COLUMN condicion_pago VARCHAR(20) NULL, ADD COLUMN retencion_iva_pct DECIMAL(8,2) NULL, ADD COLUMN retencion_iva_monto DECIMAL(14,2) NULL;
      ALTER TABLE fact_pagos ADD COLUMN referencia VARCHAR(120) NULL, ADD COLUMN medio_pago VARCHAR(40) NULL;
      ALTER TABLE usuarios ADD COLUMN nombre VARCHAR(100) NULL;
      CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(80),puede_ver INT,puede_editar INT); INSERT INTO usuario_modulo VALUES(91,NULL,'cxc_cobros',1,1),(91,NULL,'cxc_anular_cobro',1,1);
      DROP TABLE fact_anticipo_aplicacion_lab;
      INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES(1,10,'2201','Anticipos sintético','Pasivo');
      INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,cuenta_id,rol) SELECT 1,10,id,'ANTICIPOS' FROM cont_cuentas WHERE codigo='2201';`);
    const anticipoDdl=sql('scripts/ci/mil-cont06/migrar-anticipos-cxc-lab.mjs');
    const ddlAnticipo=(nombre:string)=>{const m=new RegExp('CREATE TABLE IF NOT EXISTS '+nombre+' \\([\\s\\S]*?\\) ENGINE=InnoDB').exec(anticipoDdl);if(!m)throw Error(`DDL ausente: ${nombre}`);return m[0];};
    await admin.query('ALTER TABLE clientes ADD UNIQUE KEY uq_cliente_empresa_lab (empresa_id,id)');
    await admin.query(ddlAnticipo('fact_anticipo_lab'));
    await admin.query('ALTER TABLE fact_anticipo_lab ADD COLUMN moneda CHAR(3) NULL, ADD CONSTRAINT fk_anticipo_cliente_lab FOREIGN KEY (empresa_id,cliente_id) REFERENCES clientes(empresa_id,id), ADD UNIQUE KEY uq_anticipo_referencia(empresa_id,entidad_id,cliente_id,referencia), ADD UNIQUE KEY uq_anticipo_ambito_lab(empresa_id,entidad_id,id,cliente_id)');
    await admin.query('ALTER TABLE fact_facturas ADD UNIQUE KEY uq_factura_ambito_anticipo_lab(empresa_id,entidad_id,id,cliente_id)');
    await admin.query(ddlAnticipo('fact_anticipo_aplicacion_lab'));
    await admin.query('ALTER TABLE fact_facturas ADD UNIQUE KEY uq_factura_notas (empresa_id,entidad_id,id)');
    await admin.query(sql('sql/lab-2026-12-notas-fiscales-migrate.sql'));
    await admin.query(sql('sql/mil-cxc-efectos-notas-lab.sql'));
    await admin.query(sql('sql/mil-cxc-condiciones-lab.sql'));
    await admin.query(sql('sql/mil-cxc-limite-credito-lab.sql'));
    await admin.query(sql('sql/mil-cxc-cuotas-lab.sql'));
    await admin.query(sql('sql/mil-cxc-cuotas-lab.sql'));
    await admin.query(sql('sql/mil-cxc-decision-credito-lab.sql'));
    await admin.query(sql('sql/mil-cxc-abiertos-neutros-lab.sql'));
    await admin.query(sql('sql/mil-cxc-abierto-cobro-lab.sql'));
    await admin.query(sql('sql/mil-cxc-abierto-anticipo-lab.sql'));
    await admin.query("ALTER TABLE clientes ADD COLUMN codigo VARCHAR(40), ADD COLUMN estado VARCHAR(20) NOT NULL DEFAULT 'Activo'; UPDATE clientes SET codigo='C001' WHERE id=20; CREATE TABLE cont_mig_preparados_lab(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT NOT NULL,clase VARCHAR(40) NOT NULL,clave VARCHAR(100) NOT NULL,promovido TINYINT NOT NULL DEFAULT 0); INSERT INTO cont_mig_preparados_lab(empresa_id,entidad_id,clase,clave,promovido) VALUES(1,10,'CLIENTE','C001',1)");
    await admin.query(`ALTER TABLE clientes ADD COLUMN tms_cliente_id INT NULL;
      ALTER TABLE fact_facturas ADD COLUMN actualizado_por INT NULL, ADD COLUMN actualizado_en DATETIME NULL;
      CREATE TABLE tms_planes_viaje(id INT PRIMARY KEY,empresa_id INT,cliente_id INT,entidad_fiscal_id INT,codigo VARCHAR(50),estado VARCHAR(20)) ENGINE=InnoDB;
      CREATE TABLE tms_cliente_entidad_fiscal(empresa_id INT,cliente_id INT,entidad_id INT,vigente INT) ENGINE=InnoDB;
      CREATE TABLE fact_factura_viajes(factura_id INT,plan_id INT) ENGINE=InnoDB;
      CREATE TABLE fact_factura_lineas(factura_id INT,orden INT,clasificacion VARCHAR(20),base_monto DECIMAL(14,2),iva_monto DECIMAL(14,2),total_linea DECIMAL(14,2)) ENGINE=InnoDB;
      CREATE TABLE rep_reportes(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,cliente_tms_id INT) ENGINE=InnoDB;
      CREATE TABLE rep_reporte_lineas(id INT PRIMARY KEY,empresa_id INT,plan_id INT,reporte_id INT,vigente INT) ENGINE=InnoDB;
      CREATE TABLE rep_linea_facturas(id INT PRIMARY KEY,empresa_id INT,linea_id INT) ENGINE=InnoDB;
      CREATE TABLE cont_fiscal_estado_reportes(empresa_id INT PRIMARY KEY,estado VARCHAR(20),version INT) ENGINE=InnoDB;
      INSERT INTO cont_fiscal_estado_reportes VALUES(1,'HABILITADO',1);
      CREATE TABLE fel_documentos(id INT PRIMARY KEY,empresa_id INT,factura_id INT,tipo_documento VARCHAR(30),estado VARCHAR(30),ambiente VARCHAR(10),autorizacion VARCHAR(100),fecha_certificacion DATETIME) ENGINE=InnoDB;`);
    await admin.query(sql('sql/mil-cxc-devolucion-reserva-lab.sql'));
    await admin.beginTransaction();
    const rule = ORIGENES_INGRESO.CXC_COBRO;
    await definirReglaTx(admin as never, 1, { entidadId:10,usuarioId:91,admin:false }, { tipo:rule.tipoEvento,moneda:'GTQ',estado:'SINTETICA',lineas:rule.regla });
    const ant=ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE;
    await definirReglaTx(admin as never,1,{entidadId:10,usuarioId:91,admin:false},{tipo:ant.tipoEvento,moneda:'GTQ',estado:'SINTETICA',lineas:ant.regla});
    await definirReglaTx(admin as never,1,{entidadId:10,usuarioId:91,admin:false},{tipo:'CXC_APLICACION_ANTICIPO',moneda:'GTQ',estado:'SINTETICA',lineas:[{rol:'ANTICIPOS',lado:'DEBE',concepto:'MONTO'},{rol:'CLIENTES',lado:'HABER',concepto:'MONTO'}]});
    await admin.commit();
    await admin.query("CREATE USER 'mil06_ci'@'%' IDENTIFIED BY 'ci-local-desechable'");
    await admin.query(`GRANT SELECT ON ${db}.* TO 'mil06_ci'@'%'`);
    for (const t of ['fact_facturas','cxc_credito_decision_lab','cxc_limite_politica_lab','cxc_limite_historial_lab','fact_cobros','fact_cobro_aplicaciones','fact_anticipo_lab','fact_anticipo_aplicacion_lab','fact_anticipo_devolucion_lab','fact_anticipo_devolucion_historial_lab','fact_notas_efectos_lab','fact_notas_historial_lab','cxc_efectos_nota_lab','cxc_abiertos_neutros_lab','cxc_abierto_cobro_lab','cxc_abierto_anticipo_lab','auditoria','tes_ingresos_lab','tes_eventos','cont_asientos','cont_asiento_detalle','cont_eventos','cont_control_libro','tes_extractos','tes_extracto_lineas','tes_conciliaciones_ingreso_lab']) await admin.query(`GRANT INSERT,UPDATE ON ${db}.${t} TO 'mil06_ci'@'%'`);
    for (const t of ['cxc_plan_cuotas_lab','cxc_cuota_lab','cxc_cuota_aplicacion_lab','cxc_cuota_historial_lab']) await admin.query(`GRANT INSERT,UPDATE ON ${db}.${t} TO 'mil06_ci'@'%'`);
    for (const t of ['tes_cheques_recibidos_lab','tes_cheques_recibidos_eventos_lab','cxc_cheque_cobro_lab']) await admin.query(`GRANT INSERT,UPDATE ON ${db}.${t} TO 'mil06_ci'@'%'`);
  }, 120000);
  afterAll(async () => { await getPool().end(); await admin?.end(); });
  it('actualiza claves de cuotas antiguas de forma repetible y rechaza huérfanos',async()=>{
    await admin.query('ALTER TABLE cxc_plan_cuotas_lab DROP FOREIGN KEY fk_plan_factura_lab');
    await admin.query('ALTER TABLE cxc_cuota_aplicacion_lab DROP FOREIGN KEY fk_cuota_cobro_lab');
    await admin.query("INSERT INTO cxc_plan_cuotas_lab(id,empresa_id,entidad_id,factura_id,politica,total,clave,huella,creado_por) VALUES(777,1,10,999999,'VENCIMIENTO',1,'plan-huerfano-ci',REPEAT('a',64),91)");
    await expect(migrarCuotasCi(admin)).rejects.toThrow('referencias de cuotas incompatibles');
    await admin.query('DELETE FROM cxc_plan_cuotas_lab WHERE id=777');
    await migrarCuotasCi(admin);await migrarCuotasCi(admin);
    const fks=await rows("SELECT CONSTRAINT_NAME nombre FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME IN ('fk_plan_factura_lab','fk_cuota_cobro_lab')");
    expect(fks.map(f=>f.nombre).sort()).toEqual(['fk_cuota_cobro_lab','fk_plan_factura_lab']);
  });
  it('evalúa y registra decisiones de crédito con exposición persistente',async()=>{
    await admin.query("INSERT INTO clientes(id,empresa_id,nombre,codigo,estado) VALUES(230,1,'Cliente crédito QA','C230','Activo')");
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(230,1,10,230,'Emitida',750,'GTQ','F230')");
    await admin.query("INSERT INTO cxc_limite_politica_lab(empresa_id,entidad_id,cliente_id,moneda,version,limite,accion,estado,creado_por) VALUES(1,10,230,'GTQ',1,1000,'BLOQUEAR','APROBADA',91)");
    const c=await getPool().getConnection();
    try{
      await c.beginTransaction();await c.query('SELECT id FROM empresas WHERE id=1 FOR UPDATE');await c.query('SELECT id FROM cont_entidades WHERE empresa_id=1 AND id=10 FOR UPDATE');
      const d={empresaId:1,entidadId:10,clienteId:230,facturaId:239,usuarioId:91,moneda:'GTQ',importe:'250.00'};
      expect(await controlarEmisionCreditoLabTx(c,d)).toBe('PERMITIR');
      expect(await controlarEmisionCreditoLabTx(c,{...d,importe:'250.01'})).toBe('BLOQUEAR');
      await c.commit();
      const decisiones=await rows('SELECT decision,exposicion,incremento,proyectado,politica_version FROM cxc_credito_decision_lab WHERE cliente_id=230 ORDER BY id');
      expect(decisiones.map(x=>[x.decision,String(x.exposicion),String(x.incremento),String(x.proyectado),Number(x.politica_version)])).toEqual([['PERMITIR','750.00','250.00','1000.00',1],['BLOQUEAR','750.00','250.01','1000.01',1]]);
    }finally{c.release();}
  });
  it('emite al límite y rechaza Q0.01 adicionales con el escritor real',async()=>{
    await admin.query(`UPDATE clientes SET tms_cliente_id=230 WHERE id=230;
      INSERT INTO tms_cliente_entidad_fiscal VALUES(1,230,10,1);
      INSERT INTO tms_planes_viaje VALUES(231,1,230,10,'V231','Cerrado'),(232,1,230,10,'V232','Cerrado');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura,condicion_pago) VALUES(231,1,10,230,'Borrador',250,'GTQ','F231','CREDITO'),(232,1,10,230,'Borrador',0.01,'GTQ','F232','CREDITO');
      INSERT INTO fact_factura_viajes VALUES(231,231),(232,232);
      INSERT INTO fact_factura_lineas VALUES(231,1,'SERVICIO',223.21,26.79,250.00),(232,1,'SERVICIO',0.01,0,0.01)`);
    const antes=async()=>({facturas:await rows("SELECT id,estado_admin,monto_total FROM fact_facturas WHERE id IN (230,231,232) ORDER BY id"),eventos:await rows('SELECT COUNT(*) n FROM cont_eventos'),asientos:await rows('SELECT COUNT(*) n FROM cont_asientos'),fel:await rows('SELECT COUNT(*) n FROM fel_documentos'),pagos:await rows('SELECT COUNT(*) n FROM fact_pagos')});
    const tablasProtegidas = ['fact_facturas','fact_factura_lineas','fact_factura_viajes','fact_pagos','fact_cobros','fact_cobro_aplicaciones','fact_anticipo_lab','fact_anticipo_aplicacion_lab','cxc_abiertos_neutros_lab','cxc_abierto_cobro_lab','cxc_abierto_anticipo_lab','cxc_efectos_nota_lab','cont_eventos','cont_asientos','cont_asiento_detalle','cont_control_libro','fel_documentos','auditoria'];
    const fotografia = async () => Promise.all(tablasProtegidas.map(async tabla => ({tabla, filas:(await rows(`SELECT * FROM ${tabla}`)).map(fila => JSON.stringify(fila)).sort()})));
    process.env.MIL_CXC_CONTROL_CREDITO_LAB='si';
    try{
      expect(await emitirFactura(actor,231)).toMatchObject({ok:true});
      const previo=await antes();
      const protegidoPrevio=await fotografia();
      const decisionesPrevias=await rows('SELECT * FROM cxc_credito_decision_lab ORDER BY id');
      expect(await emitirFactura(actor,232)).toMatchObject({ok:false,status:409,error:'La emisión excede el límite de crédito.'});
      expect(await antes()).toEqual(previo);
      expect(await fotografia()).toEqual(protegidoPrevio);
      const decisionesPosteriores=await rows('SELECT * FROM cxc_credito_decision_lab ORDER BY id');
      expect(decisionesPosteriores.slice(0,-1)).toEqual(decisionesPrevias);
      expect(decisionesPosteriores.at(-1)).toMatchObject({factura_id:232,decision:'BLOQUEAR'});
      expect((await rows('SELECT decision,exposicion,incremento,proyectado FROM cxc_credito_decision_lab WHERE factura_id IN (231,232) ORDER BY id')).map(x=>[x.decision,String(x.exposicion),String(x.incremento),String(x.proyectado)])).toEqual([['PERMITIR','750.00','250.00','1000.00'],['BLOQUEAR','1000.00','0.01','1000.01']]);
    }finally{delete process.env.MIL_CXC_CONTROL_CREDITO_LAB;}
  });
  it('serializa emisiones concurrentes que juntas exceden el límite',async()=>{
    await admin.query(`INSERT INTO clientes(id,empresa_id,nombre,codigo,estado,tms_cliente_id) VALUES(240,1,'Cliente carrera crédito','C240','Activo',240);
      INSERT INTO tms_cliente_entidad_fiscal VALUES(1,240,10,1);
      INSERT INTO tms_planes_viaje VALUES(241,1,240,10,'V241','Cerrado'),(242,1,240,10,'V242','Cerrado');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura,condicion_pago) VALUES(240,1,10,240,'Emitida',600,'GTQ','F240','CREDITO'),(241,1,10,240,'Borrador',250,'GTQ','F241','CREDITO'),(242,1,10,240,'Borrador',250,'GTQ','F242','CREDITO');
      INSERT INTO fact_factura_viajes VALUES(241,241),(242,242);
      INSERT INTO fact_factura_lineas VALUES(241,1,'SERVICIO',223.21,26.79,250),(242,1,'SERVICIO',223.21,26.79,250);
      INSERT INTO cxc_limite_politica_lab(empresa_id,entidad_id,cliente_id,moneda,version,limite,accion,estado,creado_por) VALUES(1,10,240,'GTQ',1,1000,'BLOQUEAR','APROBADA',91)`);
    process.env.MIL_CXC_CONTROL_CREDITO_LAB='si';
    try{
      const r=await Promise.all([emitirFactura(actor,241),emitirFactura(actor,242)]);
      expect(r.filter(x=>x.ok)).toHaveLength(1);
      expect(r.filter(x=>!x.ok)).toMatchObject([{ok:false,status:409,error:'La emisión excede el límite de crédito.'}]);
      const facturas=await rows('SELECT id,estado_admin FROM fact_facturas WHERE id IN (241,242) ORDER BY id');
      expect(facturas.map(x=>x.estado_admin).sort()).toEqual(['Borrador','Emitida']);
      const emitida=Number(facturas.find(x=>x.estado_admin==='Emitida')!.id);
      const decisiones=await rows('SELECT decision,exposicion,proyectado FROM cxc_credito_decision_lab WHERE cliente_id=240 ORDER BY id');
      expect(decisiones.map(x=>[x.decision,String(x.exposicion),String(x.proyectado)])).toEqual([['PERMITIR','600.00','850.00'],['BLOQUEAR','850.00','1100.00']]);
      expect(await emitirFactura(actor,emitida)).toMatchObject({ok:false,status:409});
      expect(await rows('SELECT decision,exposicion,proyectado FROM cxc_credito_decision_lab WHERE cliente_id=240 ORDER BY id')).toEqual(decisiones);
    }finally{delete process.env.MIL_CXC_CONTROL_CREDITO_LAB;}
  });
  it('revocar y emitir se serializan por la política vigente',async()=>{
    await admin.query(`INSERT INTO clientes(id,empresa_id,nombre,codigo,estado,tms_cliente_id) VALUES(250,1,'Cliente revocación','C250','Activo',250);
      INSERT INTO tms_cliente_entidad_fiscal VALUES(1,250,10,1);
      INSERT INTO tms_planes_viaje VALUES(251,1,250,10,'V251','Cerrado');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura,condicion_pago) VALUES(251,1,10,250,'Borrador',100,'GTQ','F251','CREDITO');
      INSERT INTO fact_factura_viajes VALUES(251,251);
      INSERT INTO fact_factura_lineas VALUES(251,1,'SERVICIO',89.29,10.71,100);
      INSERT INTO cxc_limite_politica_lab(empresa_id,entidad_id,cliente_id,moneda,version,limite,accion,estado,creado_por) VALUES(1,10,250,'GTQ',1,1000,'BLOQUEAR','APROBADA',91)`);
    const politica=Number((await rows('SELECT id FROM cxc_limite_politica_lab WHERE cliente_id=250'))[0].id);
    process.env.MIL_CXC_CONTROL_CREDITO_LAB='si';
    try{
      const [emision,revocacion]=await Promise.all([emitirFactura(actor,251),transicionarPoliticaCreditoLab(1,{entidadId:10,usuarioId:91,admin:false},politica,'revocar')]);
      expect(revocacion.estado).toBe('REVOCADA');
      const decision=(await rows('SELECT decision FROM cxc_credito_decision_lab WHERE factura_id=251'))[0];
      expect(decision.decision).toBe(emision.ok?'PERMITIR':'SIN_POLITICA');
      expect((await rows('SELECT estado_admin FROM fact_facturas WHERE id=251'))[0].estado_admin).toBe(emision.ok?'Emitida':'Borrador');
    }finally{delete process.env.MIL_CXC_CONTROL_CREDITO_LAB;}
  });
  it('revierte la decisión permitida si falla la escritura posterior',async()=>{
    await admin.query(`INSERT INTO clientes(id,empresa_id,nombre,codigo,estado,tms_cliente_id) VALUES(260,1,'Cliente rollback crédito','C260','Activo',260);
      INSERT INTO tms_cliente_entidad_fiscal VALUES(1,260,10,1);
      INSERT INTO tms_planes_viaje VALUES(261,1,260,10,'V261','Cerrado');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura,condicion_pago) VALUES(261,1,10,260,'Borrador',100,'GTQ','F261','CREDITO');
      INSERT INTO fact_factura_viajes VALUES(261,261);
      INSERT INTO fact_factura_lineas VALUES(261,1,'SERVICIO',89.29,10.71,100);
      INSERT INTO cxc_limite_politica_lab(empresa_id,entidad_id,cliente_id,moneda,version,limite,accion,estado,creado_por) VALUES(1,10,260,'GTQ',1,1000,'BLOQUEAR','APROBADA',91);
      CREATE TRIGGER cxc_credito_auditoria_falla BEFORE INSERT ON auditoria FOR EACH ROW BEGIN IF NEW.accion='emitir_factura' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fallo de auditoría de prueba'; END IF; END`);
    process.env.MIL_CXC_CONTROL_CREDITO_LAB='si';
    try{await expect(emitirFactura(actor,261)).rejects.toThrow();}
    finally{delete process.env.MIL_CXC_CONTROL_CREDITO_LAB;await admin.query('DROP TRIGGER cxc_credito_auditoria_falla');}
    expect((await rows('SELECT estado_admin FROM fact_facturas WHERE id=261'))[0].estado_admin).toBe('Borrador');
    expect(await rows('SELECT id FROM cxc_credito_decision_lab WHERE factura_id=261')).toHaveLength(0);
    expect(await rows('SELECT id FROM cont_eventos WHERE factura_id=261')).toHaveLength(0);
    expect(await rows('SELECT id FROM fel_documentos WHERE factura_id=261')).toHaveLength(0);
  });
  it('instala las claves y restricciones oficiales de cobros y aplicaciones',async()=>{
    const fks=await rows("SELECT CONSTRAINT_NAME nombre FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME IN ('fact_cobros','fact_cobro_aplicaciones')");
    expect(fks.map(f=>f.nombre)).toEqual(expect.arrayContaining(['fk_fcobro_entidad','fk_fcobro_cliente','fk_fcobro_actor','fk_fcobro_anulador','fk_fcapl_cobro','fk_fcapl_factura']));
    await expect(admin.query("INSERT INTO fact_cobro_aplicaciones(empresa_id,entidad_id,cobro_id,factura_id,monto) VALUES(1,10,999999,101,1.00)")).rejects.toMatchObject({code:'ER_NO_REFERENCED_ROW_2'});
  });
  it('Q250 deja saldo Q750 y un ingreso con un asiento Bancos/Clientes', async () => {
    const result = await registrarCobro(actor,10,{clienteId:20,fechaCobro:'2026-12-10',referencia:'DEP-101',claveIdempotencia:'cobro-integrado-0001',cuentaBancariaId:1,aplicaciones:[{facturaId:101,monto:'250.00'}]});
    expect(result.cobro.montoTotal).toBe('250.00');
    const [saldo] = await rows('SELECT f.monto_total-COALESCE(SUM(a.monto),0) saldo FROM fact_facturas f LEFT JOIN fact_cobro_aplicaciones a ON a.factura_id=f.id WHERE f.id=101 GROUP BY f.id');
    expect(String(saldo.saldo)).toBe('750.00');
    const [persistencia] = await rows("SELECT (SELECT COUNT(*) FROM fact_cobros) cobros,(SELECT COUNT(*) FROM fact_cobro_aplicaciones) aplicaciones,(SELECT COUNT(*) FROM tes_ingresos_lab) ingresos,(SELECT COUNT(*) FROM cont_eventos) eventos,(SELECT COUNT(*) FROM cont_asientos) asientos,(SELECT COUNT(*) FROM auditoria WHERE accion='cxc_registrar_cobro') auditorias");
    expect(Object.values(persistencia).map(Number)).toEqual([1,1,1,1,1,1]);
    const mayor = await rows("SELECT c.codigo,SUM(d.debe-d.haber) saldo FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id GROUP BY c.codigo ORDER BY c.codigo");
    expect(mayor.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','250.00'],['1103','-250.00']]);
  });
  it('una falla del motor revierte cobro, aplicación, ingreso, asiento y auditoría', async () => {
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(102,1,10,20,'Emitida',1000.00,'GTQ','F-102')");
    const estado = async () => (await rows("SELECT (SELECT COUNT(*) FROM fact_cobros) cobros,(SELECT COUNT(*) FROM fact_cobro_aplicaciones) aplicaciones,(SELECT COUNT(*) FROM tes_ingresos_lab) ingresos,(SELECT COUNT(*) FROM cont_eventos) eventos,(SELECT COUNT(*) FROM cont_asientos) asientos,(SELECT COUNT(*) FROM auditoria) auditorias"))[0];
    const antes = await estado();
    await admin.query("UPDATE cont_reglas SET estado='RETIRADA' WHERE tipo_evento='TES_INGRESO_COBRO_CXC'");
    await expect(registrarCobro(actor,10,{clienteId:20,fechaCobro:'2026-12-10',referencia:'DEP-102',claveIdempotencia:'cobro-integrado-0002',cuentaBancariaId:1,aplicaciones:[{facturaId:102,monto:'250.00'}]})).rejects.toMatchObject({codigo:'CONTAB_REGLA_INEXISTENTE'});
    expect(await estado()).toEqual(antes);
  });
  it('reintentos concurrentes reutilizan el cobro y rechazan una referencia distinta', async () => {
    const entrada = {clienteId:20,fechaCobro:'2026-12-10',referencia:'DEP-101',claveIdempotencia:'cobro-integrado-0001',cuentaBancariaId:1,aplicaciones:[{facturaId:101,monto:'250.00'}]};
    const resultados = await Promise.all(Array.from({length:4},()=>registrarCobro(actor,10,entrada)));
    expect(resultados.every(r=>r.repetido && r.cobro.id===resultados[0].cobro.id)).toBe(true);
    await expect(registrarCobro(actor,10,{...entrada,referencia:'OTRA'})).rejects.toMatchObject({codigo:'CLAVE_REUTILIZADA'});
    const [r] = await rows('SELECT (SELECT COUNT(*) FROM tes_ingresos_lab) ingresos,(SELECT COUNT(*) FROM cont_eventos) eventos,(SELECT COUNT(*) FROM cont_asientos) asientos');
    expect(Object.values(r).map(Number)).toEqual([1,1,1]);
  });
  it('la revocación fiscal rechaza un cobro y su anulación sin alterar el ingreso', async () => {
    await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
    try {
      await expect(registrarCobro(actor,10,{clienteId:20,fechaCobro:'2026-12-10',referencia:'DEP-101',claveIdempotencia:'cobro-integrado-0001',cuentaBancariaId:1,aplicaciones:[{facturaId:101,monto:'250.00'}]})).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});
      await expect(anularCobro(actor,10,1,'Corrección sintética')).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});
      expect((await rows('SELECT estado FROM tes_ingresos_lab WHERE origen_id=1'))[0].estado).toBe('REGISTRADO');
    } finally { await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91'); }
  });
  it('conciliación bloquea la reversión y desconciliar permite revertir el mismo hecho', async () => {
    const a={empresaId:1,entidadId:10}, u={id:91};
    const extracto=await importarExtracto(a,u,{cuentaBancariaId:1,saldoInicial:'0.00',saldoFinal:'250.00',csv:'fecha,descripcion,referencia,monto\n2026-12-10,Depósito,DEP-101,250.00'});
    expect((await conciliarIngresosAutomatico(a,u,extracto.id)).conciliadas).toBe(1);
    await expect(anularCobro(actor,10,1,'Corrección sintética')).rejects.toMatchObject({codigo:'INGRESO_CONCILIADO'});
    const conciliaciones=await historialConciliacionesIngreso(a,{ingresoId:1});
    const activa=conciliaciones.find(c=>c.activa);
    expect(activa).toBeDefined();
    await deshacerConciliacionIngreso(a,u,activa!.id,{motivo:'Desconciliación sintética'});
    const modo=process.env.MIL06_ESTADOS_LAB;
    process.env.MIL06_ESTADOS_LAB='no';
    try { await expect(anularCobro(actor,10,1,'Corrección sintética')).rejects.toThrow('Laboratorio no disponible'); }
    finally { process.env.MIL06_ESTADOS_LAB=modo; }
    expect((await rows('SELECT estado FROM tes_ingresos_lab WHERE origen_id=1'))[0].estado).toBe('REGISTRADO');
    await anularCobro(actor,10,1,'Corrección sintética');
    expect((await rows('SELECT estado FROM tes_ingresos_lab WHERE origen_id=1'))[0].estado).toBe('REVERTIDO');
    expect((await rows('SELECT estado FROM fact_cobros WHERE id=1'))[0].estado).toBe('ANULADO');
    const mayor=await rows('SELECT c.codigo,SUM(d.debe-d.haber) saldo FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id GROUP BY c.codigo ORDER BY c.codigo');
    expect(mayor.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','0.00'],['1103','0.00']]);
  });
  it('un cobro múltiple aplica el mismo ingreso a dos facturas', async () => {
    const rule=ORIGENES_INGRESO.CXC_COBRO;
    await admin.beginTransaction();
    await definirReglaTx(admin as never,1,{entidadId:10,usuarioId:91,admin:false},{tipo:rule.tipoEvento,moneda:'GTQ',estado:'SINTETICA',lineas:rule.regla});
    await admin.commit();
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(103,1,10,20,'Emitida',200.00,'GTQ','F-103'),(104,1,10,20,'Emitida',300.00,'GTQ','F-104')");
    const r=await registrarCobro(actor,10,{clienteId:20,fechaCobro:'2026-12-10',referencia:'DEP-MULTI',claveIdempotencia:'cobro-integrado-multiple',cuentaBancariaId:1,aplicaciones:[{facturaId:103,monto:'200.00'},{facturaId:104,monto:'150.00'}]});
    expect(r.cobro.montoTotal).toBe('350.00');
    const [estado]=await rows('SELECT (SELECT COUNT(*) FROM fact_cobro_aplicaciones WHERE cobro_id=?) aplicaciones,(SELECT COUNT(*) FROM tes_ingresos_lab WHERE origen_tipo=\'CXC_COBRO\' AND origen_id=?) ingresos',( [r.cobro.id,r.cobro.id]));
    expect(Object.values(estado).map(Number)).toEqual([2,1]);
  });
  it('anticipo Q1000 aplicado Q400 conserva Q600 y reduce la factura a Q200',async()=>{
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(105,1,10,20,'Emitida',600.00,'GTQ','F-105')");
    const entrada={clienteId:20,fecha:'2026-12-10',monto:'1000.00',referencia:'ANT-105',clave:'anticipo-integrado-105',moneda:'GTQ',cuentaBancariaId:1};
    const ant=await registrarAnticipoLab(actor,10,entrada);
    expect((await registrarAnticipoLab(actor,10,entrada)).repetido).toBe(true);
    const aplicacion=await aplicarAnticipoLab(actor,10,{anticipoId:ant.id,facturaId:105,fecha:'2026-12-10',monto:'400.00',clave:'aplicacion-integrada-105'});
    await expect(reversarAnticipoIntegradoLab(actor,10,ant.id,'Corrección sintética')).rejects.toMatchObject({codigo:'ANTICIPO_EN_USO'});
    const [r]=await rows('SELECT a.monto-SUM(x.monto) disponible,f.monto_total-SUM(x.monto) saldo FROM fact_anticipo_lab a JOIN fact_anticipo_aplicacion_lab x ON x.anticipo_id=a.id JOIN fact_facturas f ON f.id=x.factura_id WHERE a.id=? GROUP BY a.id,f.id',[ant.id]);
    expect([String(r.disponible),String(r.saldo)]).toEqual(['600.00','200.00']);
    const mayor=await rows("SELECT c.codigo,SUM(d.debe-d.haber) saldo FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE (e.origen_tipo='CXC_ANTICIPO_CLIENTE' AND e.origen_id=?) OR (e.origen_tipo='CXC_ANTICIPO_APLICACION' AND e.origen_id=(SELECT id FROM fact_anticipo_aplicacion_lab WHERE anticipo_id=?)) GROUP BY c.codigo ORDER BY c.codigo",[ant.id,ant.id]);
    expect(mayor.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','1000.00'],['1103','-400.00'],['2201','-600.00']]);
    await reservarDevolucionLab(actor,10,{anticipoId:ant.id,fecha:'2026-12-10',monto:'200.00',referencia:'DEV-105',cuentaBancariaId:1,clave:'reserva-integrada-105'});
    const [disponible]=await rows("SELECT a.monto-(SELECT COALESCE(SUM(monto),0) FROM fact_anticipo_aplicacion_lab WHERE anticipo_id=a.id AND reversado_en IS NULL)-(SELECT COALESCE(SUM(monto),0) FROM fact_anticipo_devolucion_lab WHERE anticipo_id=a.id AND estado IN ('RESERVADA','EMITIDA','LIQUIDADA')) disponible FROM fact_anticipo_lab a WHERE a.id=?",[ant.id]);
    expect(String(disponible.disponible)).toBe('400.00');
    expect((await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)?.disponible).toBe('400.00');
    await reversarAplicacionAnticipoLab(actor,10,aplicacion.id,'Reversión sintética');
    await expect(reversarAnticipoIntegradoLab(actor,10,ant.id,'Corrección sintética')).rejects.toMatchObject({codigo:'ANTICIPO_EN_USO'});
    const [ingreso]=await rows("SELECT estado FROM tes_ingresos_lab WHERE origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=?",[ant.id]);
    expect(ingreso.estado).toBe('REGISTRADO');
  });
  it('aplicación y reserva concurrentes no consumen dos veces el anticipo integrado',async()=>{
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(106,1,10,20,'Emitida',1000.00,'GTQ','F-106')");
    const ant=await registrarAnticipoLab(actor,10,{clienteId:20,fecha:'2026-12-10',monto:'1000.00',referencia:'ANT-106',clave:'anticipo-integrado-106',moneda:'GTQ',cuentaBancariaId:1});
    const resultados=await Promise.allSettled([
      aplicarAnticipoLab(actor,10,{anticipoId:ant.id,facturaId:106,fecha:'2026-12-10',monto:'700.00',clave:'aplicacion-integrada-106'}),
      reservarDevolucionLab(actor,10,{anticipoId:ant.id,fecha:'2026-12-10',monto:'700.00',referencia:'DEV-106',cuentaBancariaId:1,clave:'reserva-integrada-106'}),
    ]);
    expect(resultados.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    const [total]=await rows("SELECT (SELECT COALESCE(SUM(monto),0) FROM fact_anticipo_aplicacion_lab WHERE anticipo_id=? AND reversado_en IS NULL)+(SELECT COALESCE(SUM(monto),0) FROM fact_anticipo_devolucion_lab WHERE anticipo_id=? AND estado IN ('RESERVADA','EMITIDA','LIQUIDADA')) total",[ant.id,ant.id]);
    expect(String(total.total)).toBe('700.00');
  });
  it('el ingreso conciliado no se revierte; al desconciliar se revierte una vez y el disponible queda en cero',async()=>{
    const a={empresaId:1,entidadId:10},u={id:91};
    const ant=await registrarAnticipoLab(actor,10,{clienteId:20,fecha:'2026-12-10',monto:'500.00',referencia:'ANT-REVERSION',clave:'anticipo-reversion-001',moneda:'GTQ',cuentaBancariaId:1});
    const ext=await importarExtracto(a,u,{cuentaBancariaId:1,saldoInicial:'0.00',saldoFinal:'500.00',csv:'fecha,descripcion,referencia,monto\n2026-12-10,Anticipo,ANT-REVERSION,500.00'});
    expect((await conciliarIngresosAutomatico(a,u,ext.id)).conciliadas).toBe(1);
    await expect(reversarAnticipoIntegradoLab(actor,10,ant.id,'Corrección sintética')).rejects.toMatchObject({codigo:'INGRESO_CONCILIADO'});
    const [ing]=await rows("SELECT id FROM tes_ingresos_lab WHERE origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=?",[ant.id]);
    const historial=await historialConciliacionesIngreso(a,{ingresoId:Number(ing.id)});
    await deshacerConciliacionIngreso(a,u,historial.find(h=>h.activa)!.id,{motivo:'Desconciliación sintética'});
    await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
    try {await expect(reversarAnticipoIntegradoLab(actor,10,ant.id,'Corrección sintética')).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});}
    finally {await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
    process.env.MIL06_ESTADOS_LAB='no';
    try {await expect(reversarAnticipoIntegradoLab(actor,10,ant.id,'Corrección sintética')).rejects.toThrow('Laboratorio no disponible');}
    finally {process.env.MIL06_ESTADOS_LAB='si';}
    await admin.query("UPDATE cont_periodos SET estado='CERRADO' WHERE empresa_id=1 AND entidad_id=10");
    try {
      await expect(reversarAnticipoIntegradoLab(actor,10,ant.id,'Corrección sintética')).rejects.toThrow();
      expect((await rows('SELECT estado FROM tes_ingresos_lab WHERE id=?',[ing.id]))[0].estado).toBe('REGISTRADO');
    } finally {await admin.query("UPDATE cont_periodos SET estado='ABIERTO' WHERE empresa_id=1 AND entidad_id=10");}
    expect((await reversarAnticipoIntegradoLab(actor,10,ant.id,'Corrección sintética')).repetida).toBe(false);
    expect((await reversarAnticipoIntegradoLab(actor,10,ant.id,'Corrección sintética')).repetida).toBe(true);
    const [reverso]=await rows('SELECT estado,evento_id,evento_reverso_id FROM tes_ingresos_lab WHERE id=?',[ing.id]);
    expect(reverso.estado).toBe('REVERTIDO');expect(reverso.evento_id).toBeTruthy();expect(reverso.evento_reverso_id).toBeTruthy();
    const mayor=await rows('SELECT c.codigo,SUM(d.debe-d.haber) saldo FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE e.id IN (?,?) GROUP BY c.codigo ORDER BY c.codigo',[reverso.evento_id,reverso.evento_reverso_id]);
    expect(mayor.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','0.00'],['2201','0.00']]);
    const [conteo]=await rows("SELECT COUNT(*) n FROM auditoria WHERE accion='cxc_reversar_ingreso_anticipo_lab' AND detalle LIKE ?",[`%\"anticipoId\":${ant.id},%`]);
    expect(Number(conteo.n)).toBe(1);
    const listado=(await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)!;
    expect(listado.monto).toBe('500.00');expect(listado.disponible).toBe('0.00');
    const conexionEstado=await getPool().getConnection();try {const estado=await estadoCuentaLab(conexionEstado,1,10,20,'GTQ');const anticipo=estado.anticipos.find(x=>Number(x.id)===ant.id)!;expect(anticipo.estadoIngreso).toBe('REVERTIDO');expect(anticipo.disponible).toBe('0.00');} finally {conexionEstado.release();}
    await expect(reservarDevolucionLab(actor,10,{anticipoId:ant.id,fecha:'2026-12-10',monto:'1.00',referencia:'DEV-REV',cuentaBancariaId:1,clave:'reserva-revertida-01'})).rejects.toMatchObject({codigo:'INGRESO_NO_DISPONIBLE'});
  });
  it('aplica y revierte NC y ND en la misma transacción que la confirmación fiscal',async()=>{
    const ambito={entidadId:10,usuarioId:91,admin:false};
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(107,1,10,20,'Emitida',1000.00,'GTQ','F-107')");
    await admin.query("INSERT INTO fact_notas_lab(id,empresa_id,entidad_id,factura_id,tipo,monto,moneda,motivo,estado,clave_idempotencia,huella,autorizacion,serie,numero,fecha_certificacion,creado_por) VALUES(201,1,10,107,'NOTA_CREDITO',200,'GTQ','Prueba sintética','CERTIFICADA','nota-prueba-201',REPEAT('a',64),'AUT-201','S','201',NOW(),91),(202,1,10,107,'NOTA_DEBITO',150,'GTQ','Prueba sintética','CERTIFICADA','nota-prueba-202',REPEAT('b',64),'AUT-202','S','202',NOW(),91)");
    await admin.query("INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(301,1,10,201,107,'APLICAR_NC_CXC',200),(302,1,10,202,107,'CARGAR_ND_CXC',150)");
    const concurrentes=await Promise.all(Array.from({length:4},()=>aplicarEfectoNotaLab(1,ambito,301)));
    expect(concurrentes.every(x=>x.saldo==='800.00')).toBe(true);
    expect(concurrentes.filter(x=>!x.repetido)).toHaveLength(1);
    expect((await aplicarEfectoNotaLab(1,ambito,301)).repetido).toBe(true);
    const conexionEstado=await getPool().getConnection();try {const estado=await estadoCuentaLab(conexionEstado,1,10,20,'GTQ');expect(estado.facturas.find(x=>Number(x.id)===107)?.saldo).toBe('800.00');} finally {conexionEstado.release();}
    await expect(registrarCobro(actor,10,{clienteId:20,fechaCobro:'2026-12-10',referencia:'EXCESO-NC',claveIdempotencia:'cobro-exceso-nota-001',aplicaciones:[{facturaId:107,monto:'800.01'}]})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
    await admin.query("UPDATE fact_notas_lab SET estado='ANULADA',anulado_en=NOW(),anulado_por=91,motivo_anulacion='Prueba sintética' WHERE id=201");
    await admin.query("INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(303,1,10,201,107,'REVERTIR_NC_CXC',200)");
    expect((await aplicarEfectoNotaLab(1,ambito,303)).saldo).toBe('1000.00');
    expect((await aplicarEfectoNotaLab(1,ambito,302)).saldo).toBe('1150.00');
    await admin.query("UPDATE fact_notas_lab SET estado='ANULADA',anulado_en=NOW(),anulado_por=91,motivo_anulacion='Prueba sintética' WHERE id=202");
    await admin.query("INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(304,1,10,202,107,'REVERTIR_ND_CXC',150)");
    expect((await aplicarEfectoNotaLab(1,ambito,304)).saldo).toBe('1000.00');
    const [r]=await rows("SELECT (SELECT COUNT(*) FROM cxc_efectos_nota_lab WHERE factura_id=107) cartera,(SELECT COUNT(*) FROM fact_notas_efectos_lab WHERE factura_id=107 AND estado='APLICADO') confirmados");
    expect(Object.values(r).map(Number)).toEqual([4,4]);
  });
  it('efecto cancelado y aprobación fiscal revocada no alteran cartera',async()=>{
    const ambito={entidadId:10,usuarioId:91,admin:false};
    await admin.query("INSERT INTO fact_notas_lab(id,empresa_id,entidad_id,factura_id,tipo,monto,moneda,motivo,estado,clave_idempotencia,huella,autorizacion,serie,numero,fecha_certificacion,creado_por) VALUES(203,1,10,107,'NOTA_CREDITO',50,'GTQ','Prueba sintética','CERTIFICADA','nota-prueba-203',REPEAT('c',64),'AUT-203','S','203',NOW(),91)");
    await admin.query("INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto,estado) VALUES(305,1,10,203,107,'APLICAR_NC_CXC',50,'CANCELADO')");
    await expect(aplicarEfectoNotaLab(1,ambito,305)).rejects.toMatchObject({codigo:'EFECTO_INVALIDO'});
    await admin.query('UPDATE cont_fiscal_asignaciones SET puede_aprobar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
    try {await expect(aplicarEfectoNotaLab(1,ambito,305)).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});}
    finally {await admin.query('UPDATE cont_fiscal_asignaciones SET puede_aprobar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
    const [r]=await rows('SELECT COUNT(*) n FROM cxc_efectos_nota_lab WHERE efecto_id=305');expect(Number(r.n)).toBe(0);
  });
  it('rollback del efecto de cartera cuando falla el historial fiscal',async()=>{
    const ambito={entidadId:10,usuarioId:91,admin:false};
    await admin.query("INSERT INTO fact_notas_lab(id,empresa_id,entidad_id,factura_id,tipo,monto,moneda,motivo,estado,clave_idempotencia,huella,autorizacion,serie,numero,fecha_certificacion,creado_por) VALUES(204,1,10,107,'NOTA_CREDITO',25,'GTQ','Rollback sintetico','CERTIFICADA','nota-prueba-204',REPEAT('d',64),'AUT-204','S','204',NOW(),91)");
    await admin.query("INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(306,1,10,204,107,'APLICAR_NC_CXC',25)");
    await admin.query("REVOKE INSERT ON mil06_ci_desechable.fact_notas_historial_lab FROM 'mil06_ci'@'%'");
    try {
      await expect(aplicarEfectoNotaLab(1,ambito,306)).rejects.toThrow();
      const [r]=await rows("SELECT (SELECT COUNT(*) FROM cxc_efectos_nota_lab WHERE efecto_id=306) cartera,(SELECT estado FROM fact_notas_efectos_lab WHERE id=306) estado");
      expect(Number(r.cartera)).toBe(0);expect(r.estado).toBe('PENDIENTE');
    } finally {await admin.query("GRANT INSERT ON mil06_ci_desechable.fact_notas_historial_lab TO 'mil06_ci'@'%'");}
    expect((await aplicarEfectoNotaLab(1,ambito,306)).saldo).toBe('975.00');
  });
  it('devolucion bancaria real conserva el ingreso y reserva durante desconciliacion',async()=>{
    const ambito={empresaId:1,entidadId:10},u={id:91},autorizador={empresaId:1,usuarioId:92,usuario:'u92'};
    await admin.query(sql('src/lib/tesoreria/sql/tes-t8-desembolsos-origen-laboratorio.sql'));
    for(const t of ['tes_desembolso_origen_lab','tes_desembolsos','tes_desembolso_firmas','tes_politica_entidad','tes_conciliaciones'])await admin.query(`GRANT INSERT,UPDATE ON ${db}.${t} TO 'mil06_ci'@'%'`);
    await admin.query("INSERT INTO usuarios(id,username,activo) VALUES(92,'u92',1); INSERT INTO usuario_empresa VALUES(1,92); INSERT INTO usuario_modulo VALUES(92,NULL,'cxc_cobros',1,1),(92,NULL,'cxc_anular_cobro',1,1); INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES(1,10,92,1,91,1,1,1); UPDATE tes_politica_entidad SET voucher_prefijo='QA' WHERE empresa_id=1 AND entidad_id=10; INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES(1,10,'1109','Transito sintetico','Activo'); INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,cuenta_id,rol) SELECT 1,10,id,'TRANSITO_BANCARIO' FROM cont_cuentas WHERE codigo='1109'; INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(108,1,10,20,'Emitida',1000,'GTQ','F-108')");
    await admin.beginTransaction();
    const regla=ORIGENES_DESEMBOLSO.CXC_DEVOLUCION_ANTICIPO;
    await definirReglaTx(admin as never,1,{entidadId:10,usuarioId:91,admin:false},{tipo:regla.tipoEvento,moneda:'GTQ',estado:'SINTETICA',lineas:regla.regla});
    await definirReglaTx(admin as never,1,{entidadId:10,usuarioId:91,admin:false},{tipo:TIPO_LIQUIDADO,moneda:'GTQ',estado:'SINTETICA',lineas:REGLAS_TES_SINTETICAS[TIPO_LIQUIDADO]});await admin.commit();
    const ant=await registrarAnticipoLab(actor,10,{clienteId:20,fecha:'2026-12-10',monto:'1000.00',referencia:'ANT-DEV-10',clave:'anticipo-devolucion-10',moneda:'GTQ',cuentaBancariaId:1});
    const aplicacion=await aplicarAnticipoLab(actor,10,{anticipoId:ant.id,facturaId:108,fecha:'2026-12-10',monto:'400.00',clave:'aplicacion-devolucion-10'});
    const disponible=async()=>String((await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)!.disponible);
    expect(await disponible()).toBe('600.00');
    const entrada={anticipoId:ant.id,fecha:'2026-12-10',monto:'200.00',referencia:'DEV-CXC-10',cuentaBancariaId:1,clave:'reserva-devolucion-10'};
    await expect(reservarDevolucionLab(actor,10,{...entrada,cuentaBancariaId:999,clave:'reserva-invalida-10'},{beneficiarioNombre:'Cliente sintetico'})).rejects.toThrow();
    expect(Number((await rows("SELECT COUNT(*) n FROM fact_anticipo_devolucion_lab WHERE clave='reserva-invalida-10'"))[0].n)).toBe(0);expect(await disponible()).toBe('600.00');
    const simultaneas=await Promise.all(Array.from({length:4},()=>reservarDevolucionLab(actor,10,entrada,{beneficiarioNombre:'Cliente sintetico'})));
    expect(simultaneas.filter(x=>!x.repetida)).toHaveLength(1);const reserva=simultaneas[0];expect(reserva.desembolso?.estado).toBe('SOLICITADO');expect(await disponible()).toBe('400.00');
    const repetida=await reservarDevolucionLab(actor,10,entrada,{beneficiarioNombre:'Cliente sintetico'});expect(repetida.id).toBe(reserva.id);expect(repetida.repetida).toBe(true);
    await expect(autorizarDevolucionLab(actor,10,reserva.id)).rejects.toMatchObject({codigo:'SEGREGACION_FUNCIONES'});
    await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=92');
    try{await expect(autorizarDevolucionLab(autorizador,10,reserva.id)).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=92');}
    expect((await autorizarDevolucionLab(autorizador,10,reserva.id)).estado).toBe('AUTORIZADO');
    await admin.query("UPDATE cont_periodos SET estado='CERRADO' WHERE empresa_id=1 AND entidad_id=10");
    try{await expect(emitirDevolucionLab(actor,10,reserva.id)).rejects.toThrow();expect((await rows('SELECT estado FROM tes_desembolsos WHERE id=?',[reserva.desembolso!.desembolsoId]))[0].estado).toBe('AUTORIZADO');}finally{await admin.query("UPDATE cont_periodos SET estado='ABIERTO' WHERE empresa_id=1 AND entidad_id=10");}
    const emision=await emitirDevolucionLab(actor,10,reserva.id);expect(emision.estado).toBe('EMITIDO');expect(emision.emision).toBeTruthy();expect(await disponible()).toBe('400.00');
    const ext=await importarExtracto(ambito,u,{cuentaBancariaId:1,saldoInicial:'1000.00',saldoFinal:'800.00',csv:'fecha,descripcion,referencia,monto\n2026-12-10,Devolucion,DEV-CXC-10,-200.00'});
    expect((await conciliarAutomatico(ambito,u,ext.id)).conciliadas).toBe(1);
    const liquidada=await sincronizarDevolucionLab(actor,10,reserva.id);expect(liquidada.estado).toBe('LIQUIDADA');expect(await disponible()).toBe('400.00');
    const [eventoIngreso]=await rows("SELECT evento_id FROM tes_ingresos_lab WHERE origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=?",[ant.id]);
    const [eventoAplicacion]=await rows("SELECT id FROM cont_eventos WHERE origen_tipo='CXC_ANTICIPO_APLICACION' AND origen_id=?",[aplicacion.id]);
    const [eventoLiquidacion]=await rows("SELECT id FROM cont_eventos WHERE origen_tipo='TES_CONCILIACION' AND origen_id=? AND tipo_evento=?",[liquidada.desembolso.liquidacion!.conciliacionId,TIPO_LIQUIDADO]);
    const saldoMayor=await rows("SELECT c.codigo,SUM(d.debe-d.haber) saldo FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE e.id IN (?,?,?,?) GROUP BY c.codigo ORDER BY c.codigo",[eventoIngreso.evento_id,eventoAplicacion.id,emision.emision!.eventoId,eventoLiquidacion.id]);
    expect(saldoMayor.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','800.00'],['1103','-400.00'],['1109','0.00'],['2201','-400.00']]);
    await expect(anularDevolucionLab(actor,10,reserva.id,'Reversion sintetica')).rejects.toMatchObject({codigo:'DEVOLUCION_CONCILIADA'});
    await deshacerConciliacion(ambito,u,liquidada.desembolso.liquidacion!.conciliacionId,{motivo:'Desconciliacion sintetica'});
    expect((await sincronizarDevolucionLab(actor,10,reserva.id)).estado).toBe('EMITIDA');expect(await disponible()).toBe('400.00');
    expect((await anularDevolucionLab(actor,10,reserva.id,'Reversion sintetica')).estado).toBe('REVERTIDA');expect(await disponible()).toBe('600.00');
    expect((await anularDevolucionLab(actor,10,reserva.id,'Reversion sintetica')).repetida).toBe(true);
    const cancelable=await reservarDevolucionLab(actor,10,{...entrada,monto:'1.00',referencia:'CANCEL-10',clave:'reserva-cancelable-10'},{beneficiarioNombre:'Cliente sintetico'});
    expect(await disponible()).toBe('599.00');expect((await anularDevolucionLab(actor,10,cancelable.id,'Cancelacion previa')).estado).toBe('CANCELADA');expect(await disponible()).toBe('600.00');
    await expect(anularDevolucionLab(actor,10,reserva.id,'Motivo distinto')).rejects.toMatchObject({codigo:'IDEMPOTENCIA_CONFLICTO'});
    const [ingreso]=await rows("SELECT estado FROM tes_ingresos_lab WHERE origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=?",[ant.id]);expect(ingreso.estado).toBe('REGISTRADO');
    const mayor=await rows("SELECT c.codigo,SUM(d.debe-d.haber) saldo FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE (e.origen_tipo='TES_DESEMBOLSO' AND e.origen_id=?) OR (e.origen_tipo='TES_CONCILIACION' AND e.origen_id=?) OR e.reverso_de_id IN (SELECT id FROM cont_eventos WHERE (origen_tipo='TES_DESEMBOLSO' AND origen_id=?) OR (origen_tipo='TES_CONCILIACION' AND origen_id=?)) GROUP BY c.codigo ORDER BY c.codigo",[emision.desembolsoId,liquidada.desembolso.liquidacion!.conciliacionId,emision.desembolsoId,liquidada.desembolso.liquidacion!.conciliacionId]);
    expect(mayor.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','0.00'],['1109','0.00'],['2201','0.00']]);
  });
  it('versiona políticas de crédito y exige aprobación independiente y B1',async()=>{
    const solicitante={entidadId:10,usuarioId:91,admin:false},aprobador={entidadId:10,usuarioId:92,admin:false};
    const p=await crearPoliticaCreditoLab(1,solicitante,{clienteId:20,moneda:'GTQ',limite:'1000.00',accion:'BLOQUEAR'});expect(p.version).toBe(1);
    await transicionarPoliticaCreditoLab(1,solicitante,p.id,'solicitar');await expect(transicionarPoliticaCreditoLab(1,solicitante,p.id,'aprobar')).rejects.toMatchObject({status:403});
    await transicionarPoliticaCreditoLab(1,aprobador,p.id,'aprobar');expect((await listarPoliticasCreditoLab(1,solicitante,20)).politicas[0].estado).toBe('APROBADA');
    const segunda=await crearPoliticaCreditoLab(1,solicitante,{clienteId:20,moneda:'GTQ',limite:'500.00',accion:'ADVERTIR'});expect(segunda.version).toBe(2);await transicionarPoliticaCreditoLab(1,solicitante,segunda.id,'solicitar');await expect(transicionarPoliticaCreditoLab(1,aprobador,segunda.id,'aprobar')).rejects.toMatchObject({status:409});
    await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');try{await expect(transicionarPoliticaCreditoLab(1,solicitante,p.id,'revocar')).rejects.toMatchObject({status:403});}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
    await transicionarPoliticaCreditoLab(1,solicitante,p.id,'revocar');await transicionarPoliticaCreditoLab(1,aprobador,segunda.id,'aprobar');
    expect((await rows('SELECT estado FROM cxc_limite_historial_lab WHERE politica_id=? ORDER BY id',[p.id])).map(x=>x.estado)).toEqual(['BORRADOR','SOLICITADA','APROBADA','REVOCADA']);
    const tercera=await crearPoliticaCreditoLab(1,solicitante,{clienteId:20,moneda:'GTQ',limite:'800.00',accion:'BLOQUEAR'}),cuarta=await crearPoliticaCreditoLab(1,solicitante,{clienteId:20,moneda:'GTQ',limite:'900.00',accion:'ADVERTIR'});
    await transicionarPoliticaCreditoLab(1,solicitante,tercera.id,'solicitar');await transicionarPoliticaCreditoLab(1,solicitante,cuarta.id,'solicitar');await transicionarPoliticaCreditoLab(1,solicitante,segunda.id,'revocar');
    const carrera=await Promise.allSettled([transicionarPoliticaCreditoLab(1,aprobador,tercera.id,'aprobar'),transicionarPoliticaCreditoLab(1,aprobador,cuarta.id,'aprobar')]);expect(carrera.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(Number((await rows("SELECT COUNT(*) n FROM cxc_limite_politica_lab WHERE empresa_id=1 AND entidad_id=10 AND cliente_id=20 AND moneda='GTQ' AND estado='APROBADA'"))[0].n)).toBe(1);
    const antes=Number((await rows('SELECT COUNT(*) n FROM cxc_limite_politica_lab'))[0].n);await admin.query(`REVOKE INSERT ON ${db}.cxc_limite_historial_lab FROM 'mil06_ci'@'%'`);
    try{await expect(crearPoliticaCreditoLab(1,solicitante,{clienteId:20,moneda:'USD',limite:'1.00',accion:'BLOQUEAR'})).rejects.toThrow();}finally{await admin.query(`GRANT INSERT ON ${db}.cxc_limite_historial_lab TO 'mil06_ci'@'%'`);}
    expect(Number((await rows('SELECT COUNT(*) n FROM cxc_limite_politica_lab'))[0].n)).toBe(antes);
    await expect(listarPoliticasCreditoLab(2,{...solicitante,entidadId:10},20)).rejects.toMatchObject({status:403});
  });
  it('promueve cartera abierta sin asiento, rechaza duplicados incompatibles y conserva reversión',async()=>{
    const a={entidadId:10,usuarioId:91,admin:false},e={clienteCodigo:'C001',documento:'DOC-NEUTRO-1',fecha:'2026-12-01',vencimiento:'2026-12-31',saldo:'123.45',moneda:'GTQ' as const,identidadMigracion:'lote-neutro-1/fila-1'};
    const [previo]=await rows('SELECT COUNT(*) n FROM cont_asientos');
    const c=await getPool().getConnection();
    try{
      await c.beginTransaction();const creado=await promoverCxcAbiertoTx(c,1,a,'u91',e);await c.commit();
      await c.beginTransaction();expect((await promoverCxcAbiertoTx(c,1,a,'u91',e)).repetido).toBe(true);await c.commit();
      await c.beginTransaction();await expect(promoverCxcAbiertoTx(c,1,a,'u91',{...e,saldo:'125.00'})).rejects.toMatchObject({codigo:'DUPLICADO_INCOMPATIBLE'});await c.rollback();
      await c.beginTransaction();await reversarCxcAbiertoTx(c,1,a,'u91',creado.id,'Reversión sintética');await c.commit();
      const [r]=await rows('SELECT saldo,estado FROM cxc_abiertos_neutros_lab WHERE id=?',[creado.id]);expect([String(r.saldo),r.estado]).toEqual(['123.45','REVERTIDO']);
    }finally{c.release();}
    expect(Number((await rows('SELECT COUNT(*) n FROM cont_asientos'))[0].n)).toBe(Number(previo.n));
  });
  it('aísla promociones entre entidades y revierte el lote si una fila es inválida',async()=>{
    await admin.query("INSERT INTO cont_entidades(id,empresa_id,codigo,nombre,activa) VALUES(11,1,'B','Entidad B',1); INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES(1,11,91,1,91,1,1,1); INSERT INTO cont_mig_preparados_lab(empresa_id,entidad_id,clase,clave,promovido) VALUES(1,11,'CLIENTE','C001',1)");
    const a={entidadId:11,usuarioId:91,admin:false},entrada={clienteCodigo:'C001',documento:'DOC-NEUTRO-1',fecha:'2026-12-01',vencimiento:'2026-12-31',saldo:'200.00',moneda:'GTQ' as const,identidadMigracion:'lote-entidad-b-1'};
    const c=await getPool().getConnection();
    try{
      await c.beginTransaction();await promoverCxcAbiertoTx(c,1,a,'u91',entrada);await promoverCxcAbiertoTx(c,1,a,'u91',{...entrada,documento:'DOC-B-2',identidadMigracion:'lote-entidad-b-2',saldo:'75.00'});await c.commit();
      await c.beginTransaction();const consulta=await consultarCxcAbiertosTx(c,1,a,'2027-01-10',20);expect(consulta.totalApertura).toBe('275.00');expect(consulta.documentos.map(x=>[x.procedencia,x.diasVencidos])).toEqual([['MIGRACION_NEUTRAL',10],['MIGRACION_NEUTRAL',10]]);expect((await consultarCxcAbiertosTx(c,1,{...a,entidadId:10},'2027-01-10',20)).documentos).toHaveLength(0);await c.commit();
      await c.beginTransaction();await promoverCxcAbiertoTx(c,1,a,'u91',{...entrada,documento:'DOC-ROLLBACK',identidadMigracion:'lote-entidad-b-3'});await expect(promoverCxcAbiertoTx(c,1,a,'u91',{...entrada,documento:'INVALIDO',identidadMigracion:'lote-entidad-b-4',saldo:'-1'})).rejects.toMatchObject({codigo:'DATOS_INVALIDOS'});await c.rollback();
      const [r]=await rows("SELECT COUNT(*) n,COALESCE(SUM(saldo),0) total FROM cxc_abiertos_neutros_lab WHERE entidad_id=11 AND estado='VIGENTE'");expect([Number(r.n),String(r.total)]).toEqual([2,'275.00']);
      await c.beginTransaction();await expect(reversarCxcAbiertoTx(c,1,{...a,entidadId:10},'u91',Number((await rows("SELECT id FROM cxc_abiertos_neutros_lab WHERE entidad_id=11 LIMIT 1"))[0].id),'Reversión sintética')).rejects.toMatchObject({codigo:'NO_ENCONTRADO'});await c.rollback();
    }finally{c.release();}
  });
  it('cobra Q250 de un abierto historico Q1000 y revierte conjuntamente',async()=>{
    const a={entidadId:10,usuarioId:91,admin:false},c=await getPool().getConnection();let abiertoId=0;
    try{await c.beginTransaction();abiertoId=(await promoverCxcAbiertoTx(c,1,a,'u91',{clienteCodigo:'C001',documento:'DOC-HIST-Q1000',fecha:'2026-12-01',vencimiento:'2026-12-31',saldo:'1000.00',moneda:'GTQ',identidadMigracion:'CXCA:C001|DOC-HIST-Q1000'})).id;await c.commit();}finally{c.release();}
    const entrada={abiertoId,fecha:'2026-12-10',monto:'250.00',referencia:'COBRO-HIST-250',cuentaBancariaId:1,clave:'cobro-historico-250'};
    await expect(cobrarAbiertoLab(actor,11,entrada)).rejects.toMatchObject({codigo:'NO_ENCONTRADO'});
    await expect(cobrarAbiertoLab(actor,10,{...entrada,cuentaBancariaId:999,clave:'cobro-historico-falla'})).rejects.toThrow();
    expect(Number((await rows("SELECT COUNT(*) n FROM fact_cobros WHERE clave_idempotencia='cobro-historico-falla'"))[0].n)).toBe(0);
    const intentos=await Promise.all(Array.from({length:4},()=>cobrarAbiertoLab(actor,10,entrada)));expect(intentos.filter(x=>!x.repetido)).toHaveLength(1);const cobro=intentos[0];
    const cx=await getPool().getConnection();try{await cx.beginTransaction();const cartera=await consultarCxcAbiertosTx(cx,1,a,'2026-12-31',20);expect(cartera.documentos.find(x=>x.id===abiertoId)?.saldo).toBe('750.00');const estado=await estadoCuentaLab(cx,1,10,20,'GTQ');expect(estado.documentosMigrados.find(x=>x.id===abiertoId)?.saldo).toBe('750.00');expect(estado.conciliacionCobros.find(x=>Number(x.cobroId)===cobro.id)?.diferencia).toBe('0.00');await expect(reversarCxcAbiertoTx(cx,1,a,'u91',abiertoId,'Reversion de prueba')).rejects.toMatchObject({codigo:'DOCUMENTO_EN_USO'});await cx.rollback();}finally{cx.release();}
    await expect(cobrarAbiertoLab(actor,10,{...entrada,referencia:'OTRA'})).rejects.toMatchObject({codigo:'CLAVE_REUTILIZADA'});
    const [p]=await rows("SELECT (SELECT COUNT(*) FROM cxc_abierto_cobro_lab WHERE cobro_id=?) aplicaciones,(SELECT COUNT(*) FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=?) ingresos,(SELECT COUNT(*) FROM cont_eventos WHERE origen_tipo='CXC_COBRO' AND origen_id=? AND reverso_de_id IS NULL) eventos",[cobro.id,cobro.id,cobro.id]);expect(Object.values(p).map(Number)).toEqual([1,1,1]);
    const mayor=await rows("SELECT cc.codigo,SUM(d.debe-d.haber) saldo FROM cont_eventos ev JOIN cont_asiento_detalle d ON d.asiento_id=ev.asiento_id JOIN cont_cuentas cc ON cc.id=d.cuenta_id WHERE ev.origen_tipo='CXC_COBRO' AND ev.origen_id=? GROUP BY cc.codigo ORDER BY cc.codigo",[cobro.id]);expect(mayor.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','250.00'],['1103','-250.00']]);
    await admin.query("INSERT INTO fact_pago_confirmaciones(empresa_id,cobro_id,estado) VALUES(1,?,'CONFIRMADA')",[cobro.id]);
    try{await expect(reversarCobroAbiertoLab(actor,10,cobro.id,'Reversion sintetica')).rejects.toMatchObject({codigo:'CONFIRMACION_ACTIVA'});}finally{await admin.query('DELETE FROM fact_pago_confirmaciones WHERE empresa_id=1 AND cobro_id=?',[cobro.id]);}
    await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');try{await expect(reversarCobroAbiertoLab(actor,10,cobro.id,'Reversion sintetica')).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
    expect((await reversarCobroAbiertoLab(actor,10,cobro.id,'Reversion sintetica')).repetido).toBe(false);expect((await reversarCobroAbiertoLab(actor,10,cobro.id,'Reversion sintetica')).repetido).toBe(true);
    const c2=await getPool().getConnection();try{await c2.beginTransaction();const cartera=await consultarCxcAbiertosTx(c2,1,a,'2026-12-31',20);expect(cartera.documentos.find(x=>x.id===abiertoId)?.saldo).toBe('1000.00');await c2.commit();}finally{c2.release();}
    const [ing]=await rows("SELECT estado,evento_reverso_id FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=?",[cobro.id]);expect(ing.estado).toBe('REVERTIDO');expect(ing.evento_reverso_id).toBeTruthy();
    const total=await cobrarAbiertoLab(actor,10,{...entrada,monto:'1000.00',referencia:'COBRO-HIST-TOTAL',clave:'cobro-historico-total'});
    const c3=await getPool().getConnection();try{await c3.beginTransaction();const cartera=await consultarCxcAbiertosTx(c3,1,a,'2026-12-31',20);expect(cartera.documentos.find(x=>x.id===abiertoId)?.saldo).toBe('0.00');await c3.commit();}finally{c3.release();}
    await expect(cobrarAbiertoLab(actor,10,{...entrada,monto:'0.01',referencia:'EXCESO-HIST',clave:'cobro-historico-exceso'})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
    await reversarCobroAbiertoLab(actor,10,total.id,'Reversion cobro total');
  });

  it('una nota de credito sobre factura parcialmente cobrada conserva el saldo y su reversion',async()=>{
    const a={entidadId:10,usuarioId:91,admin:false};
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(109,1,10,20,'Emitida',1000,'GTQ','F-109'); INSERT INTO fact_notas_lab(id,empresa_id,entidad_id,factura_id,tipo,monto,moneda,motivo,estado,clave_idempotencia,huella,autorizacion,serie,numero,fecha_certificacion,creado_por) VALUES(205,1,10,109,'NOTA_CREDITO',200,'GTQ','Prueba sintetica','CERTIFICADA','nota-prueba-205',REPEAT('e',64),'AUT-205','S','205',NOW(),91); INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(307,1,10,205,109,'APLICAR_NC_CXC',200)");
    await registrarCobro(actor,10,{clienteId:20,fechaCobro:'2026-12-10',referencia:'COBRO-NC-109',claveIdempotencia:'cobro-nota-parcial-109',cuentaBancariaId:1,aplicaciones:[{facturaId:109,monto:'250.00'}]});
    expect((await aplicarEfectoNotaLab(1,a,307)).saldo).toBe('550.00');
    const c=await getPool().getConnection();try{const estado=await estadoCuentaLab(c,1,10,20,'GTQ');expect(estado.facturas.find(x=>x.id===109)?.saldo).toBe('550.00');}finally{c.release();}
    expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===109)?.saldo).toBe('550.00');
    const filtros={entidad:10,clienteId:20,moneda:'GTQ'};
    expect((await listarAntiguedadCxc(1,filtros,'2026-12-31')).filas.find(x=>x.facturaId===109)?.saldoPendiente).toBe('550.00');
    const exportacion=await listarAntiguedadParaExportar(1,filtros,'2026-12-31');
    expect(exportacion.ok && exportacion.filas.find(x=>x.facturaId===109)?.saldoPendiente).toBe('550.00');
    const filtroCartera={vista:'cartera' as const,clienteId:20,entidad:10};
    expect((await listarCuentasPorCobrar(1,filtroCartera)).filas.find(x=>x.facturaId===109)?.saldoInformativo).toBe('550.00');
    const excelCartera=await listarParaExportar(1,filtroCartera);expect(excelCartera.ok&&excelCartera.filas.find(x=>x.facturaId===109)?.saldoInformativo).toBe('550.00');
    if(!excelCartera.ok)throw Error('La cartera no pudo exportarse');const libroCartera=new ExcelJS.Workbook();await libroCartera.xlsx.load(await cuentasPorCobrarAExcel(excelCartera.filas) as never);const hojaCartera=libroCartera.getWorksheet('Cuentas por cobrar')!;const filaNota=hojaCartera.getRows(5,hojaCartera.rowCount-4)!.find(r=>r.getCell(2).value==='F-109');expect(filaNota?.getCell(7).value).toBe(550);expect(filaNota?.getCell(16).value).toBe(-200);
    await admin.query("UPDATE fact_notas_lab SET estado='ANULADA',anulado_en=NOW(),anulado_por=91,motivo_anulacion='Prueba sintetica' WHERE id=205; INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(308,1,10,205,109,'REVERTIR_NC_CXC',200)");
    expect((await aplicarEfectoNotaLab(1,a,308)).saldo).toBe('750.00');
  });

  it('serializa cobro y nota concurrentes sin exceder el saldo',async()=>{
    const a={entidadId:10,usuarioId:91,admin:false};
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(110,1,10,20,'Emitida',1000,'GTQ','F-110'); INSERT INTO fact_notas_lab(id,empresa_id,entidad_id,factura_id,tipo,monto,moneda,motivo,estado,clave_idempotencia,huella,autorizacion,serie,numero,fecha_certificacion,creado_por) VALUES(206,1,10,110,'NOTA_CREDITO',200,'GTQ','Prueba sintetica','CERTIFICADA','nota-prueba-206',REPEAT('f',64),'AUT-206','S','206',NOW(),91); INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(309,1,10,206,110,'APLICAR_NC_CXC',200)");
    const resultado=await Promise.allSettled([registrarCobro(actor,10,{clienteId:20,fechaCobro:'2026-12-10',referencia:'CARRERA-NC',claveIdempotencia:'cobro-carrera-nota-110',cuentaBancariaId:1,aplicaciones:[{facturaId:110,monto:'850.00'}]}),aplicarEfectoNotaLab(1,a,309)]);
    expect(resultado.filter(x=>x.status==='fulfilled')).toHaveLength(1);
    const c=await getPool().getConnection();try{const estado=await estadoCuentaLab(c,1,10,20,'GTQ');const saldo=estado.facturas.find(x=>x.id===110)?.saldo;expect(['150.00','800.00']).toContain(saldo);}finally{c.release();}
  });

  it('aplica y revierte anticipo integrado sobre cartera migrada',async()=>{
    const a={entidadId:10,usuarioId:91,admin:false},c=await getPool().getConnection();let abiertoId=0;
    try{await c.beginTransaction();abiertoId=(await promoverCxcAbiertoTx(c,1,a,'u91',{clienteCodigo:'C001',documento:'HIST-ANT-1000',fecha:'2026-12-01',vencimiento:'2026-12-31',saldo:'1000.00',moneda:'GTQ',identidadMigracion:'CXCA:C001|HIST-ANT-1000'})).id;await c.commit();}finally{c.release();}
    const ant=await registrarAnticipoLab(actor,10,{clienteId:20,fecha:'2026-12-10',monto:'500.00',referencia:'ANT-MIG-500',clave:'anticipo-migrado-500',moneda:'GTQ',cuentaBancariaId:1});
    const e={anticipoId:ant.id,abiertoId,fecha:'2026-12-10',monto:'300.00',clave:'aplicacion-migrada-300'};
    const intentos=await Promise.all(Array.from({length:4},()=>aplicarAnticipoAbiertoLab(actor,10,e)));expect(intentos.filter(x=>!x.repetida)).toHaveLength(1);const apl=intentos[0];
    expect((await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)?.disponible).toBe('200.00');
    const cx=await getPool().getConnection();try{await cx.beginTransaction();const cartera=await consultarCxcAbiertosTx(cx,1,a,'2026-12-31',20);expect(cartera.documentos.find(x=>x.id===abiertoId)?.saldo).toBe('700.00');const estado=await estadoCuentaLab(cx,1,10,20,'GTQ');expect(estado.documentosMigrados.find(x=>x.id===abiertoId)?.saldo).toBe('700.00');expect(estado.anticipos.find(x=>x.id===ant.id)?.disponible).toBe('200.00');expect(estado.aplicacionesAnticipoMigradas.some(x=>Number(x.id)===apl.id)).toBe(true);const libro=new ExcelJS.Workbook();await libro.xlsx.load(await estadoCuentaAExcel(estado,20,'GTQ') as never);expect(libro.getWorksheet('Documentos migrados')?.rowCount).toBeGreaterThan(1);expect(libro.getWorksheet('Anticipos migrados')?.rowCount).toBeGreaterThan(1);await expect(reversarCxcAbiertoTx(cx,1,a,'u91',abiertoId,'Reversion de prueba')).rejects.toMatchObject({codigo:'DOCUMENTO_EN_USO'});await cx.rollback();}finally{cx.release();}
    const cVencido=await getPool().getConnection();try{await cVencido.beginTransaction();const vencido=(await consultarCxcAbiertosTx(cVencido,1,a,'2027-01-10',20)).documentos.find(x=>x.id===abiertoId);expect(vencido?.saldo).toBe('700.00');expect(vencido?.diasVencidos).toBe(10);await cVencido.rollback();}finally{cVencido.release();}
    await expect(reversarAnticipoIntegradoLab(actor,10,ant.id,'Reversion sintetica')).rejects.toMatchObject({codigo:'ANTICIPO_EN_USO'});
    await expect(reservarDevolucionLab(actor,10,{anticipoId:ant.id,fecha:'2026-12-10',monto:'200.01',referencia:'EXCESO-MIG',cuentaBancariaId:1,clave:'reserva-exceso-migrado'})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
    await expect(cobrarAbiertoLab(actor,10,{abiertoId,fecha:'2026-12-10',monto:'700.01',referencia:'EXCESO-MIG',cuentaBancariaId:1,clave:'cobro-exceso-migrado'})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
    const [eventos]=await rows("SELECT id FROM cont_eventos WHERE origen_tipo='CXC_ANTICIPO_MIGRADO' AND origen_id=? AND reverso_de_id IS NULL",[apl.id]);expect(eventos).toBeTruthy();
    const mayor=await rows("SELECT cc.codigo,SUM(d.debe-d.haber) saldo FROM cont_eventos ev JOIN cont_asiento_detalle d ON d.asiento_id=ev.asiento_id JOIN cont_cuentas cc ON cc.id=d.cuenta_id WHERE ev.id=? GROUP BY cc.codigo ORDER BY cc.codigo",[eventos.id]);expect(mayor.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1103','-300.00'],['2201','300.00']]);
    const [n]=await rows("SELECT COUNT(*) n FROM tes_ingresos_lab WHERE origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=?",[ant.id]);expect(Number(n.n)).toBe(1);
    await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');try{await expect(reversarAnticipoAbiertoLab(actor,10,apl.id,'Reversion sintetica')).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
    expect((await reversarAnticipoAbiertoLab(actor,10,apl.id,'Reversion sintetica')).repetida).toBe(false);expect((await reversarAnticipoAbiertoLab(actor,10,apl.id,'Reversion sintetica')).repetida).toBe(true);
    expect((await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)?.disponible).toBe('500.00');
    const c2=await getPool().getConnection();try{await c2.beginTransaction();const cartera=await consultarCxcAbiertosTx(c2,1,a,'2026-12-31',20);expect(cartera.documentos.find(x=>x.id===abiertoId)?.saldo).toBe('1000.00');await c2.commit();}finally{c2.release();}
  });

  it('rechaza aplicación y reserva de anticipo sin ingreso acreditado',async()=>{
    const ant=await registrarAnticipoLab(actor,10,{clienteId:20,fecha:'2026-12-10',monto:'100.00',referencia:'ANT-SIN-EVIDENCIA',clave:'anticipo-sin-evidencia',moneda:'GTQ'});
    await expect(aplicarAnticipoLab(actor,10,{anticipoId:ant.id,facturaId:109,fecha:'2026-12-10',monto:'10.00',clave:'aplicar-sin-evidencia'})).rejects.toMatchObject({codigo:'ANTICIPO_NO_ACREDITADO'});
    await expect(reservarDevolucionLab(actor,10,{anticipoId:ant.id,fecha:'2026-12-10',monto:'10.00',referencia:'SIN-EVIDENCIA',cuentaBancariaId:1,clave:'reservar-sin-evidencia'})).rejects.toMatchObject({codigo:'ANTICIPO_NO_ACREDITADO'});
    const [fila]=await rows('SELECT (SELECT COUNT(*) FROM fact_anticipo_aplicacion_lab WHERE anticipo_id=?) aplicaciones,(SELECT COUNT(*) FROM fact_anticipo_devolucion_lab WHERE anticipo_id=?) reservas',[ant.id,ant.id]);expect(Number(fila.aplicaciones)).toBe(0);expect(Number(fila.reservas)).toBe(0);
    expect((await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)?.disponible).toBe('0.00');
  });

  it('HTTP real autentica, verifica B1 y persiste la aplicacion migrada',async()=>{
    await admin.query("ALTER TABLE empresas ADD COLUMN codigo VARCHAR(20) DEFAULT 'QA',ADD COLUMN nombre VARCHAR(100) DEFAULT 'Empresa sintetica',ADD COLUMN slug VARCHAR(40) DEFAULT 'qa',ADD COLUMN logo_url VARCHAR(200) NULL,ADD COLUMN activa TINYINT DEFAULT 1,ADD COLUMN modulos_json TEXT NULL; UPDATE empresas SET modulos_json='[\"contabilidad\"]' WHERE id=1; ALTER TABLE usuarios ADD COLUMN rol_global VARCHAR(40) DEFAULT 'Contabilidad',ADD COLUMN acceso_todas_empresas TINYINT DEFAULT 0; ALTER TABLE usuario_modulo ADD COLUMN puede_crear INT DEFAULT 0,ADD COLUMN puede_eliminar INT DEFAULT 0; INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_editar) VALUES(91,NULL,'cxc_cuentas',1,1)");
    const a={entidadId:10,usuarioId:91,admin:false},c=await getPool().getConnection();let abiertoId=0;
    try{await c.beginTransaction();abiertoId=(await promoverCxcAbiertoTx(c,1,a,'u91',{clienteCodigo:'C001',documento:'HIST-HTTP-1000',fecha:'2026-12-01',vencimiento:'2026-12-31',saldo:'1000.00',moneda:'GTQ',identidadMigracion:'CXCA:C001|HIST-HTTP-1000'})).id;await c.commit();}finally{c.release();}
    const ant=await registrarAnticipoLab(actor,10,{clienteId:20,fecha:'2026-12-10',monto:'500.00',referencia:'ANT-HTTP-500',clave:'anticipo-http-migrado',moneda:'GTQ',cuentaBancariaId:1});
    const secret=randomBytes(32).toString('hex'),servidor=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3164'],{env:{...process.env,AUTH_SECRET:secret,NEXT_TELEMETRY_DISABLED:'1',MIL_CXC_CUOTAS_LAB:'si',MIL_CXC_CHEQUES_LAB:'si'},stdio:'ignore'}),base='http://127.0.0.1:3164';
    try{
      let listo=false;for(let i=0;i<100;i++){if(servidor.exitCode!==null)throw Error('Next termino antes de iniciar');try{const r=await fetch(base+'/login');if(r.status<500){listo=true;break;}}catch{/* servidor iniciando */}await new Promise(resolve=>setTimeout(resolve,500));}expect(listo).toBe(true);
      const ahora=Math.floor(Date.now()/1000),token=await new SignJWT({id:91,username:'u91',rol:'Contabilidad',accesoTodas:false,empresaId:1,empresaSlug:'qa',empresaNombre:'Empresa sintetica',sessionId:randomUUID(),authAt:ahora,lastActivityAt:ahora}).setProtectedHeader({alg:'HS256'}).setIssuedAt(ahora).setExpirationTime(ahora+3600).sign(new TextEncoder().encode(secret));
      const ruta='/api/empresas/qa/contabilidad/cxc/abiertos-lab',headers={'Content-Type':'application/json',Cookie:`sitsa_session=${token}`},entrada={accion:'aplicar_anticipo',anticipoId:ant.id,abiertoId,fecha:'2026-12-10',monto:'300.00',clave:'aplicacion-http-migrada'};
      const [historico]=await rows("SELECT id FROM fact_anticipo_lab WHERE referencia='ANT-SIN-EVIDENCIA'");
      const intentoHistorico=await fetch(base+ruta+'?entidad=10',{method:'POST',headers,body:JSON.stringify({...entrada,anticipoId:Number(historico.id),clave:'aplicacion-historico-http'})});expect(intentoHistorico.status).toBe(409);
      const reservaHistorica=await fetch(base+'/api/empresas/qa/contabilidad/cxc/devoluciones-lab?entidad=10',{method:'POST',headers,body:JSON.stringify({accion:'reservar',anticipoId:Number(historico.id),fecha:'2026-12-10',monto:'10.00',referencia:'HIST-HTTP',cuentaBancariaId:1,beneficiarioNombre:'Cliente QA',clave:'reserva-historico-http'})});expect(reservaHistorica.status).toBe(409);expect(((await reservaHistorica.json()) as {codigo:string}).codigo).toBe('ANTICIPO_NO_ACREDITADO');
      expect((await fetch(base+ruta+'?entidad=10&corte=2026-12-31')).status).toBe(401);
      const invalida=await fetch(base+ruta+'?entidad=10',{method:'POST',headers,body:JSON.stringify({...entrada,monto:'-1'})});expect(invalida.status).toBe(400);
      const ajena=await fetch(base+ruta+'?entidad=11',{method:'POST',headers,body:JSON.stringify(entrada)});expect(ajena.status).toBe(409);expect((await ajena.json() as {codigo:string}).codigo).toBe('ANTICIPO_NO_INTEGRADO');
      await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
      try{const denegada=await fetch(base+ruta+'?entidad=10',{method:'POST',headers,body:JSON.stringify(entrada)});expect(denegada.status).toBe(403);}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
      const creada=await fetch(base+ruta+'?entidad=10',{method:'POST',headers,body:JSON.stringify(entrada)});expect(creada.status).toBe(201);const resultado=await creada.json() as {id:number};
      const repetida=await fetch(base+ruta+'?entidad=10',{method:'POST',headers,body:JSON.stringify(entrada)});expect(repetida.status).toBe(200);
      const [persistido]=await rows('SELECT monto,reversado_en FROM cxc_abierto_anticipo_lab WHERE id=?',[resultado.id]);expect(String(persistido.monto)).toBe('300.00');expect(persistido.reversado_en).toBeNull();
      const respuesta=await fetch(base+ruta+'?entidad=10&corte=2026-12-31&clienteId=20',{headers});expect(respuesta.status).toBe(200);const cartera=await respuesta.json() as {documentos:{id:number;saldo:string}[]};expect(cartera.documentos.find(x=>x.id===abiertoId)?.saldo).toBe('700.00');
      const rev=await fetch(base+ruta+'?entidad=10',{method:'PATCH',headers,body:JSON.stringify({accion:'reversar_anticipo',id:resultado.id,motivo:'Reversion HTTP sintetica'})});expect(rev.status).toBe(200);expect((await rows('SELECT reversado_en FROM cxc_abierto_anticipo_lab WHERE id=?',[resultado.id]))[0].reversado_en).toBeTruthy();
      // Dos procedencias para el mismo cliente, con escritores financieros reales.
      await admin.query("INSERT INTO clientes(id,empresa_id,nombre,codigo,estado) VALUES(21,1,'Cliente cartera unificada','C002','Activo'); INSERT INTO cont_mig_preparados_lab(empresa_id,entidad_id,clase,clave,promovido) VALUES(1,10,'CLIENTE','C002',1); INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(113,1,10,21,'Emitida',1000,'GTQ','F-UNIFICADA'); INSERT INTO fact_notas_lab(id,empresa_id,entidad_id,factura_id,tipo,monto,moneda,motivo,estado,clave_idempotencia,huella,autorizacion,serie,numero,fecha_certificacion,creado_por) VALUES(208,1,10,113,'NOTA_CREDITO',200,'GTQ','Nota sintetica','CERTIFICADA','nota-unificada-208',REPEAT('b',64),'AUT-208','S','208',NOW(),91); INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(312,1,10,208,113,'APLICAR_NC_CXC',200)");
      const cobroUnificado=await registrarCobro(actor,10,{clienteId:21,fechaCobro:'2026-12-10',referencia:'COBRO-UNIFICADO',claveIdempotencia:'cobro-unificado-113',cuentaBancariaId:1,aplicaciones:[{facturaId:113,monto:'250.00'}]});
      const [eventosAntesNota]=await rows('SELECT COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=10');
      await aplicarEfectoNotaLab(1,a,312);
      const [eventosDespuesNota]=await rows('SELECT COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=10');expect(Number(eventosDespuesNota.n)).toBe(Number(eventosAntesNota.n));
      const conexionUnificada=await getPool().getConnection();let migradoUnificado=0;
      try{await conexionUnificada.beginTransaction();migradoUnificado=(await promoverCxcAbiertoTx(conexionUnificada,1,a,'u91',{clienteCodigo:'C002',documento:'HIST-UNIFICADO',fecha:'2026-12-01',vencimiento:'2026-12-31',saldo:'1000.00',moneda:'GTQ',identidadMigracion:'CXCA:C002|HIST-UNIFICADO'})).id;await conexionUnificada.commit();}finally{conexionUnificada.release();}
      const anticipoUnificado=await registrarAnticipoLab(actor,10,{clienteId:21,fecha:'2026-12-10',monto:'500.00',referencia:'ANT-UNIFICADO',clave:'anticipo-unificado',moneda:'GTQ',cuentaBancariaId:1});
      const aplicacionUnificada=await aplicarAnticipoAbiertoLab(actor,10,{anticipoId:anticipoUnificado.id,abiertoId:migradoUnificado,fecha:'2026-12-10',monto:'300.00',clave:'aplicacion-unificada'});
      // La nota solo afecta al auxiliar; el Mayor todavía no tiene regla contable aprobada.
      const lectura=await getPool().getConnection();try{
        await lectura.beginTransaction();const estado=await estadoCuentaLab(lectura,1,10,21,'GTQ');
        expect(estado.facturas.find(x=>x.id===113)?.saldo).toBe('550.00');expect(estado.documentosMigrados.find(x=>x.id===migradoUnificado)?.saldo).toBe('700.00');expect(estado.anticipos.find(x=>x.id===anticipoUnificado.id)?.disponible).toBe('200.00');
        const abiertos=await consultarCxcAbiertosTx(lectura,1,a,'2026-12-31',21);expect(abiertos.documentos.find(x=>x.id===migradoUnificado)?.saldo).toBe('700.00');await lectura.commit();
      }finally{lectura.release();}
      expect((await facturasPendientesCliente(1,10,21)).find(x=>x.facturaId===113)?.saldo).toBe('550.00');
      expect((await listarAntiguedadCxc(1,{entidad:10,clienteId:21,moneda:'GTQ'},'2026-12-31')).filas.find(x=>x.facturaId===113)?.saldoPendiente).toBe('550.00');
      const [eventoCobroUnificado]=await rows("SELECT evento_id FROM tes_ingresos_lab WHERE empresa_id=1 AND entidad_id=10 AND origen_tipo='CXC_COBRO' AND origen_id=?",[cobroUnificado.cobro.id]);
      const [eventoAplicacionUnificada]=await rows("SELECT id FROM cont_eventos WHERE empresa_id=1 AND entidad_id=10 AND origen_tipo='CXC_ANTICIPO_MIGRADO' AND origen_id=?",[aplicacionUnificada.id]);
      const mayorUnificado=await rows("SELECT cc.codigo,SUM(d.debe-d.haber) saldo FROM cont_eventos e JOIN cont_asiento_detalle d ON d.asiento_id=e.asiento_id JOIN cont_cuentas cc ON cc.id=d.cuenta_id WHERE e.id IN (?,?) GROUP BY cc.codigo ORDER BY cc.codigo",[eventoCobroUnificado.evento_id,eventoAplicacionUnificada.id]);
      expect(mayorUnificado.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','250.00'],['1103','-550.00'],['2201','300.00']]);
      expect((await rows("SELECT COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=10 AND origen_id=312 AND origen_tipo='CXC_EFECTO_NOTA'"))[0].n).toBe(0);
      const exposicionUrl=base+'/api/empresas/qa/contabilidad/cxc/limites-lab?entidad=10&clienteId=21&moneda=GTQ&exposicion=1';
      const exposicionHttp=await fetch(exposicionUrl,{headers});expect(exposicionHttp.status).toBe(200);expect(await exposicionHttp.json()).toMatchObject({facturas:'550.00',documentosMigrados:'700.00',exposicion:'1250.00',politica:null,disponible:null});
      const urlUnificada=base+'/api/empresas/qa/contabilidad/cxc/cartera-unificada-lab?entidad=10&clienteId=21&moneda=GTQ';
      expect((await fetch(urlUnificada)).status).toBe(401);
      const respuestaUnificada=await fetch(urlUnificada,{headers});expect(respuestaUnificada.status).toBe(200);
      const unificada=await respuestaUnificada.json() as {filas:{origen:string;documento:string;saldo:string;cobrado:string;anticipo:string;notas:string;vencimiento:string|null}[];totalesCliente:{saldo:string}[]};
      expect(unificada.filas).toHaveLength(2);expect(unificada.filas.find(x=>x.origen==='NOVALVION')).toMatchObject({saldo:'550.00',cobrado:'250.00',notas:'-200.00',vencimiento:null});expect(unificada.filas.find(x=>x.origen==='MILENIUM')).toMatchObject({saldo:'700.00',anticipo:'300.00'});expect(unificada.totalesCliente[0].saldo).toBe('1250.00');
      const soloMigrados=await fetch(urlUnificada+'&origen=MILENIUM',{headers});expect(soloMigrados.status).toBe(200);expect(((await soloMigrados.json()) as {filas:{origen:string}[]}).filas.map(x=>x.origen)).toEqual(['MILENIUM']);
      const sinFecha=await fetch(urlUnificada+'&vencimiento=SIN_VENCIMIENTO',{headers});expect(((await sinFecha.json()) as {filas:{origen:string}[]}).filas.map(x=>x.origen)).toEqual(['NOVALVION']);
      const otroLibro=await fetch(urlUnificada.replace('entidad=10','entidad=11'),{headers});expect(otroLibro.status).toBe(200);expect(((await otroLibro.json()) as {filas:unknown[]}).filas).toHaveLength(0);
      await admin.query('UPDATE cont_fiscal_asignaciones SET puede_consultar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');try{expect((await fetch(urlUnificada,{headers})).status).toBe(403);}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET puede_consultar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
      const exportada=await fetch(urlUnificada+'&formato=xlsx',{headers});expect(exportada.status).toBe(200);const libroUnificado=new ExcelJS.Workbook();await libroUnificado.xlsx.load(await exportada.arrayBuffer() as never);const hojaUnificada=libroUnificado.getWorksheet('Cartera')!;expect(hojaUnificada.getRows(4,2)!.map(x=>x.getCell(16).value).sort()).toEqual([550,700]);expect(libroUnificado.getWorksheet('Totales')!.getColumn(5).values).toContain(1250);
      const [evidenciaUnificada]=await rows("SELECT (SELECT COUNT(*) FROM fact_cobro_aplicaciones WHERE factura_id=113 AND monto=250) cobro,(SELECT COUNT(*) FROM cxc_efectos_nota_lab WHERE efecto_id=312) nota,(SELECT COUNT(*) FROM cxc_abierto_anticipo_lab WHERE abierto_id=? AND monto=300 AND reversado_en IS NULL) anticipo",[migradoUnificado]);expect([Number(evidenciaUnificada.cobro),Number(evidenciaUnificada.nota),Number(evidenciaUnificada.anticipo)]).toEqual([1,1,1]);
      if(!process.env.PLAYWRIGHT_MODULE)throw Error('Falta Playwright para el recorrido financiero.');
      const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
      const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
      try{
        const context=await browser.newContext();await context.addCookies([{name:'sitsa_session',value:token,url:base,httpOnly:true,sameSite:'Lax'}]);const page=await context.newPage();
        await page.goto(base+'/e/qa/contabilidad/cxc');await page.getByLabel('Entidad',{exact:true}).selectOption('10');await page.getByRole('button',{name:'Documentos migrados',exact:true}).click();
        await page.getByLabel('Fecha de corte').fill('2026-12-31');await page.getByRole('button',{name:'Consultar',exact:true}).click();
        const fila=page.locator('tr').filter({hasText:'HIST-HTTP-1000'});await fila.getByRole('button',{name:'Seleccionar'}).click();
        const lista=page.locator('label').filter({hasText:'Anticipo disponible'}).locator('select');await lista.locator('option').filter({hasText:'ANT-HTTP-500'}).waitFor({state:'attached'});await lista.selectOption(String(ant.id));
        await page.getByLabel('Fecha',{exact:true}).fill('2026-12-10');await page.getByLabel('Monto',{exact:true}).fill('300.00');
        const recargaMigrados=page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/abiertos-lab?')&&r.url().includes('corte=')&&r.request().method()==='GET');
        const [respuestaUI]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/abiertos-lab?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Aplicar anticipo',exact:true}).click()]);expect(respuestaUI.status()).toBe(201);await recargaMigrados;
        const [persistenciaUI]=await rows("SELECT COUNT(*) n FROM cxc_abierto_anticipo_lab WHERE abierto_id=? AND anticipo_id=? AND reversado_en IS NULL",[abiertoId,ant.id]);expect(Number(persistenciaUI.n)).toBe(1);
        const opcionesHTTP=await fetch(base+ruta+'?entidad=10&opciones=1&clienteId=20',{headers});expect(opcionesHTTP.status).toBe(200);const opciones=await opcionesHTTP.json() as {cuentas:{id:number;moneda:string}[]};expect(opciones.cuentas).toContainEqual(expect.objectContaining({id:1,moneda:'GTQ'}));
        await page.getByRole('status').filter({hasText:'Saldos actuales'}).waitFor();const cargaOpciones=page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/abiertos-lab?')&&r.url().includes('opciones=1')&&r.request().method()==='GET');await page.locator('tr').filter({hasText:'HIST-HTTP-1000'}).filter({hasText:'700.00'}).getByRole('button',{name:'Seleccionar'}).click();expect((await cargaOpciones).status()).toBe(200);
        const cuentaUI=page.locator('label').filter({hasText:'Cuenta bancaria'}).locator('select');await cuentaUI.selectOption({label:'Banco QA — QA (GTQ)'});
        await page.getByLabel('Monto',{exact:true}).fill('200.00');await page.getByLabel('Referencia bancaria',{exact:true}).fill('COBRO-HIST-UI');
        const [cobroUI]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/abiertos-lab?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Cobrar',exact:true}).click()]);expect(cobroUI.status()).toBe(201);
        const [cobroPersistido]=await rows("SELECT a.monto, c.id cobro_id, i.id ingreso_id FROM cxc_abierto_cobro_lab a JOIN fact_cobros c ON c.id=a.cobro_id AND c.empresa_id=a.empresa_id JOIN tes_ingresos_lab i ON i.origen_id=c.id AND i.empresa_id=c.empresa_id AND i.origen_tipo='CXC_COBRO' WHERE a.abierto_id=? AND c.referencia='COBRO-HIST-UI'",[abiertoId]);expect(String(cobroPersistido.monto)).toBe('200.00');expect(cobroPersistido.ingreso_id).toBeTruthy();
        const saldoUI=await fetch(base+ruta+'?entidad=10&corte=2026-12-31&clienteId=20',{headers});expect(((await saldoUI.json()) as {documentos:{id:number;saldo:string}[]}).documentos.find(x=>x.id===abiertoId)?.saldo).toBe('500.00');
        await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(111,1,10,20,'Emitida',1000,'GTQ','F-111'); INSERT INTO fact_notas_lab(id,empresa_id,entidad_id,factura_id,tipo,monto,moneda,motivo,estado,clave_idempotencia,huella,autorizacion,serie,numero,fecha_certificacion,creado_por) VALUES(207,1,10,111,'NOTA_CREDITO',200,'GTQ','Nota UI sintetica','CERTIFICADA','nota-ui-207',REPEAT('a',64),'AUT-207','S','207',NOW(),91); INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(310,1,10,207,111,'APLICAR_NC_CXC',200)");
        await page.getByRole('button',{name:'Notas de cartera',exact:true}).click();await page.getByRole('button',{name:'Consultar efectos'}).click();
        const nota=page.locator('tr').filter({hasText:'APLICAR_NC_CXC'}).filter({hasText:'207'});await nota.getByRole('button',{name:'Aplicar a cartera'}).click();
        await page.getByRole('status').filter({hasText:'saldo actual 800.00'}).waitFor();
        expect(Number((await rows('SELECT COUNT(*) n FROM cxc_efectos_nota_lab WHERE efecto_id=310'))[0].n)).toBe(1);
        await admin.query("UPDATE fact_notas_lab SET estado='ANULADA',anulado_en=NOW(),anulado_por=91,motivo_anulacion='Reversion UI sintetica' WHERE id=207; INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(311,1,10,207,111,'REVERTIR_NC_CXC',200)");
        await page.getByRole('button',{name:'Consultar efectos'}).click();const reversion=page.locator('tr').filter({hasText:'REVERTIR_NC_CXC'}).filter({hasText:'207'});await reversion.getByRole('button',{name:'Aplicar a cartera'}).click();
        await page.getByRole('status').filter({hasText:'saldo actual 1000.00'}).waitFor();expect(Number((await rows('SELECT COUNT(*) n FROM cxc_efectos_nota_lab WHERE efecto_id=311'))[0].n)).toBe(1);
        await page.getByRole('button',{name:'Devoluciones',exact:true}).click();await page.getByText('Buscar por identificador interno (avanzado)').click();await page.getByLabel('Cliente (ID)').fill('20');await page.getByRole('button',{name:'Cargar cuentas y anticipos'}).click();
        const seleccionAnt=page.locator('label').filter({hasText:'Anticipo'}).locator('select');await seleccionAnt.selectOption(String(ant.id));
        await page.locator('label').filter({hasText:'Cuenta bancaria'}).locator('select').selectOption({label:'Banco QA — QA (GTQ)'});await page.getByLabel('Fecha',{exact:true}).fill('2026-12-10');await page.getByLabel('Monto',{exact:true}).fill('100.00');await page.getByLabel('Referencia bancaria').fill('DEV-UI-100');await page.getByLabel('Beneficiario').fill('Cliente sintetico');
        const [respuestaReserva]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string;postData:()=>string|null}})=>r.url().includes('/devoluciones-lab?')&&r.request().method()==='POST'&&!String(r.request().postData()).includes('sincronizar_pendientes')),page.getByRole('button',{name:'Reservar y preparar'}).click()]);expect(respuestaReserva.status()).toBe(201);
        const [reservaUI]=await rows("SELECT d.id,d.estado,o.desembolso_id FROM fact_anticipo_devolucion_lab d JOIN tes_desembolso_origen_lab o ON o.empresa_id=d.empresa_id AND o.entidad_id=d.entidad_id AND o.origen_tipo='CXC_DEVOLUCION_ANTICIPO' AND o.origen_id=d.id WHERE d.anticipo_id=? AND d.referencia='DEV-UI-100'",[ant.id]);expect(reservaUI.estado).toBe('RESERVADA');expect(reservaUI.desembolso_id).toBeTruthy();
        const filaDevolucion=page.locator('tr').filter({hasText:'DEV-UI-100'});const [denegadaUI]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string;postData:()=>string|null}})=>r.url().includes('/devoluciones-lab?')&&r.request().method()==='POST'&&!String(r.request().postData()).includes('sincronizar_pendientes')),filaDevolucion.getByRole('button',{name:'Autorizar'}).click()]);expect(denegadaUI.status()).toBe(403);
        await page.getByLabel('Motivo de anulación o reversión').fill('Cancelacion UI sintetica');const [canceladaUI]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string;postData:()=>string|null}})=>r.url().includes('/devoluciones-lab?')&&r.request().method()==='POST'&&!String(r.request().postData()).includes('sincronizar_pendientes')),filaDevolucion.getByRole('button',{name:'Anular / revertir'}).click()]);expect(canceladaUI.status()).toBe(200);
        expect((await rows('SELECT estado FROM fact_anticipo_devolucion_lab WHERE id=?',[reservaUI.id]))[0].estado).toBe('CANCELADA');expect((await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)?.disponible).toBe('200.00');expect((await rows("SELECT estado FROM tes_ingresos_lab WHERE empresa_id=1 AND entidad_id=10 AND origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=?",[ant.id]))[0].estado).toBe('REGISTRADO');
        await admin.query("INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_editar) VALUES(91,NULL,'tes_conciliacion',1,1)");
        const devUrl=base+'/api/empresas/qa/contabilidad/cxc/devoluciones-lab?entidad=10';
        const crearDev=await fetch(devUrl,{method:'POST',headers,body:JSON.stringify({accion:'reservar',anticipoId:ant.id,fecha:'2026-12-10',monto:'100.00',referencia:'DEV-COMPLETA-UI',cuentaBancariaId:1,beneficiarioNombre:'Cliente sintetico',clave:'devolucion-completa-ui'})});expect(crearDev.status).toBe(201);const dev=await crearDev.json() as {id:number};
        const token92=await new SignJWT({id:92,username:'u92',rol:'Contabilidad',accesoTodas:false,empresaId:1,empresaSlug:'qa',empresaNombre:'Empresa sintetica',sessionId:randomUUID(),authAt:ahora,lastActivityAt:ahora}).setProtectedHeader({alg:'HS256'}).setIssuedAt(ahora).setExpirationTime(ahora+3600).sign(new TextEncoder().encode(secret));
        const autorizada=await fetch(devUrl,{method:'POST',headers:{...headers,Cookie:`sitsa_session=${token92}`},body:JSON.stringify({accion:'autorizar',id:dev.id})});expect(autorizada.status).toBe(200);
        await page.getByRole('button',{name:'Consultar devoluciones'}).click();const filaCompleta=page.locator('tr').filter({hasText:'DEV-COMPLETA-UI'});
        const [emitida]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string;postData:()=>string|null}})=>r.url().includes('/devoluciones-lab?')&&r.request().method()==='POST'&&!String(r.request().postData()).includes('sincronizar_pendientes')),filaCompleta.getByRole('button',{name:'Emitir'}).click()]);expect(emitida.status()).toBe(200);const eventoEmision=await emitida.json() as {emision:{eventoId:number}};
        const tes=base+'/api/empresas/qa/contabilidad/tesoreria',extracto=await fetch(tes+'/extractos?entidad=10',{method:'POST',headers,body:JSON.stringify({cuentaBancariaId:1,saldoInicial:'500.00',saldoFinal:'400.00',csv:'fecha,descripcion,referencia,monto\n2026-12-10,Devolucion,DEV-COMPLETA-UI,-100.00'})});expect(extracto.status).toBe(201);const ext=await extracto.json() as {extracto:{id:number}};
        const conciliacion=await fetch(`${tes}/extractos/${ext.extracto.id}/conciliar-auto?entidad=10`,{method:'POST',headers,body:'{}'});expect(conciliacion.status).toBe(200);expect(((await conciliacion.json()) as {resultado:{conciliadas:number}}).resultado.conciliadas).toBe(1);
        const [sync]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string;postData:()=>string|null}})=>r.url().includes('/devoluciones-lab?')&&r.request().method()==='POST'&&!String(r.request().postData()).includes('sincronizar_pendientes')),filaCompleta.getByRole('button',{name:'Sincronizar'}).click()]);expect(sync.status()).toBe(200);const liquidacion=await sync.json() as {estado:string;desembolso:{liquidacion:{conciliacionId:number}}};expect(liquidacion.estado).toBe('LIQUIDADA');
        expect((await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)?.disponible).toBe('100.00');
        const [eIngreso]=await rows("SELECT evento_id FROM tes_ingresos_lab WHERE origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=?",[ant.id]);
        const [eAplicacion]=await rows("SELECT e.id FROM cont_eventos e JOIN cxc_abierto_anticipo_lab a ON a.id=e.origen_id WHERE e.origen_tipo='CXC_ANTICIPO_MIGRADO' AND a.abierto_id=? AND a.reversado_en IS NULL",[abiertoId]);
        const [eLiquidacion]=await rows("SELECT id FROM cont_eventos WHERE origen_tipo='TES_CONCILIACION' AND origen_id=? AND tipo_evento=?",[liquidacion.desembolso.liquidacion.conciliacionId,TIPO_LIQUIDADO]);
        const mayorDev=await rows('SELECT cc.codigo,SUM(d.debe-d.haber) saldo FROM cont_eventos e JOIN cont_asiento_detalle d ON d.asiento_id=e.asiento_id JOIN cont_cuentas cc ON cc.id=d.cuenta_id WHERE e.id IN (?,?,?,?) GROUP BY cc.codigo ORDER BY cc.codigo',[eIngreso.evento_id,eAplicacion.id,eventoEmision.emision.eventoId,eLiquidacion.id]);expect(mayorDev.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','400.00'],['1103','-300.00'],['1109','0.00'],['2201','-100.00']]);
        const desconciliar=await fetch(`${tes}/conciliaciones/${liquidacion.desembolso.liquidacion.conciliacionId}/deshacer?entidad=10`,{method:'POST',headers,body:JSON.stringify({motivo:'Desconciliacion UI sintetica'})});expect(desconciliar.status).toBe(200);
        const [resync]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string;postData:()=>string|null}})=>r.url().includes('/devoluciones-lab?')&&r.request().method()==='POST'&&!String(r.request().postData()).includes('sincronizar_pendientes')),filaCompleta.getByRole('button',{name:'Sincronizar'}).click()]);expect(((await resync.json()) as {estado:string}).estado).toBe('EMITIDA');expect((await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)?.disponible).toBe('100.00');
        await page.getByLabel('Motivo de anulación o reversión').fill('Reversion UI sintetica');const [revDev]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string;postData:()=>string|null}})=>r.url().includes('/devoluciones-lab?')&&r.request().method()==='POST'&&!String(r.request().postData()).includes('sincronizar_pendientes')),filaCompleta.getByRole('button',{name:'Anular / revertir'}).click()]);expect(((await revDev.json()) as {estado:string}).estado).toBe('REVERTIDA');
        expect((await listarAnticiposLab(actor,10)).find(x=>x.id===ant.id)?.disponible).toBe('200.00');expect((await rows("SELECT estado FROM tes_ingresos_lab WHERE origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=?",[ant.id]))[0].estado).toBe('REGISTRADO');
        expect((await rows('SELECT estado FROM fact_anticipo_devolucion_historial_lab WHERE devolucion_id=? ORDER BY version',[dev.id])).map(x=>x.estado)).toEqual(['RESERVADA','EMITIDA','LIQUIDADA','EMITIDA','REVERTIDA']);
        const estadoDev=await getPool().getConnection();try{const e=await estadoCuentaLab(estadoDev,1,10,20,'GTQ');expect(e.anticipos.find(x=>x.id===ant.id)?.disponible).toBe('200.00');expect(e.reservas.find(x=>Number(x.id)===dev.id)?.estado).toBe('REVERTIDA');}finally{estadoDev.release();}
        await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(112,1,10,20,'Emitida',1000,'GTQ','F-112')");
        await page.getByRole('button',{name:'Cobros a varias facturas'}).click();await page.getByLabel('Cliente del cobro').selectOption('20');
        await page.getByLabel('Fecha del cobro').fill('2026-12-10');await page.getByLabel('Monto a aplicar a F-112').fill('250.00');
        await page.locator('label').filter({hasText:'Cuenta bancaria'}).locator('select').selectOption({label:'Banco QA - QA (GTQ)'});await page.getByPlaceholder('Referencia / boleta').fill('COBRO-FACT-UI');
        const [cobroFactura]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/cobros-aplicados?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Registrar cobro',exact:true}).click()]);expect(cobroFactura.status()).toBe(201);
        const cobroBody=cobroFactura.request().postDataJSON(),cobroCreado=await cobroFactura.json() as {cobro:{id:number}};
        const retryCobro=await fetch(base+'/api/empresas/qa/contabilidad/cxc/cobros-aplicados?entidad=10',{method:'POST',headers,body:JSON.stringify(cobroBody)});expect(retryCobro.status).toBe(200);expect(((await retryCobro.json()) as {repetido:boolean}).repetido).toBe(true);
        const [ingresoCobro]=await rows("SELECT id,evento_id,estado FROM tes_ingresos_lab WHERE empresa_id=1 AND entidad_id=10 AND origen_tipo='CXC_COBRO' AND origen_id=?",[cobroCreado.cobro.id]);expect(ingresoCobro.estado).toBe('REGISTRADO');
        expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===112)?.saldo).toBe('750.00');
        const ec=await getPool().getConnection();try{expect((await estadoCuentaLab(ec,1,10,20,'GTQ')).facturas.find(x=>x.id===112)?.saldo).toBe('750.00');}finally{ec.release();}
        const mayorCobro=await rows('SELECT cc.codigo,SUM(d.debe-d.haber) saldo FROM cont_eventos e JOIN cont_asiento_detalle d ON d.asiento_id=e.asiento_id JOIN cont_cuentas cc ON cc.id=d.cuenta_id WHERE e.id=? GROUP BY cc.codigo ORDER BY cc.codigo',[ingresoCobro.evento_id]);expect(mayorCobro.map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','250.00'],['1103','-250.00']]);
        const extractoCobro=await importarExtracto({empresaId:1,entidadId:10},{id:91},{cuentaBancariaId:1,saldoInicial:'0.00',saldoFinal:'250.00',csv:'fecha,descripcion,referencia,monto\n2026-12-10,Cobro,COBRO-FACT-UI,250.00'});
        expect((await conciliarIngresosAutomatico({empresaId:1,entidadId:10},{id:91},extractoCobro.id)).conciliadas).toBe(1);
        const anularUrl=`${base}/api/empresas/qa/contabilidad/cxc/cobros-aplicados/${cobroCreado.cobro.id}/anular?entidad=10`,bloqueada=await fetch(anularUrl,{method:'POST',headers,body:JSON.stringify({motivo:'Reversion UI sintetica'})});expect(bloqueada.status).toBe(409);
        const ingresoConciliado=(await historialConciliacionesIngreso({empresaId:1,entidadId:10},{ingresoId:Number(ingresoCobro.id)})).find(x=>x.activa);expect(ingresoConciliado).toBeTruthy();await deshacerConciliacionIngreso({empresaId:1,entidadId:10},{id:91},ingresoConciliado!.id,{motivo:'Desconciliacion UI sintetica'});
        const itemCobro=page.locator('li').filter({hasText:'COBRO-FACT-UI'});await itemCobro.getByRole('button',{name:'Anular cobro'}).click();await page.getByPlaceholder('Motivo de la anulación').fill('Reversion UI sintetica');
        const [revCobro]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/cobros-aplicados/')&&r.url().includes('/anular?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Confirmar anulación'}).click()]);expect(revCobro.status()).toBe(200);
        expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===112)?.saldo).toBe('1000.00');expect((await rows('SELECT estado FROM tes_ingresos_lab WHERE id=?',[ingresoCobro.id]))[0].estado).toBe('REVERTIDO');
        await admin.query(`INSERT INTO tes_cheques_recibidos_lab(id,empresa_id,entidad_id,tercero_nombre,tercero_ref,banco_emisor,numero_cheque,cuenta_emisora,monto,moneda,fecha_recepcion,fecha_cheque,posfechado,estado,cuenta_bancaria_id,fecha_consignacion,evidencia_acreditacion,solicitado_por,confirmado_por,acreditado_por,clave,huella,creado_por) VALUES (404,1,10,'Cliente sintético','CXC-CLIENTE:20','Banco','404','Cuenta',100,'GTQ','2026-12-01','2026-12-01',0,'ACREDITADO',1,'2026-12-02','Evidencia sintética',91,92,92,'cheque-ui-404000',REPEAT('d',64),91)`);
        await page.getByLabel('Monto a aplicar a F-112').fill('100.00');await page.getByLabel('Cheque recibido acreditado (ID opcional)').fill('404');await page.getByPlaceholder('Referencia / boleta').fill('CHEQUE-UI-404');
        const [chequeUI]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/cobros-aplicados?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Registrar cobro',exact:true}).click()]);expect(chequeUI.status()).toBe(201);
        const chequeCobro=await chequeUI.json() as {cobro:{id:number}};expect((await rows('SELECT cobro_ref FROM tes_cheques_recibidos_lab WHERE id=404'))[0].cobro_ref).toBe(`CXC-COBRO:${chequeCobro.cobro.id}`);
        const chequeItem=page.locator('li').filter({hasText:'CHEQUE-UI-404'});await chequeItem.getByRole('button',{name:'Anular cobro'}).click();await page.getByPlaceholder('Motivo de la anulación').fill('Reversión cheque UI sintético');
        const [revChequeUI]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/cobros-aplicados/')&&r.url().includes('/anular?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Confirmar anulación'}).click()]);expect(revChequeUI.status()).toBe(200);
        expect((await rows('SELECT cobro_ref FROM tes_cheques_recibidos_lab WHERE id=404'))[0].cobro_ref).toBeNull();
        await page.getByRole('button',{name:'Cartera unificada',exact:true}).click();await page.getByLabel('Cliente ID cartera').fill('21');await page.getByLabel('Moneda cartera').fill('GTQ');await page.getByRole('button',{name:'Consultar cartera'}).click();
        await page.locator('tr').filter({hasText:'F-UNIFICADA'}).filter({hasText:'550.00'}).waitFor();await page.locator('tr').filter({hasText:'HIST-UNIFICADO'}).filter({hasText:'700.00'}).waitFor();await page.getByText('Cliente #21 · GTQ 1250.00',{exact:true}).waitFor();
        await page.getByRole('link',{name:'Exportar cartera Excel'}).waitFor();await page.getByLabel('Origen cartera').selectOption('MILENIUM');expect(await page.getByRole('link',{name:'Exportar cartera Excel'}).count()).toBe(0);await page.getByRole('button',{name:'Consultar cartera'}).click();await page.locator('tr').filter({hasText:'HIST-UNIFICADO'}).waitFor();expect(await page.locator('tr').filter({hasText:'F-UNIFICADA'}).count()).toBe(0);
        await page.getByRole('button',{name:'Límites de crédito',exact:true}).click();await page.getByLabel('Cliente límite').fill('230');await page.getByRole('button',{name:'Consultar límites'}).click();await page.getByText('Factura #232 · BLOQUEAR',{exact:false}).waitFor();await page.getByText('Factura #231 · PERMITIR',{exact:false}).waitFor();
        await page.getByLabel('Cliente límite').fill('21');await page.getByRole('button',{name:'Consultar exposición'}).click();await page.getByText('Exposición actual: GTQ 1250.00',{exact:false}).waitFor();await page.getByLabel('Importe límite').fill('1000.00');
        const [limiteCreado]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/limites-lab?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Crear borrador'}).click()]);expect(limiteCreado.status()).toBe(201);const limiteNuevo=await limiteCreado.json() as {id:number};
        const lineaLimite=page.locator('li').filter({hasText:`#${limiteNuevo.id}`});await lineaLimite.getByRole('button',{name:'Solicitar aprobación'}).click();await lineaLimite.filter({hasText:'versión'}).filter({hasText:'SOLICITADA'}).waitFor();
        const limitesUrl=base+'/api/empresas/qa/contabilidad/cxc/limites-lab?entidad=10';const auto=await fetch(limitesUrl,{method:'POST',headers,body:JSON.stringify({operacion:'aprobar',id:limiteNuevo.id})});expect(auto.status).toBe(403);
        const aprobada=await fetch(limitesUrl,{method:'POST',headers:{...headers,Cookie:`sitsa_session=${token92}`},body:JSON.stringify({operacion:'aprobar',id:limiteNuevo.id})});expect(aprobada.status).toBe(200);expect((await rows('SELECT estado,aprobado_por FROM cxc_limite_politica_lab WHERE id=?',[limiteNuevo.id]))[0]).toMatchObject({estado:'APROBADA',aprobado_por:92});
        await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(302,1,10,20,'Emitida',1200,'GTQ','F302')");
        await page.getByRole('button',{name:'Planes de cuotas'}).click();await page.getByLabel('Factura de cuotas').fill('302');
        for(let i=1;i<=3;i++){if(i>1)await page.getByRole('button',{name:'Agregar cuota'}).click();await page.getByLabel(`Vencimiento cuota ${i}`).fill(`2027-0${i}-01`);await page.getByLabel(`Monto cuota ${i}`).fill('400.00');}
        const [planUI]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/cuotas-lab?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Crear plan'}).click()]);expect(planUI.status()).toBe(201);
        await page.getByText('Política: VENCIMIENTO · Total: 1200.00').waitFor();
        const vistaCuotas=await fetch(base+'/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=10&facturaId=302',{headers});const revision=(await vistaCuotas.json() as {revision:string}).revision;
        await admin.query(`INSERT INTO empresas(id,codigo,nombre,slug,modulos_json) VALUES(2,'QB','Empresa B','qb','["contabilidad"]'); INSERT INTO usuarios(id,username,activo) VALUES(93,'u93',1); INSERT INTO usuario_empresa VALUES(2,93); INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_editar) VALUES(93,NULL,'cxc_cuentas',1,1),(93,NULL,'cxc_cobros',1,1); INSERT INTO cont_entidades(id,empresa_id,codigo,nombre,activa) VALUES(12,2,'C','Libro C',1); INSERT INTO cont_control_libro(empresa_id,entidad_id,estado) VALUES(2,12,'ACTIVO'); INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES(2,12,93,1,93,1,1,1)`);
        const token93=await new SignJWT({id:93,username:'u93',rol:'Contabilidad',accesoTodas:false,empresaId:2,empresaSlug:'qb',empresaNombre:'Empresa B',sessionId:randomUUID(),authAt:ahora,lastActivityAt:ahora}).setProtectedHeader({alg:'HS256'}).setIssuedAt(ahora).setExpirationTime(ahora+3600).sign(new TextEncoder().encode(secret));const headers93={...headers,Cookie:`sitsa_session=${token93}`};
        expect((await fetch(base+'/api/empresas/qb/contabilidad/cxc/cuotas-lab?entidad=12&facturaId=302',{headers:headers93})).status).toBe(404);
        expect((await fetch(base+`/api/empresas/qb/contabilidad/cxc/cuotas-lab?entidad=12&facturaId=302&formato=xlsx&revision=${revision}`,{headers:headers93})).status).toBe(404);
        expect((await fetch(base+'/api/empresas/qb/contabilidad/cxc/cuotas-lab?entidad=12',{method:'POST',headers:headers93,body:JSON.stringify({facturaId:302,clave:'otra-empresa-302',politica:'VENCIMIENTO',cuotas:[{vencimiento:'2027-01-01',monto:'1200.00'}]})})).status).toBe(404);
        expect((await fetch(base+'/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=11&facturaId=302',{headers})).status).toBe(404);
        expect((await fetch(base+`/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=11&facturaId=302&formato=xlsx&revision=${revision}`,{headers})).status).toBe(404);
        const planAjeno=await fetch(base+'/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=11',{method:'POST',headers,body:JSON.stringify({facturaId:302,clave:'aislamiento-cuotas-302',politica:'VENCIMIENTO',cuotas:[{vencimiento:'2027-01-01',monto:'1200.00'}]})});expect(planAjeno.status).toBe(404);
        await admin.query('UPDATE cont_fiscal_asignaciones SET puede_consultar=0,puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
        try{expect((await fetch(base+'/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=10&facturaId=302',{headers})).status).toBe(403);expect((await fetch(base+`/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=10&facturaId=302&formato=xlsx&revision=${revision}`,{headers})).status).toBe(403);expect((await fetch(base+'/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=10',{method:'POST',headers,body:JSON.stringify({facturaId:302,clave:'sin-b1-cuotas-302',politica:'VENCIMIENTO',cuotas:[{vencimiento:'2027-01-01',monto:'1200.00'}]})})).status).toBe(403);}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET puede_consultar=1,puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
        const exportCuotas=await fetch(base+`/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=10&facturaId=302&formato=xlsx&revision=${revision}`,{headers});expect(exportCuotas.status).toBe(200);const libroCuotas=new ExcelJS.Workbook();await libroCuotas.xlsx.load(await exportCuotas.arrayBuffer() as never);expect(libroCuotas.getWorksheet('Cuotas')?.rowCount).toBe(5);
        expect((await fetch(base+'/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=10&facturaId=302&formato=xlsx&revision=obsoleta',{headers})).status).toBe(409);
        await page.getByRole('button',{name:'Cobros a varias facturas'}).click();await page.getByLabel('Cliente del cobro').selectOption('20');await page.getByLabel('Fecha del cobro').fill('2026-12-10');await page.getByLabel('Monto a aplicar a F302').fill('550.00');await page.locator('label').filter({hasText:'Cuenta bancaria'}).locator('select').selectOption({label:'Banco QA - QA (GTQ)'});await page.getByPlaceholder('Referencia / boleta').fill('CUOTAS-UI-302');
        const [cobroCuotas]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/cobros-aplicados?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Registrar cobro',exact:true}).click()]);expect(cobroCuotas.status()).toBe(201);
        expect((await fetch(base+`/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=10&facturaId=302&formato=xlsx&revision=${revision}`,{headers})).status).toBe(409);
        await page.getByRole('button',{name:'Planes de cuotas'}).click();await page.getByLabel('Factura de cuotas').fill('302');await page.getByRole('button',{name:'Consultar plan'}).click();await page.locator('tr').filter({hasText:'2027-02-01'}).getByText('250.00').waitFor();expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===302)?.saldo).toBe('650.00');
        const actual=await fetch(base+'/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=10&facturaId=302',{headers});const revisionActual=(await actual.json() as {revision:string}).revision;const excelActual=await fetch(base+`/api/empresas/qa/contabilidad/cxc/cuotas-lab?entidad=10&facturaId=302&formato=xlsx&revision=${revisionActual}`,{headers});expect(excelActual.status).toBe(200);const libroActual=new ExcelJS.Workbook();await libroActual.xlsx.load(await excelActual.arrayBuffer() as never);expect(libroActual.getWorksheet('Cuotas')?.getCell('D4').value).toBe('250.00');
        await page.getByRole('button',{name:'Cobros a varias facturas'}).click();const itemCuotas=page.locator('li').filter({hasText:'CUOTAS-UI-302'});await itemCuotas.getByRole('button',{name:'Anular cobro'}).click();await itemCuotas.getByPlaceholder('Motivo de la anulación').fill('Reversión sintética de cuotas');const [reversoCuotas]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/anular?')&&r.request().method()==='POST'),itemCuotas.getByRole('button',{name:'Confirmar anulación'}).click()]);expect(reversoCuotas.status()).toBe(200);
        await page.getByRole('button',{name:'Planes de cuotas'}).click();await page.getByLabel('Factura de cuotas').fill('302');await page.getByRole('button',{name:'Consultar plan'}).click();await page.locator('tr').filter({hasText:'2027-02-01'}).getByText('400.00').first().waitFor();expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===302)?.saldo).toBe('1200.00');
        let liberarConsulta!:()=>void,avisarInicio!:()=>void;const retenida=new Promise<void>(r=>{liberarConsulta=r;}),iniciada=new Promise<void>(r=>{avisarInicio=r;});
        await page.route('**/cuotas-lab?*',async(r:{request:()=>{method:()=>string};continue:()=>Promise<void>})=>{if(r.request().method()==='GET'){avisarInicio();await retenida;}await r.continue();});
        await page.getByRole('button',{name:'Consultar plan'}).click();await iniciada;await page.getByLabel('Factura de cuotas').fill('999');const respuestaRetardada=page.waitForResponse((r:{url:()=>string})=>r.url().includes('facturaId=302'));liberarConsulta();await respuestaRetardada;
        await page.unroute('**/cuotas-lab?*');expect(await page.getByRole('link',{name:'Exportar Excel'}).count()).toBe(0);
      }finally{await browser.close();}

    }finally{servidor.kill('SIGTERM');}
  },180000);

  it('un cobro real libera Q300 de crédito y permite la emisión antes bloqueada',async()=>{
    await registrarCobro(actor,10,{clienteId:230,fechaCobro:'2026-12-10',referencia:'LIBERA-CREDITO',claveIdempotencia:'libera-credito-230',cuentaBancariaId:1,aplicaciones:[{facturaId:230,monto:'300.00'}]});
    const saldo=await consultarExposicionCreditoLab(1,{entidadId:10,usuarioId:91,admin:false},230,'GTQ');
    expect(saldo).toMatchObject({exposicion:'700.00',disponible:'300.00',politica:{limite:'1000.00',accion:'BLOQUEAR'}});
    process.env.MIL_CXC_CONTROL_CREDITO_LAB='si';
    try{expect(await emitirFactura(actor,232)).toMatchObject({ok:true});}
    finally{delete process.env.MIL_CXC_CONTROL_CREDITO_LAB;}
    expect((await rows('SELECT decision,exposicion,incremento,proyectado FROM cxc_credito_decision_lab WHERE factura_id=232 ORDER BY id')).map(x=>[x.decision,String(x.exposicion),String(x.incremento),String(x.proyectado)])).toEqual([['BLOQUEAR','1000.00','0.01','1000.01'],['PERMITIR','700.00','0.01','700.01']]);
  });
  it('rechaza emisión sin política para la moneda del documento',async()=>{
    await admin.query(`INSERT INTO clientes(id,empresa_id,nombre,codigo,estado,tms_cliente_id) VALUES(290,1,'Cliente moneda distinta','C290','Activo',290);
      INSERT INTO tms_cliente_entidad_fiscal VALUES(1,290,10,1);
      INSERT INTO tms_planes_viaje VALUES(291,1,290,10,'V291','Cerrado');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura,condicion_pago) VALUES(291,1,10,290,'Borrador',100,'USD','F291','CREDITO');
      INSERT INTO fact_factura_viajes VALUES(291,291);
      INSERT INTO fact_factura_lineas VALUES(291,1,'SERVICIO',89.29,10.71,100);
      INSERT INTO cxc_limite_politica_lab(empresa_id,entidad_id,cliente_id,moneda,version,limite,accion,estado,creado_por) VALUES(1,10,290,'GTQ',1,1000,'BLOQUEAR','APROBADA',91)`);
    process.env.MIL_CXC_CONTROL_CREDITO_LAB='si';
    try{expect(await emitirFactura(actor,291)).toMatchObject({ok:false,status:409,error:'No hay política de crédito aprobada.'});}
    finally{delete process.env.MIL_CXC_CONTROL_CREDITO_LAB;}
    expect((await rows('SELECT estado_admin FROM fact_facturas WHERE id=291'))[0].estado_admin).toBe('Borrador');
    expect((await rows('SELECT decision,moneda,politica_id FROM cxc_credito_decision_lab WHERE factura_id=291'))[0]).toMatchObject({decision:'SIN_POLITICA',moneda:'USD',politica_id:null});
  });
  it('una autorización fiscal revocada impide evaluar y emitir',async()=>{
    await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
    process.env.MIL_CXC_CONTROL_CREDITO_LAB='si';
    try{expect(await emitirFactura(actor,291)).toMatchObject({ok:false,status:403});}
    finally{delete process.env.MIL_CXC_CONTROL_CREDITO_LAB;await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
    expect((await rows('SELECT estado_admin FROM fact_facturas WHERE id=291'))[0].estado_admin).toBe('Borrador');
    expect(await rows('SELECT id FROM cxc_credito_decision_lab WHERE factura_id=291')).toHaveLength(1);
  });
  it('advierte al emitir cuando la política sintética permite exceder el límite',async()=>{
    await admin.query(`INSERT INTO clientes(id,empresa_id,nombre,codigo,estado,tms_cliente_id) VALUES(280,1,'Cliente advertencia','C280','Activo',280);
      INSERT INTO tms_cliente_entidad_fiscal VALUES(1,280,10,1);
      INSERT INTO tms_planes_viaje VALUES(281,1,280,10,'V281','Cerrado');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura,condicion_pago) VALUES(281,1,10,280,'Borrador',100,'GTQ','F281','CREDITO');
      INSERT INTO fact_factura_viajes VALUES(281,281);
      INSERT INTO fact_factura_lineas VALUES(281,1,'SERVICIO',89.29,10.71,100);
      INSERT INTO cxc_limite_politica_lab(empresa_id,entidad_id,cliente_id,moneda,version,limite,accion,estado,creado_por) VALUES(1,10,280,'GTQ',1,50,'ADVERTIR','APROBADA',91)`);
    process.env.MIL_CXC_CONTROL_CREDITO_LAB='si';
    try{expect(await emitirFactura(actor,281)).toMatchObject({ok:true,advertenciaCredito:'La emisión excede el límite de crédito de laboratorio.'});}
    finally{delete process.env.MIL_CXC_CONTROL_CREDITO_LAB;}
    expect((await rows('SELECT decision FROM cxc_credito_decision_lab WHERE factura_id=281'))[0].decision).toBe('ADVERTIR');
  });
  it('aplica y revierte cuotas con el cobro real sin duplicar cartera',async()=>{
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(300,1,10,20,'Emitida',1200,'GTQ','F300')");
    process.env.MIL_CXC_CUOTAS_LAB='si';
    try {
      const plan={facturaId:300,clave:'plan-cuotas-30001',politica:'VENCIMIENTO' as const,cuotas:['2027-01-01','2027-02-01','2027-03-01'].map(vencimiento=>({vencimiento,monto:'400.00'}))};
      const planCreado=await crearPlanCuotasLab(actor,10,plan);expect(planCreado.repetido).toBe(false);
      expect((await crearPlanCuotasLab(actor,10,plan)).repetido).toBe(true);
      const entrada={clienteId:20,fechaCobro:'2026-12-10',referencia:'CUOTAS-300',claveIdempotencia:'cobro-cuotas-300',cuentaBancariaId:1,aplicaciones:[{facturaId:300,monto:'550.00'}]};
      const cobro=await registrarCobro(actor,10,entrada);
      expect((await registrarCobro(actor,10,entrada)).repetido).toBe(true);
      const saldos=async()=> (await rows(`SELECT CAST(q.monto-COALESCE(SUM(CASE WHEN c.estado='VIGENTE' THEN a.monto ELSE 0 END),0) AS CHAR) saldo FROM cxc_cuota_lab q LEFT JOIN cxc_cuota_aplicacion_lab a ON a.cuota_id=q.id LEFT JOIN fact_cobros c ON c.id=a.cobro_id WHERE q.plan_id=? GROUP BY q.id,q.numero,q.monto ORDER BY q.numero`,[planCreado.id])).map(x=>String(x.saldo));
      expect(await saldos()).toEqual(['0.00','250.00','400.00']);
      expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===300)?.saldo).toBe('650.00');
      const [ingreso]=await rows("SELECT id,evento_id,estado FROM tes_ingresos_lab WHERE empresa_id=1 AND entidad_id=10 AND origen_tipo='CXC_COBRO' AND origen_id=?",[cobro.cobro.id]);
      expect(ingreso.estado).toBe('REGISTRADO');
      const mayor=async(ids:number[])=>rows(`SELECT c.codigo,SUM(d.debe-d.haber) saldo FROM cont_eventos e JOIN cont_asiento_detalle d ON d.asiento_id=e.asiento_id JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE e.id IN (?) GROUP BY c.codigo ORDER BY c.codigo`,[ids]);
      expect((await mayor([Number(ingreso.evento_id)])).map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','550.00'],['1103','-550.00']]);
      delete process.env.MIL_CXC_CUOTAS_LAB;
      await expect(anularCobro(actor,10,cobro.cobro.id,'Reversión sintética de cuotas')).rejects.toMatchObject({codigo:'PLAN_CUOTAS_INACTIVO'});
      await expect(registrarCobro(actor,10,{...entrada,claveIdempotencia:'cobro-cuotas-off01'})).rejects.toMatchObject({codigo:'PLAN_CUOTAS_INACTIVO'});
      process.env.MIL_CXC_CUOTAS_LAB='si';
      await anularCobro(actor,10,cobro.cobro.id,'Reversión sintética de cuotas');
      const [ingresoRevertido]=await rows('SELECT estado,evento_reverso_id FROM tes_ingresos_lab WHERE id=?',[ingreso.id]);expect(ingresoRevertido.estado).toBe('REVERTIDO');
      expect((await mayor([Number(ingreso.evento_id),Number(ingresoRevertido.evento_reverso_id)])).map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','0.00'],['1103','0.00']]);
      expect(await saldos()).toEqual(['400.00','400.00','400.00']);
      expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===300)?.saldo).toBe('1200.00');
      await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(301,1,10,20,'Emitida',1200,'GTQ','F301')");
      const otro=await registrarCobro(actor,10,{...entrada,claveIdempotencia:'cobro-historial-301',referencia:'HIST-301',aplicaciones:[{facturaId:301,monto:'1.00'}]});
      await anularCobro(actor,10,otro.cobro.id,'Reversión historial');
      await expect(crearPlanCuotasLab(actor,10,{...plan,facturaId:301,clave:'plan-cuotas-30101'})).rejects.toMatchObject({codigo:'PLAN_INCOMPATIBLE'});
    } finally { delete process.env.MIL_CXC_CUOTAS_LAB; }
  });
  it('serializa creación, cobros incompatibles y reversión concurrente de cuotas',async()=>{
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(303,1,10,20,'Emitida',1200,'GTQ','F303')");
    process.env.MIL_CXC_CUOTAS_LAB='si';
    try {
      const plan={facturaId:303,clave:'plan-concurrencia-303',politica:'VENCIMIENTO' as const,cuotas:['2027-01-01','2027-02-01','2027-03-01'].map(vencimiento=>({vencimiento,monto:'400.00'}))};
      const creados=await Promise.all([crearPlanCuotasLab(actor,10,plan),crearPlanCuotasLab(actor,10,plan)]);
      expect(creados.filter(x=>!x.repetido)).toHaveLength(1);expect(creados[0].id).toBe(creados[1].id);
      const base={clienteId:20,fechaCobro:'2026-12-10',cuentaBancariaId:1,aplicaciones:[{facturaId:303,monto:'700.00'}]};
      const fotoMayor=async()=>({eventos:await rows('SELECT * FROM cont_eventos ORDER BY id'),asientos:await rows('SELECT * FROM cont_asientos ORDER BY id'),detalle:await rows('SELECT * FROM cont_asiento_detalle ORDER BY id')});
      const mayorAntes=await fotoMayor();
      await admin.query("CREATE TRIGGER cuota_historial_falla BEFORE INSERT ON cxc_cuota_historial_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='falla cuota sintética'");
      try{await expect(registrarCobro(actor,10,{...base,referencia:'CUOTA-ROLLBACK-303',claveIdempotencia:'cuota-rollback-303'})).rejects.toThrow();}finally{await admin.query('DROP TRIGGER cuota_historial_falla');}
      expect(await rows("SELECT id FROM fact_cobros WHERE referencia='CUOTA-ROLLBACK-303'")).toHaveLength(0);
      expect(await rows("SELECT id FROM tes_ingresos_lab WHERE referencia='CUOTA-ROLLBACK-303'")).toHaveLength(0);
      expect(await rows('SELECT a.id FROM cxc_cuota_aplicacion_lab a JOIN cxc_cuota_lab q ON q.id=a.cuota_id WHERE q.plan_id=?',[creados[0].id])).toHaveLength(0);
      expect(await fotoMayor()).toEqual(mayorAntes);
      const resultados=await Promise.allSettled([registrarCobro(actor,10,{...base,referencia:'CUOTA-CARRERA-A',claveIdempotencia:'cuota-carrera-a-303'}),registrarCobro(actor,10,{...base,referencia:'CUOTA-CARRERA-B',claveIdempotencia:'cuota-carrera-b-303'})]);
      const exitos=resultados.filter(x=>x.status==='fulfilled');expect(exitos).toHaveLength(1);expect(resultados.filter(x=>x.status==='rejected')).toHaveLength(1);
      const rechazado=resultados.find(x=>x.status==='rejected');expect(rechazado?.status).toBe('rejected');if(rechazado?.status==='rejected')expect(rechazado.reason).toMatchObject({codigo:'SOBREAPLICACION',status:409});
      const ganador=exitos[0];if(ganador.status!=='fulfilled')throw Error('Cobro no disponible');
      expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===303)?.saldo).toBe('500.00');
      const reversiones=await Promise.allSettled([anularCobro(actor,10,ganador.value.cobro.id,'Reversión concurrente'),anularCobro(actor,10,ganador.value.cobro.id,'Reversión concurrente')]);
      expect(reversiones.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(reversiones.filter(x=>x.status==='rejected')).toHaveLength(1);
      const repetida=reversiones.find(x=>x.status==='rejected');if(repetida?.status==='rejected')expect(repetida.reason).toMatchObject({codigo:'YA_ANULADO',status:409});
      expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===303)?.saldo).toBe('1200.00');
      expect(Number((await rows("SELECT COUNT(*) n FROM cxc_cuota_historial_lab WHERE plan_id=? AND accion='REVERSAR'",[creados[0].id]))[0].n)).toBe(1);
    } finally {delete process.env.MIL_CXC_CUOTAS_LAB;}
  });
  it('vincula cheque acreditado y revierte junto al cobro integrado',async()=>{
    await admin.query(`INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES(1,11,'1198','Banco entidad B','Activo'),(2,12,'1198','Banco empresa B','Activo');
      INSERT INTO cont_cuentas_bancarias(empresa_id,entidad_id,cuenta_id,banco,alias,moneda) SELECT empresa_id,entidad_id,id,'Banco QA','Aislamiento','GTQ' FROM cont_cuentas WHERE codigo='1198' AND (empresa_id,entidad_id) IN ((1,11),(2,12));
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(304,1,10,20,'Emitida',100,'GTQ','F304');
      INSERT INTO tes_cheques_recibidos_lab(id,empresa_id,entidad_id,tercero_nombre,tercero_ref,banco_emisor,numero_cheque,cuenta_emisora,monto,moneda,fecha_recepcion,fecha_cheque,posfechado,estado,cuenta_bancaria_id,fecha_consignacion,evidencia_acreditacion,solicitado_por,confirmado_por,acreditado_por,clave,huella,creado_por) VALUES
      (401,1,10,'Cliente sintético','CXC-CLIENTE:20','Banco','401','Cuenta',100,'GTQ','2026-12-01','2026-12-01',0,'REGISTRADO',NULL,NULL,NULL,NULL,NULL,NULL,'cheque-pendiente-401',REPEAT('a',64),91),
      (402,1,10,'Cliente sintético','CXC-CLIENTE:20','Banco','402','Cuenta',100,'GTQ','2026-12-01','2026-12-01',0,'ACREDITADO',1,'2026-12-02','Evidencia sintética',91,92,92,'cheque-acreditado-402',REPEAT('b',64),91),
      (405,1,11,'Cliente sintético','CXC-CLIENTE:20','Banco','405','Cuenta',100,'GTQ','2026-12-01','2026-12-01',0,'ACREDITADO',(SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=11 AND alias='Aislamiento'),'2026-12-02','Evidencia sintética',91,92,92,'cheque-otra-entidad-405',REPEAT('e',64),91),
      (406,2,12,'Cliente sintético','CXC-CLIENTE:20','Banco','406','Cuenta',100,'GTQ','2026-12-01','2026-12-01',0,'ACREDITADO',(SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=2 AND entidad_id=12 AND alias='Aislamiento'),'2026-12-02','Evidencia sintética',91,92,92,'cheque-otra-empresa-406',REPEAT('f',64),91)`);
    process.env.MIL_CXC_CHEQUES_LAB='si';
    process.env.MIL_CXC_CUOTAS_LAB='si';
    try{
      const plan=await crearPlanCuotasLab(actor,10,{facturaId:304,clave:'plan-cheque-30401',politica:'VENCIMIENTO',cuotas:[{vencimiento:'2027-01-01',monto:'100.00'}]});
      const base={clienteId:20,fechaCobro:'2026-12-10',referencia:'CHEQUE-402',claveIdempotencia:'cobro-cheque-402',cuentaBancariaId:1,aplicaciones:[{facturaId:304,monto:'100.00'}]};
      await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:405})).rejects.toMatchObject({codigo:'CHEQUE_RECIBIDO_NO_ENCONTRADO'});
      await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:406})).rejects.toMatchObject({codigo:'CHEQUE_RECIBIDO_NO_ENCONTRADO'});
      for(const estado of ['REGISTRADO','EN_CUSTODIA','POR_CONSIGNAR','CONSIGNADO','RECHAZADO','CANCELADO']) {
        await admin.query("UPDATE tes_cheques_recibidos_lab SET estado=?,motivo_rechazo='Rechazo sintético',evidencia_rechazo='Evidencia sintética' WHERE id=401",[estado]);
        await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:401})).rejects.toMatchObject({codigo:'CHEQUE_NO_DISPONIBLE'});
      }
      await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
      try{await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:402})).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
      await admin.query("UPDATE tes_cheques_recibidos_lab SET evidencia_acreditacion='   ' WHERE id=402");
      try{await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:402})).rejects.toMatchObject({codigo:'CHEQUE_NO_DISPONIBLE'});}finally{await admin.query("UPDATE tes_cheques_recibidos_lab SET evidencia_acreditacion='Evidencia sintética' WHERE id=402");}
      await expect(admin.query('UPDATE tes_cheques_recibidos_lab SET acreditado_por=solicitado_por WHERE id=402')).rejects.toThrow();
      await admin.query('UPDATE tes_cheques_recibidos_lab SET solicitado_por=NULL WHERE id=402');
      try{await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:402})).rejects.toMatchObject({codigo:'CHEQUE_NO_DISPONIBLE'});}finally{await admin.query('UPDATE tes_cheques_recibidos_lab SET solicitado_por=91 WHERE id=402');}
      await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:402,aplicaciones:[{facturaId:304,monto:'99.99'}]})).rejects.toMatchObject({codigo:'CHEQUE_DATOS_INCOMPATIBLES'});
      await admin.query("UPDATE fact_facturas SET moneda='USD' WHERE id=304");
      try{await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:402})).rejects.toMatchObject({codigo:'CHEQUE_DATOS_INCOMPATIBLES'});}finally{await admin.query("UPDATE fact_facturas SET moneda='GTQ' WHERE id=304");}
      await admin.query("UPDATE tes_cheques_recibidos_lab SET tercero_ref='CXC-CLIENTE:21' WHERE id=402");
      try{await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:402})).rejects.toMatchObject({codigo:'CHEQUE_DATOS_INCOMPATIBLES'});}finally{await admin.query("UPDATE tes_cheques_recibidos_lab SET tercero_ref='CXC-CLIENTE:20' WHERE id=402");}
      await admin.query("CREATE TRIGGER cheque_evento_falla BEFORE INSERT ON tes_cheques_recibidos_eventos_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fallo de cheque sintético'");
      try{await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:402})).rejects.toThrow();}finally{await admin.query('DROP TRIGGER cheque_evento_falla');}
      expect((await rows('SELECT cobro_ref FROM tes_cheques_recibidos_lab WHERE id=402'))[0].cobro_ref).toBeNull();
      expect(await rows("SELECT id FROM fact_cobros WHERE referencia='CHEQUE-402'")).toHaveLength(0);
      expect(await rows("SELECT id FROM tes_ingresos_lab WHERE referencia='CHEQUE-402'")).toHaveLength(0);
      const foto=async()=>({eventos:await rows('SELECT * FROM cont_eventos ORDER BY id'),asientos:await rows('SELECT * FROM cont_asientos ORDER BY id'),detalle:await rows('SELECT * FROM cont_asiento_detalle ORDER BY id')});
      const antes=await foto();
      await admin.query("CREATE TRIGGER cheque_aplicacion_falla BEFORE INSERT ON fact_cobro_aplicaciones FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fallo posterior al ingreso sintético'");
      try{await expect(registrarCobro(actor,10,{...base,chequeRecibidoId:402})).rejects.toThrow();}finally{await admin.query('DROP TRIGGER cheque_aplicacion_falla');}
      expect(await foto()).toEqual(antes);
      expect((await rows('SELECT cobro_ref FROM tes_cheques_recibidos_lab WHERE id=402'))[0].cobro_ref).toBeNull();
      expect(await rows("SELECT id FROM tes_ingresos_lab WHERE referencia='CHEQUE-402'")).toHaveLength(0);
      expect(await rows('SELECT id FROM cxc_cheque_cobro_lab WHERE cheque_id=402')).toHaveLength(0);
      const creado=await registrarCobro(actor,10,{...base,chequeRecibidoId:402});
      expect((await registrarCobro(actor,10,{...base,chequeRecibidoId:402})).repetido).toBe(true);
      expect((await rows('SELECT cobro_ref FROM tes_cheques_recibidos_lab WHERE id=402'))[0].cobro_ref).toBe(`CXC-COBRO:${creado.cobro.id}`);
      expect(await rows("SELECT id FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=?",[creado.cobro.id])).toHaveLength(1);
      expect((await rows('SELECT a.monto FROM cxc_cuota_aplicacion_lab a JOIN cxc_cuota_lab q ON q.id=a.cuota_id WHERE q.plan_id=? AND a.cobro_id=?',[plan.id,creado.cobro.id])).map(x=>String(x.monto))).toEqual(['100.00']);
      const [ingreso]=await rows("SELECT evento_id FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=?",[creado.cobro.id]);
      const mayor=async(ids:number[])=>rows('SELECT cc.codigo,SUM(d.debe-d.haber) saldo FROM cont_eventos e JOIN cont_asiento_detalle d ON d.asiento_id=e.asiento_id JOIN cont_cuentas cc ON cc.id=d.cuenta_id WHERE e.id IN (?) GROUP BY cc.codigo ORDER BY cc.codigo',[ids]);
      expect((await mayor([Number(ingreso.evento_id)])).map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','100.00'],['1103','-100.00']]);
      await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
      try{await expect(anularCobro(actor,10,creado.cobro.id,'Reversión sintética de cheque')).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
      expect((await rows('SELECT cobro_ref FROM tes_cheques_recibidos_lab WHERE id=402'))[0].cobro_ref).toBe(`CXC-COBRO:${creado.cobro.id}`);
      await anularCobro(actor,10,creado.cobro.id,'Reversión sintética de cheque');
      expect((await rows('SELECT cobro_ref FROM tes_cheques_recibidos_lab WHERE id=402'))[0].cobro_ref).toBeNull();
      expect((await rows("SELECT estado FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=?",[creado.cobro.id]))[0].estado).toBe('REVERTIDO');
      const [revertido]=await rows("SELECT evento_reverso_id FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=?",[creado.cobro.id]);
      expect((await mayor([Number(ingreso.evento_id),Number(revertido.evento_reverso_id)])).map(x=>[x.codigo,String(x.saldo)])).toEqual([['1101','0.00'],['1103','0.00']]);
      expect((await facturasPendientesCliente(1,10,20)).find(x=>x.facturaId===304)?.saldo).toBe('100.00');
      expect(Number((await rows("SELECT COUNT(*) n FROM cxc_cuota_historial_lab WHERE plan_id=? AND accion='REVERSAR'",[plan.id]))[0].n)).toBe(1);
    }finally{delete process.env.MIL_CXC_CHEQUES_LAB;delete process.env.MIL_CXC_CUOTAS_LAB;}
  });
  it('serializa dos cobros distintos que compiten por un cheque acreditado',async()=>{
    await admin.query(`INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES
      (305,1,10,20,'Emitida',100,'GTQ','F305'),(306,1,10,20,'Emitida',100,'GTQ','F306');
      INSERT INTO tes_cheques_recibidos_lab(id,empresa_id,entidad_id,tercero_nombre,tercero_ref,banco_emisor,numero_cheque,cuenta_emisora,monto,moneda,fecha_recepcion,fecha_cheque,posfechado,estado,cuenta_bancaria_id,fecha_consignacion,evidencia_acreditacion,solicitado_por,confirmado_por,acreditado_por,clave,huella,creado_por) VALUES
      (403,1,10,'Cliente sintético','CXC-CLIENTE:20','Banco','403','Cuenta',100,'GTQ','2026-12-01','2026-12-01',0,'ACREDITADO',1,'2026-12-02','Evidencia sintética',91,92,92,'cheque-carrera-403',REPEAT('c',64),91)`);
    process.env.MIL_CXC_CHEQUES_LAB='si';
    try {
      const base={clienteId:20,fechaCobro:'2026-12-10',cuentaBancariaId:1,chequeRecibidoId:403};
      const resultado=await Promise.allSettled([registrarCobro(actor,10,{...base,referencia:'CHEQUE-CARRERA-A',claveIdempotencia:'cheque-carrera-a-403',aplicaciones:[{facturaId:305,monto:'100.00'}]}),registrarCobro(actor,10,{...base,referencia:'CHEQUE-CARRERA-B',claveIdempotencia:'cheque-carrera-b-403',aplicaciones:[{facturaId:306,monto:'100.00'}]})]);
      expect(resultado.filter(x=>x.status==='fulfilled')).toHaveLength(1);
      const rechazado=resultado.find(x=>x.status==='rejected');
      expect(rechazado?.status==='rejected' && rechazado.reason).toMatchObject({codigo:'CHEQUE_NO_DISPONIBLE'});
      expect(await rows("SELECT id FROM fact_cobros WHERE referencia IN ('CHEQUE-CARRERA-A','CHEQUE-CARRERA-B')")).toHaveLength(1);
      expect(await rows("SELECT id FROM tes_ingresos_lab WHERE referencia IN ('CHEQUE-CARRERA-A','CHEQUE-CARRERA-B')")).toHaveLength(1);
      expect(await rows('SELECT id FROM cxc_cheque_cobro_lab WHERE empresa_id=1 AND entidad_id=10 AND cheque_id=403')).toHaveLength(1);
    } finally {delete process.env.MIL_CXC_CHEQUES_LAB;}
  });
  it('serializa el cobro con la decisión de una emisión concurrente',async()=>{
    await admin.query(`INSERT INTO clientes(id,empresa_id,nombre,codigo,estado,tms_cliente_id) VALUES(270,1,'Cliente carrera cobro','C270','Activo',270);
      INSERT INTO tms_cliente_entidad_fiscal VALUES(1,270,10,1);
      INSERT INTO tms_planes_viaje VALUES(271,1,270,10,'V271','Cerrado');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura,condicion_pago) VALUES(270,1,10,270,'Emitida',750,'GTQ','F270','CREDITO'),(271,1,10,270,'Borrador',400,'GTQ','F271','CREDITO');
      INSERT INTO fact_factura_viajes VALUES(271,271);
      INSERT INTO fact_factura_lineas VALUES(271,1,'SERVICIO',357.14,42.86,400);
      INSERT INTO cxc_limite_politica_lab(empresa_id,entidad_id,cliente_id,moneda,version,limite,accion,estado,creado_por) VALUES(1,10,270,'GTQ',1,1000,'BLOQUEAR','APROBADA',91)`);
    process.env.MIL_CXC_CONTROL_CREDITO_LAB='si';
    try{
      const [emision,cobro]=await Promise.all([emitirFactura(actor,271),registrarCobro(actor,10,{clienteId:270,fechaCobro:'2026-12-10',referencia:'CARRERA-CREDITO',claveIdempotencia:'carrera-credito-270',cuentaBancariaId:1,aplicaciones:[{facturaId:270,monto:'300.00'}]})]);
      expect(cobro.repetido).toBe(false);
      const decision=(await rows('SELECT decision,exposicion,proyectado FROM cxc_credito_decision_lab WHERE factura_id=271'))[0];
      expect([decision.decision,String(decision.exposicion),String(decision.proyectado)]).toEqual(emision.ok?['PERMITIR','450.00','850.00']:['BLOQUEAR','750.00','1150.00']);
      const saldo=await consultarExposicionCreditoLab(1,{entidadId:10,usuarioId:91,admin:false},270,'GTQ');
      expect(saldo.exposicion).toBe(emision.ok?'850.00':'450.00');
    }finally{delete process.env.MIL_CXC_CONTROL_CREDITO_LAB;}
  });

  it('protege saldos ante compensacion sintetica sin tratarla como efectivo',async()=>{
    // La cabecera CxP es una simulacion de lectura: no acredita el escritor propietario.
    await admin.query("CREATE TABLE cxp_compensacion_lab(empresa_id INT,entidad_id INT,id INT,moneda CHAR(3),reversado_en DATETIME NULL,fecha DATE,motivo_reversion VARCHAR(300),PRIMARY KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB");
    await admin.query(sql('sql/mil-cxc-compensacion-lab.sql'));
    await admin.query(`INSERT INTO clientes(id,empresa_id,nombre,codigo,estado) VALUES(990,1,'Cliente compensacion sintetica','C990','Activo');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(990,1,10,990,'Emitida',1000,'GTQ','F990');
      INSERT INTO cxp_compensacion_lab VALUES(1,10,990,'GTQ',NULL,'2026-12-10',NULL);
      INSERT INTO cxc_compensacion_lab VALUES(1,10,990,REPEAT('a',64));
      INSERT INTO cxc_compensacion_aplicacion_lab(empresa_id,entidad_id,compensacion_id,factura_id,moneda,monto) VALUES(1,10,990,990,'GTQ',400)`);
    const pendiente=(await facturasPendientesCliente(1,10,990)).find(f=>f.facturaId===990);
    expect(pendiente).toMatchObject({cobrado:'0.00',compensado:'400.00',saldo:'600.00'});
    await expect(registrarCobro(actor,10,{clienteId:990,fechaCobro:'2026-12-10',claveIdempotencia:'comp-exceso-cobro-990',aplicaciones:[{facturaId:990,monto:'600.01'}]})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
    const ant=await registrarAnticipoLab(actor,10,{clienteId:990,fecha:'2026-12-10',monto:'700.00',referencia:'ANT-COMP-990',clave:'comp-anticipo-990',moneda:'GTQ',cuentaBancariaId:1});
    await expect(aplicarAnticipoLab(actor,10,{anticipoId:ant.id,facturaId:990,fecha:'2026-12-10',monto:'600.01',clave:'comp-aplicacion-990'})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
    await admin.query("INSERT INTO fact_notas_lab(id,empresa_id,entidad_id,factura_id,tipo,monto,moneda,motivo,estado,clave_idempotencia,huella,autorizacion,serie,numero,fecha_certificacion,creado_por) VALUES(990,1,10,990,'NOTA_CREDITO',600.01,'GTQ','Prueba sintetica','CERTIFICADA','comp-nota-990',REPEAT('a',64),'AUT-990','S','990',NOW(),91); INSERT INTO fact_notas_efectos_lab(id,empresa_id,entidad_id,nota_id,factura_id,efecto,monto) VALUES(990,1,10,990,990,'APLICAR_NC_CXC',600.01)");
    await expect(aplicarEfectoNotaLab(1,{entidadId:10,usuarioId:91,admin:false},990)).rejects.toMatchObject({codigo:'SALDO_INSUFICIENTE'});
    const c=await getPool().getConnection();try{const e=await estadoCuentaLab(c,1,10,990,'GTQ');expect(e.facturas[0]).toMatchObject({compensado:'400.00',saldo:'600.00'});expect(e.compensaciones[0]).toMatchObject({monto:'400.00',fecha:'2026-12-10',reversado_en:null});}finally{c.release();}
    expect((await listarAntiguedadCxc(1,{entidad:10,clienteId:990,moneda:'GTQ'},'2026-12-31')).filas[0]).toMatchObject({montoCobrado:'0.00',compensado:'400.00',saldoPendiente:'600.00'});
    expect((await listarCuentasPorCobrar(1,{vista:'cartera',entidad:10,clienteId:990})).filas[0]).toMatchObject({totalPagado:'0.00',compensado:'400.00',saldoInformativo:'600.00'});
    expect((await consultarExposicionCreditoLab(1,{entidadId:10,usuarioId:91,admin:false},990,'GTQ')).exposicion).toBe('600.00');
    await admin.query("UPDATE cxp_compensacion_lab SET reversado_en='2026-12-12 12:00:00',motivo_reversion='Prueba' WHERE empresa_id=1 AND entidad_id=10 AND id=990");
    expect((await facturasPendientesCliente(1,10,990))[0].saldo).toBe('1000.00');
    const hist=await getPool().getConnection();try{const e=await estadoCuentaLab(hist,1,10,990,'GTQ',{desde:'2026-12-12',hasta:'2026-12-12'});expect(e.compensaciones[0]).toMatchObject({monto:'400.00',reversado_en:'2026-12-12'});}finally{hist.release();}
  });


  it('aplica y revierte E08 con escritores reales y sin movimiento bancario',async()=>{
    await admin.query(`DROP TABLE cxc_compensacion_aplicacion_lab; DROP TABLE cxc_compensacion_lab; DROP TABLE cxp_compensacion_lab;
      ALTER TABLE clientes ADD COLUMN nit VARCHAR(40) NULL;
      ALTER TABLE fact_facturas ADD COLUMN cliente_nit_snapshot VARCHAR(50) NULL;
      ALTER TABLE cont_cuentas_rol DROP CONSTRAINT ck_cont_rol_valido;
      ALTER TABLE cont_cuentas_rol ADD CONSTRAINT ck_cont_rol_valido CHECK (rol IN ('CLIENTES','IVA_POR_PAGAR','VENTAS_SERVICIOS','RETENCION_IVA','TRANSITO_BANCARIO','ANTICIPOS','DEVOLUCIONES_VENTAS','VENTAS_BIENES','PROVEEDORES','BANCOS','GASTOS_OPERATIVOS'));
      CREATE TABLE compras_proveedores(id INT,empresa_id INT,nit VARCHAR(40),PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
      CREATE TABLE cxp_proveedor_fiscal(empresa_id INT,entidad_id INT,proveedor_id INT,activo INT,PRIMARY KEY(empresa_id,entidad_id,proveedor_id)) ENGINE=InnoDB;
      CREATE TABLE cxp_facturas(id INT,empresa_id INT,entidad_id INT,proveedor_id INT,estado_admin VARCHAR(20),total_neto_pagar DECIMAL(14,2),serie VARCHAR(20),numero VARCHAR(20),fecha_documento DATE,PRIMARY KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB;
      CREATE TABLE cxp_factura_moneda_lab(empresa_id INT,entidad_id INT,factura_id INT,moneda CHAR(3),PRIMARY KEY(empresa_id,entidad_id,factura_id)) ENGINE=InnoDB;
      CREATE TABLE cxp_pagos(empresa_id INT,entidad_id INT,id INT,estado VARCHAR(20),PRIMARY KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB;
      CREATE TABLE cxp_pago_aplicaciones(empresa_id INT,entidad_id INT,pago_id INT,factura_id INT,monto DECIMAL(14,2)) ENGINE=InnoDB;
      CREATE TABLE cont_op_atribuciones(empresa_id INT,tipo_evento VARCHAR(40),origen_tipo VARCHAR(40),origen_id BIGINT,entidad_id INT,evento_id INT,PRIMARY KEY(empresa_id,tipo_evento,origen_tipo,origen_id)) ENGINE=InnoDB;
      INSERT INTO compras_proveedores VALUES(991,1,'1234567'); INSERT INTO cxp_proveedor_fiscal VALUES(1,10,991,1);
      INSERT INTO cxp_facturas VALUES(991,1,10,991,'REGISTRADA',600,'S','991','2026-12-01'); INSERT INTO cxp_factura_moneda_lab VALUES(1,10,991,'GTQ');
      INSERT INTO clientes(id,empresa_id,nombre,codigo,estado,nit) VALUES(991,1,'Contraparte sintetica','C991','Activo','1234567');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura,condicion_pago,cliente_nit_snapshot) VALUES(991,1,10,991,'Emitida',1000,'GTQ','F991','CREDITO','1234567');
      INSERT INTO fact_factura_lineas VALUES(991,1,'SERVICIO',892.86,107.14,1000);
      INSERT INTO fel_documentos VALUES(991,1,991,'FACTURA','CERTIFICADO','LAB','SINTETICO-991','2026-12-01');
      INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_editar) VALUES(92,NULL,'cxp_pagos',1,1);
      INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES(1,10,'2108','Proveedores QA','Pasivo'),(1,10,'4108','Ventas QA','Ingreso'),(1,10,'2109','IVA QA','Pasivo'),(1,10,'5108','Gastos QA','Gasto');
      INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,cuenta_id,rol) SELECT 1,10,id,CASE codigo WHEN '2108' THEN 'PROVEEDORES' WHEN '4108' THEN 'VENTAS_SERVICIOS' WHEN '2109' THEN 'IVA_POR_PAGAR' ELSE 'GASTOS_OPERATIVOS' END FROM cont_cuentas WHERE codigo IN ('2108','4108','2109','5108')`);
    await admin.query(sql('sql/mil-cxp-compensacion-lab.sql'));await admin.query(sql('sql/mil-cxc-compensacion-lab.sql'));await admin.query(sql('sql/mil-cxc-compensacion-autorizacion-lab.sql'));
    for(const t of ['cxp_compensacion_lab','cxp_compensacion_aplicacion_lab','cxc_compensacion_lab','cxc_compensacion_aplicacion_lab','cxc_compensacion_autorizacion_lab'])await admin.query(`GRANT INSERT,UPDATE ON ${db}.${t} TO 'mil06_ci'@'%'`);
    const ambito={entidadId:10,usuarioId:91,admin:false};
    await admin.beginTransaction();
    await definirReglaTx(admin as never,1,ambito,{tipo:'CXP_OBLIGACION_DIRECTA',moneda:'GTQ',estado:'SINTETICA',lineas:[{rol:'GASTOS_OPERATIVOS',lado:'DEBE',concepto:'MONTO'},{rol:'PROVEEDORES',lado:'HABER',concepto:'MONTO'}]});
    await definirReglaTx(admin as never,1,ambito,{tipo:'COMPENSACION_CXC_CXP',moneda:'GTQ',estado:'SINTETICA',lineas:[{rol:'PROVEEDORES',lado:'DEBE',concepto:'MONTO'},{rol:'CLIENTES',lado:'HABER',concepto:'MONTO'}]});
    const op=await contabilizarTx(admin as never,1,actor.usuario,ambito,{tipo:'CXP_OBLIGACION_DIRECTA',origen:{tipo:'CXP_FACTURA',id:991},fecha:'2026-12-01',moneda:'GTQ',importes:{MONTO:'600.00'}},{laboratorio:true});
    await admin.query("INSERT INTO cont_op_atribuciones VALUES(1,'CXP_OBLIGACION_DIRECTA','CXP_FACTURA',991,10,?)",[op.eventoId]);
    expect(await contabilizarFacturaTx(admin as never,actor,991)).toMatchObject({estado:'CONTABILIZADA'});await admin.commit();
    const contenido={proveedorId:991,clienteId:991,fecha:'2026-12-10',aplicacionesCxp:[{facturaId:991,monto:'400.00'}],aplicacionesCxc:[{facturaId:991,monto:'400.00'}]};
    const autorizador={empresaId:1,usuarioId:92,usuario:'u92'};
    const autorizar=(c:typeof contenido)=>autorizarCompensacionCxcLab(autorizador,10,{operacion:'APLICAR',...c});
    const autorizarReverso=(id:number,fecha:string,motivo:string)=>autorizarCompensacionCxcLab(autorizador,10,{operacion:'REVERTIR',compensacionId:id,fecha,motivo});
    process.env.MIL_CXC_COMPENSACIONES_LAB='si';
    const aut=await autorizar(contenido);
    const entrada={...contenido,clave:'comp-real-991-clave',autorizacionId:aut.id};
    try{
      const bancoAntes=Number((await rows('SELECT COUNT(*) n FROM tes_ingresos_lab'))[0].n);
      const eventosAntes=Number((await rows('SELECT COUNT(*) n FROM cont_eventos'))[0].n);
      await admin.query("CREATE TRIGGER cxc_comp_fallo_ci BEFORE INSERT ON cxc_compensacion_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fallo forzado CxC'");
      try{await expect(aplicarCompensacionCxcLab(actor,10,entrada)).rejects.toThrow();}finally{await admin.query('DROP TRIGGER cxc_comp_fallo_ci');}
      expect(Number((await rows('SELECT COUNT(*) n FROM cxp_compensacion_lab'))[0].n)).toBe(0);
      expect(Number((await rows('SELECT COUNT(*) n FROM cont_eventos'))[0].n)).toBe(eventosAntes);
      const propia=await autorizarCompensacionCxcLab({empresaId:1,usuarioId:91,usuario:'u91'},10,{operacion:'APLICAR',...contenido}).then(x=>x,x=>x);
      if('id' in propia)await expect(aplicarCompensacionCxcLab(actor,10,{...entrada,autorizacionId:propia.id})).rejects.toMatchObject({codigo:'AUTORIZACION_INDEPENDIENTE'});
      else expect(['AUTORIZADOR_SIN_PERMISO','AUTORIZADOR_SIN_B1']).toContain((propia as {codigo?:string}).codigo);
      await expect(aplicarCompensacionCxcLab(actor,10,{...entrada,aplicacionesCxc:[{facturaId:991,monto:'399.99'}],aplicacionesCxp:[{facturaId:991,monto:'399.99'}]})).rejects.toMatchObject({codigo:'AUTORIZACION_NO_COINCIDE'});
      const concurrentes=await Promise.all(Array.from({length:4},()=>aplicarCompensacionCxcLab(actor,10,entrada)));
      expect(concurrentes.filter(x=>!x.repetido)).toHaveLength(1);
      const id=concurrentes[0].id;
      await expect(autorizar({...contenido,aplicacionesCxc:[{facturaId:993,monto:'400.00'}]})).rejects.toMatchObject({codigo:'FACTURA_NO_ENCONTRADA'});   // la autorización exige una factura existente en la entidad
      await expect(aplicarCompensacionCxcLab(actor,10,{...entrada,autorizacionId:(await autorizar({...contenido,aplicacionesCxc:[{facturaId:991,monto:'399.00'}],aplicacionesCxp:[{facturaId:991,monto:'399.00'}]})).id,aplicacionesCxc:[{facturaId:991,monto:'399.00'}],aplicacionesCxp:[{facturaId:991,monto:'399.00'}]})).rejects.toMatchObject({codigo:'CLAVE_REUTILIZADA'});
      await expect(reversarCompensacionCxcLab({empresaId:2,usuarioId:93,usuario:'u93'},12,id,'2026-12-11','Aislamiento prueba',aut.id)).rejects.toMatchObject({codigo:'COMPENSACION_NO_ENCONTRADA'});
      await expect(reversarCompensacionCxcLab(actor,12,id,'2026-12-11','Aislamiento prueba',aut.id)).rejects.toMatchObject({codigo:'COMPENSACION_NO_ENCONTRADA'});
      const lineas=await rows("SELECT c.codigo,d.debe,d.haber FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY c.codigo",[concurrentes[0].asientoId]);
      expect(lineas.map(x=>[x.codigo,String(x.debe),String(x.haber)])).toEqual([['1103','0.00','400.00'],['2108','400.00','0.00']]);
      expect((await facturasPendientesCliente(1,10,991))[0]).toMatchObject({cobrado:'0.00',compensado:'400.00',saldo:'600.00'});
      expect(String((await rows('SELECT 600-COALESCE(SUM(monto),0) saldo FROM cxp_compensacion_aplicacion_lab WHERE compensacion_id=?',[id]))[0].saldo)).toBe('200.00');
      expect(Number((await rows('SELECT COUNT(*) n FROM tes_ingresos_lab'))[0].n)).toBe(bancoAntes);
      {const exceso={...contenido,aplicacionesCxp:[{facturaId:991,monto:'201.00'}],aplicacionesCxc:[{facturaId:991,monto:'201.00'}]};await expect(aplicarCompensacionCxcLab(actor,10,{...exceso,clave:'comp-real-exceso-991',autorizacionId:(await autorizar(exceso)).id})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});}
      const autRev=await autorizarReverso(id,'2026-12-11','Reversion sintetica');
      await admin.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
      try{await expect(reversarCompensacionCxcLab(actor,10,id,'2026-12-11','Reversion sintetica',autRev.id)).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});}finally{await admin.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
      expect((await facturasPendientesCliente(1,10,991))[0].saldo).toBe('600.00');
      const reversion=await reversarCompensacionCxcLab(actor,10,id,'2026-12-11','Reversion sintetica',autRev.id);expect(reversion.repetido).toBe(false);
      expect((await facturasPendientesCliente(1,10,991))[0].saldo).toBe('1000.00');
      expect(await aplicarCompensacionCxcLab(actor,10,entrada)).toMatchObject({id,repetido:true,estado:'REVERTIDA'});
      expect(String((await rows('SELECT 600-COALESCE(SUM(a.monto),0) saldo FROM cxp_compensacion_aplicacion_lab a JOIN cxp_compensacion_lab p ON p.empresa_id=a.empresa_id AND p.entidad_id=a.entidad_id AND p.id=a.compensacion_id WHERE a.factura_id=991 AND p.reversado_en IS NULL'))[0].saldo)).toBe('600.00');
      expect(Number((await rows('SELECT COUNT(*) n FROM tes_ingresos_lab'))[0].n)).toBe(bancoAntes);
      expect((await reversarCompensacionCxcLab(actor,10,id,'2026-12-11','Reversion sintetica',autRev.id)).repetido).toBe(true);
      expect(Number((await rows('SELECT COUNT(*) n FROM cont_eventos WHERE reverso_de_id=?',[concurrentes[0].eventoId]))[0].n)).toBe(1);
      const reversoLineas=await rows("SELECT c.codigo,d.debe,d.haber FROM cont_eventos e JOIN cont_asiento_detalle d ON d.asiento_id=e.asiento_id JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE e.id=? ORDER BY c.codigo",[reversion.eventoReversoId]);
      expect(reversoLineas.map(x=>[x.codigo,String(x.debe),String(x.haber)])).toEqual([['1103','400.00','0.00'],['2108','0.00','400.00']]);
    }finally{delete process.env.MIL_CXC_COMPENSACIONES_LAB;}
  },120000);


  it('registra y revierte E08 desde navegador autenticado',async()=>{
    const secret=randomBytes(32).toString('hex'),base='http://127.0.0.1:3165';
    const servidor=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3165'],{env:{...process.env,AUTH_SECRET:secret,NEXT_TELEMETRY_DISABLED:'1',MIL_CXC_COMPENSACIONES_LAB:'si'},stdio:'ignore'});
    process.env.MIL_CXC_COMPENSACIONES_LAB='si';
    try{
      let listo=false;for(let i=0;i<100;i++){if(servidor.exitCode!==null)throw Error('Next termino antes de iniciar');try{const r=await fetch(base+'/login');if(r.status<500){listo=true;break;}}catch{/* iniciando */}await new Promise(resolve=>setTimeout(resolve,500));}expect(listo).toBe(true);
      const ahora=Math.floor(Date.now()/1000),token=await new SignJWT({id:91,username:'u91',rol:'Contabilidad',accesoTodas:false,empresaId:1,empresaSlug:'qa',empresaNombre:'Empresa sintetica',sessionId:randomUUID(),authAt:ahora,lastActivityAt:ahora}).setProtectedHeader({alg:'HS256'}).setIssuedAt(ahora).setExpirationTime(ahora+3600).sign(new TextEncoder().encode(secret));
      if(!process.env.PLAYWRIGHT_MODULE)throw Error('Falta Playwright');
      const autorizador92={empresaId:1,usuarioId:92,usuario:'u92'};
      const autAplicar=await autorizarCompensacionCxcLab(autorizador92,10,{operacion:'APLICAR',proveedorId:991,clienteId:991,fecha:'2026-12-10',aplicacionesCxp:[{facturaId:991,monto:'400.00'}],aplicacionesCxc:[{facturaId:991,monto:'400.00'}]});
      const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href),browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
      try{
       const context=await browser.newContext();await context.addCookies([{name:'sitsa_session',value:token,url:base,httpOnly:true,sameSite:'Lax'}]);const page=await context.newPage();
       await page.goto(base+'/e/qa/contabilidad/cxc');await page.getByLabel('Entidad',{exact:true}).selectOption('10');await page.getByRole('button',{name:'Compensaciones',exact:true}).click();
       await page.getByLabel('Fecha',{exact:true}).fill('2026-12-10');await page.getByLabel('ID de autorizaci').fill(String(autAplicar.id));await page.getByLabel('ID de proveedor').fill('991');await page.getByLabel('ID de cliente').fill('991');
       await page.getByLabel('Factura CxP').fill('991');await page.getByLabel('Factura CxC').fill('991');await page.getByLabel('Importe GTQ').nth(0).fill('400.00');await page.getByLabel('Importe GTQ').nth(1).fill('400.00');
       const [alta]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/compensaciones-lab?')&&r.request().method()==='POST'),page.getByRole('button',{name:/^Aplicar compensaci/}).click()]);expect(alta.status()).toBe(201);await page.getByRole('status').filter({hasText:'registrada'}).waitFor();
       expect((await facturasPendientesCliente(1,10,991))[0].saldo).toBe('600.00');
       const cartera=await context.request.get(base+'/api/empresas/qa/contabilidad/cxc/cartera-unificada-lab?entidad=10&clienteId=991&moneda=GTQ');expect(cartera.status()).toBe(200);expect((await cartera.json()).filas[0]).toMatchObject({cobrado:'0.00',notas:'0.00',compensado:'400.00',saldo:'600.00'});
       const compId=Number(((await alta.json()) as {id:number}).id);const autRev=await autorizarCompensacionCxcLab(autorizador92,10,{operacion:'REVERTIR',compensacionId:compId,fecha:'2026-12-11',motivo:'Reversion de navegador'});await page.getByLabel('Fecha',{exact:true}).fill('2026-12-11');await page.getByLabel('Motivo').fill('Reversion de navegador');await page.getByLabel('ID de autorizaci').fill(String(autRev.id));
       const [rev]=await Promise.all([page.waitForResponse((r:{url:()=>string;request:()=>{method:()=>string}})=>r.url().includes('/compensaciones-lab?')&&r.request().method()==='PATCH'),page.getByRole('button',{name:/^Revertir compensaci/}).click()]);expect(rev.status()).toBe(200);await page.getByRole('status').filter({hasText:'revertida'}).waitFor();
       expect((await facturasPendientesCliente(1,10,991))[0].saldo).toBe('1000.00');await context.close();
      }finally{await browser.close();}
    }finally{servidor.kill();delete process.env.MIL_CXC_COMPENSACIONES_LAB;}
  },120000);


  it('mantiene el rechazo de cobro bancario USD hasta integrar la diferencia',async()=>{
    await admin.query("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,estado_admin,monto_total,moneda,numero_factura) VALUES(992,1,10,991,'Emitida',100,'USD','F992')");
    const eventosAntes=Number((await rows('SELECT COUNT(*) n FROM cont_eventos'))[0].n),ingresosAntes=Number((await rows('SELECT COUNT(*) n FROM tes_ingresos_lab'))[0].n);
    await expect(registrarCobro(actor,10,{clienteId:991,fechaCobro:'2026-12-10',claveIdempotencia:'usd-pendiente-992',cuentaBancariaId:1,aplicaciones:[{facturaId:992,monto:'100.00'}]})).rejects.toMatchObject({codigo:'MONEDA_NO_SOPORTADA'});
    expect(Number((await rows('SELECT COUNT(*) n FROM cont_eventos'))[0].n)).toBe(eventosAntes);
    expect(Number((await rows('SELECT COUNT(*) n FROM tes_ingresos_lab'))[0].n)).toBe(ingresosAntes);
  });

});
