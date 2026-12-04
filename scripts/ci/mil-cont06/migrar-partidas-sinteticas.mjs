import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes, scryptSync } from 'node:crypto';
import mysql from 'mysql2/promise';

const lab = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio local explícito.');
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${lab}/cliente-sintetico.ini`, 'utf8').replaceAll('\r',''))?.[1];
if (!password) throw Error('Credencial sintética inválida.');
const c = await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico',multipleStatements:true});
try {
  const [[s]] = await c.query('SELECT VERSION() version, @@datadir datadir, @@bind_address binding, @@port port, DATABASE() db');
  if (!String(s.version).startsWith('11.8.9-MariaDB') || String(s.datadir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase() !== `${lab}/datos-sinteticos`.toLowerCase() || s.binding !== '127.0.0.1' || Number(s.port) !== 3407 || s.db !== 'mil06_sintetico') throw Error('Servidor ajeno al laboratorio.');
  const [tablas] = await c.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cont_ejercicios','cont_periodos','cont_control_libro','cont_periodos_operadores','cont_control_diagnosticos','cont_periodos_solicitudes','cont_periodos_historial','cont_periodos_cierres')");
  if (tablas.length !== 0 && tablas.length !== 8) throw Error('Migración contable incompleta; revisar antes de continuar.');
  if (tablas.length === 0) {
    await c.query('ALTER TABLE cont_asientos MODIFY id INT NOT NULL AUTO_INCREMENT, MODIFY creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP');
    await c.query('ALTER TABLE cont_asiento_detalle MODIFY id INT NOT NULL AUTO_INCREMENT');
    await c.query(readFileSync('sql/migrate-2026-08-contabilidad-entidad-integridad.sql','utf8'));
    await c.query(readFileSync('sql/migrate-2026-10-contabilidad-calendario-c3c1.sql','utf8').replaceAll('{{C3C1_SCHEMA}}','mil06_sintetico'));
    await c.query(readFileSync('sql/migrate-2026-10-contabilidad-periodos-c3c2.sql','utf8'));
  }
  // La presencia de tablas por sí sola no acredita una migración terminada.
  const [columns] = await c.query(`SELECT TABLE_NAME tabla,COLUMN_NAME columna,COLUMN_TYPE tipo,IS_NULLABLE nullable,EXTRA extra
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN
    ('cont_asientos','cont_asiento_detalle','cont_periodos','cont_control_libro','cont_periodos_operadores','cont_periodos_solicitudes')`);
  const expectedColumns = [
    ['cont_asientos','id','int(11)','NO','auto_increment'],
    ['cont_asiento_detalle','id','int(11)','NO','auto_increment'],
    ['cont_periodos','version','int(11)','NO',''],
    ['cont_periodos','revision_cierre','int(11)','NO',''],
    ['cont_control_libro','estado','varchar(20)','NO',''],
    ['cont_control_libro','cambios','bigint(20)','NO',''],
    ['cont_periodos_operadores','capacidad','varchar(24)','NO',''],
    ['cont_periodos_solicitudes','estado','varchar(16)','NO',''],
  ];
  if (!expectedColumns.every(([tabla,columna,tipo,nullable,extra]) => columns.some(x => x.tabla === tabla && x.columna === columna && x.tipo === tipo && x.nullable === nullable && String(x.extra).toLowerCase() === extra))) throw Error('Estructura de columnas contables inesperada.');
  const [indexes] = await c.query(`SELECT TABLE_NAME tabla,INDEX_NAME nombre,NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() GROUP BY TABLE_NAME,INDEX_NAME,NON_UNIQUE`);
  const expectedIndexes = [
    ['cont_cuentas','uq_cuenta_entidad','empresa_id,entidad_id,codigo'],
    ['cont_asientos','uq_asiento_entidad','empresa_id,entidad_id,numero'],
    ['cont_periodos','uq_cp_ambito','empresa_id,entidad_id,id'],
    ['cont_periodos_historial','uq_periodos_operacion','empresa_id,entidad_id,operacion'],
    ['cont_periodos_cierres','uq_cierre_revision','empresa_id,entidad_id,periodo_id,revision'],
  ];
  if (!expectedIndexes.every(([tabla,nombre,columnas]) => indexes.some(x => x.tabla === tabla && x.nombre === nombre && Number(x.no_unico) === 0 && x.columnas === columnas))) throw Error('Índices contables inesperados.');
  const [fks] = await c.query(`SELECT TABLE_NAME tabla,CONSTRAINT_NAME nombre,REFERENCED_TABLE_NAME referencia,
    GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) columnas,GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION) destino
    FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_SCHEMA=DATABASE()
    GROUP BY TABLE_NAME,CONSTRAINT_NAME,REFERENCED_TABLE_NAME`);
  const expectedFks = [
    ['cont_cuentas','fk_cont_cuenta_entidad','cont_entidades','empresa_id,entidad_id','empresa_id,id'],
    ['cont_asientos','fk_cont_asiento_entidad','cont_entidades','empresa_id,entidad_id','empresa_id,id'],
    ['cont_cxc','fk_cont_cxc_entidad','cont_entidades','empresa_id,entidad_id','empresa_id,id'],
    ['cont_cxp','fk_cont_cxp_entidad','cont_entidades','empresa_id,entidad_id','empresa_id,id'],
    ['cont_asiento_detalle','fk_cont_detalle_asiento_ambito','cont_asientos','empresa_id,entidad_id,asiento_id','empresa_id,entidad_id,id'],
    ['cont_asiento_detalle','fk_cont_detalle_cuenta_ambito','cont_cuentas','empresa_id,entidad_id,cuenta_id','empresa_id,entidad_id,id'],
    ['cont_periodos','fk_cp_ejercicio','cont_ejercicios','empresa_id,entidad_id,ejercicio_id','empresa_id,entidad_id,id'],
  ];
  if (!expectedFks.every(([tabla,nombre,referencia,columnas,destino]) => fks.some(x => x.tabla === tabla && x.nombre === nombre && x.referencia === referencia && x.columnas === columnas && x.destino === destino))) throw Error('Relaciones contables inesperadas.');
  const [checks] = await c.query("SELECT CONSTRAINT_NAME nombre,CHECK_CLAUSE clausula FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME IN ('ck_cp_estado','ck_cp_version')");
  const estado = checks.find(x => x.nombre === 'ck_cp_estado')?.clausula;
  const version = checks.find(x => x.nombre === 'ck_cp_version')?.clausula;
  if (estado !== "`estado` in ('CONFIGURADO','ABIERTO','CERRADO')" || version !== '`version` >= 0 and `revision_cierre` >= 0') throw Error('Restricciones de períodos inesperadas.');
  const [engines] = await c.query("SELECT TABLE_NAME tabla,ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cont_ejercicios','cont_periodos','cont_control_libro','cont_periodos_operadores','cont_control_diagnosticos','cont_periodos_solicitudes','cont_periodos_historial','cont_periodos_cierres','cont_asientos','cont_asiento_detalle','cont_cuentas')");
  if (engines.length !== 11 || engines.some(x => x.motor !== 'InnoDB')) throw Error('Tablas contables ausentes o sin soporte transaccional.');
  await c.query(`CREATE TABLE IF NOT EXISTS cont_clasificacion_lab (
    empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL,
    grupo VARCHAR(12) NOT NULL, PRIMARY KEY(empresa_id,entidad_id,cuenta_id),
    FOREIGN KEY(empresa_id,entidad_id,cuenta_id) REFERENCES cont_cuentas(empresa_id,entidad_id,id),
    CHECK(grupo IN ('ACTIVO','PASIVO','PATRIMONIO','INGRESO','GASTO'))
  ) ENGINE=InnoDB`);
  await c.query(`CREATE TABLE IF NOT EXISTS cont_asiento_operacion_lab (
    empresa_id INT NOT NULL, entidad_id INT NOT NULL, operacion CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    actor_id INT NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, asiento_id INT NOT NULL,
    PRIMARY KEY(empresa_id,entidad_id,operacion),
    FOREIGN KEY(empresa_id,entidad_id,asiento_id) REFERENCES cont_asientos(empresa_id,entidad_id,id),
    FOREIGN KEY(actor_id) REFERENCES usuarios(id)
  ) ENGINE=InnoDB`);
  const [sesionColumna]=await c.query("SELECT COLUMN_TYPE tipo,IS_NULLABLE nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_asiento_operacion_lab' AND COLUMN_NAME='sesion_id'");
  if(!sesionColumna.length) await c.query('ALTER TABLE cont_asiento_operacion_lab ADD COLUMN sesion_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL');
  else if(sesionColumna.length!==1 || sesionColumna[0].tipo!=='char(36)' || sesionColumna[0].nullable!=='YES') throw Error('Identificador de sesión incompatible.');
  await c.query(`CREATE TABLE IF NOT EXISTS cont_fiscal_autoridad_lab (
    empresa_id INT NOT NULL, usuario_id INT NOT NULL, activo TINYINT NOT NULL,
    PRIMARY KEY(empresa_id,usuario_id), FOREIGN KEY(empresa_id) REFERENCES empresas(id), FOREIGN KEY(usuario_id) REFERENCES usuarios(id), CHECK(activo IN (0,1))
  ) ENGINE=InnoDB`);
  await c.query(`CREATE TABLE IF NOT EXISTS cont_fiscal_autorizacion_lab (
    empresa_id INT NOT NULL, entidad_id INT NOT NULL, usuario_id INT NOT NULL, vigente TINYINT NOT NULL,
    actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY(empresa_id,entidad_id,usuario_id), FOREIGN KEY(empresa_id,entidad_id) REFERENCES cont_entidades(empresa_id,id),
    FOREIGN KEY(usuario_id) REFERENCES usuarios(id), FOREIGN KEY(actualizado_por) REFERENCES usuarios(id), CHECK(vigente IN (0,1))
  ) ENGINE=InnoDB`);
  await c.query(`CREATE TABLE IF NOT EXISTS compras_requerimientos (
    id INT NOT NULL PRIMARY KEY,empresa_id INT NOT NULL,entidad_requirente_id INT NOT NULL,codigo VARCHAR(40) NOT NULL,
    version INT NOT NULL,estado VARCHAR(30) NOT NULL, UNIQUE KEY uq_compra_lab(empresa_id,id),
    FOREIGN KEY(empresa_id,entidad_requirente_id) REFERENCES cont_entidades(empresa_id,id)
  ) ENGINE=InnoDB`);
  await c.query(`CREATE TABLE IF NOT EXISTS compras_requerimiento_lineas (
    id INT NOT NULL PRIMARY KEY,empresa_id INT NOT NULL,requerimiento_id INT NOT NULL,orden INT NOT NULL,
    proveedor_id INT NOT NULL,proveedor_nombre_snapshot VARCHAR(200),repuesto_descripcion VARCHAR(200),
    serie_factura VARCHAR(60),numero_factura VARCHAR(60),total DECIMAL(14,2) NOT NULL,
    FOREIGN KEY(empresa_id,requerimiento_id) REFERENCES compras_requerimientos(empresa_id,id),
    FOREIGN KEY(empresa_id,proveedor_id) REFERENCES compras_proveedores(empresa_id,id)
  ) ENGINE=InnoDB`);
  await c.query(`CREATE TABLE IF NOT EXISTS cont_compra_cxp_lab (
    empresa_id INT NOT NULL,entidad_id INT NOT NULL,requerimiento_id INT NOT NULL,linea_id INT NOT NULL,factura_id INT NOT NULL,
    PRIMARY KEY(empresa_id,entidad_id,requerimiento_id,linea_id),UNIQUE KEY uq_compra_factura_lab(factura_id),
    FOREIGN KEY(factura_id) REFERENCES cxp_facturas(id),FOREIGN KEY(empresa_id,entidad_id) REFERENCES cont_entidades(empresa_id,id)
  ) ENGINE=InnoDB`);
  await c.query(`CREATE TABLE IF NOT EXISTS cont_importacion_origen_lab (
    empresa_id INT NOT NULL,entidad_id INT NOT NULL,origen VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,asiento_id INT NOT NULL,actor_id INT NOT NULL,
    creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(empresa_id,entidad_id,origen),UNIQUE KEY uq_importacion_asiento_lab(asiento_id),
    FOREIGN KEY(empresa_id,entidad_id,asiento_id) REFERENCES cont_asientos(empresa_id,entidad_id,id),FOREIGN KEY(actor_id) REFERENCES usuarios(id)
  ) ENGINE=InnoDB`);
  const [importTabla]=await c.query("SELECT ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_importacion_origen_lab'");
  const [importClaves]=await c.query("SELECT INDEX_NAME nombre,NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_importacion_origen_lab' GROUP BY INDEX_NAME,NON_UNIQUE");
  const [importFks]=await c.query("SELECT REFERENCED_TABLE_NAME destino,GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) columnas,GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION) referidas FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_importacion_origen_lab' AND REFERENCED_TABLE_SCHEMA=DATABASE() GROUP BY CONSTRAINT_NAME,REFERENCED_TABLE_NAME");
  if(importTabla.length!==1||importTabla[0].motor!=='InnoDB'||!importClaves.some(x=>x.nombre==='PRIMARY'&&Number(x.no_unico)===0&&x.columnas==='empresa_id,entidad_id,origen')||!importClaves.some(x=>x.nombre==='uq_importacion_asiento_lab'&&Number(x.no_unico)===0&&x.columnas==='asiento_id')||!importFks.some(x=>x.destino==='cont_asientos'&&x.columnas==='empresa_id,entidad_id,asiento_id'&&x.referidas==='empresa_id,entidad_id,id')||!importFks.some(x=>x.destino==='usuarios'&&x.columnas==='actor_id'&&x.referidas==='id'))throw Error('Estructura de importación sintética incompatible.');
  await c.query(`CREATE TABLE IF NOT EXISTS cont_apertura_lab (
    empresa_id INT NOT NULL,entidad_id INT NOT NULL,asiento_id INT NOT NULL,actor_id INT NOT NULL,
    PRIMARY KEY(empresa_id,entidad_id),UNIQUE KEY uq_apertura_asiento_lab(asiento_id),
    FOREIGN KEY(empresa_id,entidad_id,asiento_id) REFERENCES cont_asientos(empresa_id,entidad_id,id),FOREIGN KEY(actor_id) REFERENCES usuarios(id)
  ) ENGINE=InnoDB`);
  const [aperturaTabla]=await c.query("SELECT ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_apertura_lab'");
  const [aperturaClaves]=await c.query("SELECT INDEX_NAME nombre,NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_apertura_lab' GROUP BY INDEX_NAME,NON_UNIQUE");
  const [aperturaFks]=await c.query("SELECT REFERENCED_TABLE_NAME destino,GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) columnas,GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION) referidas FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_apertura_lab' AND REFERENCED_TABLE_SCHEMA=DATABASE() GROUP BY CONSTRAINT_NAME,REFERENCED_TABLE_NAME");
  if(aperturaTabla.length!==1||aperturaTabla[0].motor!=='InnoDB'||!aperturaClaves.some(x=>x.nombre==='PRIMARY'&&Number(x.no_unico)===0&&x.columnas==='empresa_id,entidad_id')||!aperturaClaves.some(x=>x.nombre==='uq_apertura_asiento_lab'&&Number(x.no_unico)===0&&x.columnas==='asiento_id')||!aperturaFks.some(x=>x.destino==='cont_asientos'&&x.columnas==='empresa_id,entidad_id,asiento_id'&&x.referidas==='empresa_id,entidad_id,id')||!aperturaFks.some(x=>x.destino==='usuarios'&&x.columnas==='actor_id'&&x.referidas==='id'))throw Error('Estructura de apertura sintética incompatible.');
  const [importColumnas]=await c.query("SELECT TABLE_NAME tabla,COLUMN_NAME nombre,COLUMN_TYPE tipo,IS_NULLABLE nulo,COLLATION_NAME colacion FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cont_importacion_origen_lab','cont_apertura_lab')");
  const importEsperadas=[['cont_importacion_origen_lab','empresa_id','int(11)','NO'],['cont_importacion_origen_lab','entidad_id','int(11)','NO'],['cont_importacion_origen_lab','origen','varchar(100)','NO'],['cont_importacion_origen_lab','huella','char(64)','NO'],['cont_importacion_origen_lab','asiento_id','int(11)','NO'],['cont_importacion_origen_lab','actor_id','int(11)','NO'],['cont_importacion_origen_lab','creado_en','datetime','NO'],['cont_apertura_lab','empresa_id','int(11)','NO'],['cont_apertura_lab','entidad_id','int(11)','NO'],['cont_apertura_lab','asiento_id','int(11)','NO'],['cont_apertura_lab','actor_id','int(11)','NO']];
  if(importColumnas.length!==importEsperadas.length||!importEsperadas.every(([tabla,nombre,tipo,nulo])=>importColumnas.some(x=>x.tabla===tabla&&x.nombre===nombre&&x.tipo===tipo&&x.nulo===nulo))||!['origen','huella'].every(nombre=>importColumnas.some(x=>x.tabla==='cont_importacion_origen_lab'&&x.nombre===nombre&&x.colacion==='ascii_bin')))throw Error('Columnas de importación o apertura incompatibles.');
  await c.query(`CREATE TABLE IF NOT EXISTS cont_importacion_vista_lab (
    token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT NOT NULL,actor_id INT NOT NULL,
    sesion_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,tipo VARCHAR(10) NOT NULL,huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    estado VARCHAR(12) NOT NULL DEFAULT 'PREVISTA',expira_en DATETIME NOT NULL,resultado LONGTEXT NULL,creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(empresa_id,entidad_id) REFERENCES cont_entidades(empresa_id,id),FOREIGN KEY(actor_id) REFERENCES usuarios(id),
    CHECK(tipo IN ('historico','apertura')),CHECK((estado='PREVISTA' AND resultado IS NULL) OR (estado='CONFIRMADA' AND resultado IS NOT NULL))
  ) ENGINE=InnoDB`);
  const [vistaTabla]=await c.query("SELECT ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_importacion_vista_lab'");
  const [vistaCols]=await c.query("SELECT COLUMN_NAME nombre,COLUMN_TYPE tipo,IS_NULLABLE nulo,COLLATION_NAME colacion FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_importacion_vista_lab'");
  const [vistaIdx]=await c.query("SELECT INDEX_NAME nombre,NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_importacion_vista_lab' GROUP BY INDEX_NAME,NON_UNIQUE");
  const [vistaFks]=await c.query("SELECT REFERENCED_TABLE_NAME destino,GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) columnas,GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION) referidas FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_importacion_vista_lab' AND REFERENCED_TABLE_SCHEMA=DATABASE() GROUP BY CONSTRAINT_NAME,REFERENCED_TABLE_NAME");
  const [vistaChecks]=await c.query("SELECT CHECK_CLAUSE clausula FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='cont_importacion_vista_lab'");
  const checksEsperados=["`tipo` in ('historico','apertura')","`estado` = 'PREVISTA' and `resultado` is null or `estado` = 'CONFIRMADA' and `resultado` is not null"];
  if(vistaChecks.length!==checksEsperados.length||!checksEsperados.every(clausula=>vistaChecks.some(x=>x.clausula===clausula)))throw Error('Restricciones de vista previa incompatibles.');
  if(vistaTabla.length!==1||vistaTabla[0].motor!=='InnoDB'||!vistaIdx.some(x=>x.nombre==='PRIMARY'&&Number(x.no_unico)===0&&x.columnas==='token')||!vistaFks.some(x=>x.destino==='cont_entidades'&&x.columnas==='empresa_id,entidad_id'&&x.referidas==='empresa_id,id')||!vistaFks.some(x=>x.destino==='usuarios'&&x.columnas==='actor_id'&&x.referidas==='id')||!vistaChecks.some(x=>String(x.clausula).includes('historico')&&String(x.clausula).includes('apertura'))||!vistaChecks.some(x=>String(x.clausula).includes('PREVISTA')&&String(x.clausula).includes('CONFIRMADA'))||![['token','char(36)','NO'],['empresa_id','int(11)','NO'],['entidad_id','int(11)','NO'],['actor_id','int(11)','NO'],['sesion_id','char(36)','NO'],['tipo','varchar(10)','NO'],['huella','char(64)','NO'],['estado','varchar(12)','NO'],['expira_en','datetime','NO'],['resultado','longtext','YES'],['creado_en','datetime','NO']].every(([nombre,tipo,nulo])=>vistaCols.some(x=>x.nombre===nombre&&x.tipo===tipo&&x.nulo===nulo))||vistaCols.length!==11||!['token','sesion_id','huella'].every(nombre=>vistaCols.some(x=>x.nombre===nombre&&x.colacion==='ascii_bin')))throw Error('Estructura de vista previa sintética incompatible.');
  await c.query(`CREATE TABLE IF NOT EXISTS cont_banco_mov_lab (
    empresa_id INT NOT NULL,entidad_id INT NOT NULL,banco_id INT NOT NULL,externo VARCHAR(60) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    fecha DATE NOT NULL,importe DECIMAL(14,2) NOT NULL,tipo VARCHAR(20) NOT NULL,referencia VARCHAR(100) NOT NULL,reversa_de VARCHAR(60) CHARACTER SET ascii COLLATE ascii_bin NULL,
    PRIMARY KEY(empresa_id,entidad_id,banco_id,externo),FOREIGN KEY(empresa_id,entidad_id) REFERENCES cont_entidades(empresa_id,id),FOREIGN KEY(banco_id) REFERENCES cont_cuentas_bancarias(id)
  ) ENGINE=InnoDB`);
  await c.query(`CREATE TABLE IF NOT EXISTS cont_banco_conciliacion_lab (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT NOT NULL,banco_id INT NOT NULL,externo VARCHAR(60) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    detalle_id INT NOT NULL,estado VARCHAR(12) NOT NULL,creado_por INT NOT NULL,reversado_por INT NULL,motivo_reversion VARCHAR(500) NULL,
    activa TINYINT AS (CASE WHEN estado='ACTIVA' THEN 1 ELSE NULL END) PERSISTENT,
    UNIQUE KEY uq_banco_mov_activo(empresa_id,entidad_id,banco_id,externo,activa),UNIQUE KEY uq_banco_det_activo(empresa_id,entidad_id,detalle_id,activa),
    FOREIGN KEY(empresa_id,entidad_id,banco_id,externo) REFERENCES cont_banco_mov_lab(empresa_id,entidad_id,banco_id,externo),
    FOREIGN KEY(detalle_id) REFERENCES cont_asiento_detalle(id),FOREIGN KEY(creado_por) REFERENCES usuarios(id),FOREIGN KEY(reversado_por) REFERENCES usuarios(id),
    CHECK(estado IN ('ACTIVA','REVERSADA'))
  ) ENGINE=InnoDB`);
  const [bancoMotores]=await c.query("SELECT TABLE_NAME tabla,ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cont_banco_mov_lab','cont_banco_conciliacion_lab','cont_compra_cxp_lab')");
  if(bancoMotores.length!==3||bancoMotores.some(t=>t.motor!=='InnoDB'))throw Error('Tablas sintéticas de compras o bancos sin soporte transaccional.');
  let [indicesBanco]=await c.query("SELECT INDEX_NAME nombre,NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_banco_conciliacion_lab' GROUP BY INDEX_NAME,NON_UNIQUE");
  const anterior=indicesBanco.find(i=>i.nombre==='uq_banco_det_activo'&&Number(i.no_unico)===0&&i.columnas==='empresa_id,entidad_id,banco_id,detalle_id,activa');
  if(anterior){
    const [duplicadas]=await c.query("SELECT empresa_id,entidad_id,detalle_id FROM cont_banco_conciliacion_lab WHERE estado='ACTIVA' GROUP BY empresa_id,entidad_id,detalle_id HAVING COUNT(*)>1 LIMIT 1");
    if(duplicadas.length)throw Error('Una línea tiene conciliaciones activas en varias cuentas: revisar antes de actualizar.');
    await c.query('ALTER TABLE cont_banco_conciliacion_lab DROP INDEX uq_banco_det_activo, ADD UNIQUE KEY uq_banco_det_activo(empresa_id,entidad_id,detalle_id,activa)');
    [indicesBanco]=await c.query("SELECT INDEX_NAME nombre,NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_banco_conciliacion_lab' GROUP BY INDEX_NAME,NON_UNIQUE");
  }
  if(![['uq_banco_mov_activo','empresa_id,entidad_id,banco_id,externo,activa'],['uq_banco_det_activo','empresa_id,entidad_id,detalle_id,activa']].every(([nombre,columnas])=>indicesBanco.some(i=>i.nombre===nombre&&Number(i.no_unico)===0&&i.columnas===columnas)))throw Error('Índices de conciliación sintética incompatibles.');
  const [columnaActiva]=await c.query("SELECT EXTRA extra,GENERATION_EXPRESSION expresion FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_banco_conciliacion_lab' AND COLUMN_NAME='activa'");
  if(columnaActiva.length!==1||!String(columnaActiva[0].extra).includes('STORED GENERATED')||!String(columnaActiva[0].expresion).includes('ACTIVA'))throw Error('Control de unicidad de conciliación sintética incompatible.');
  await c.query("INSERT IGNORE INTO compras_requerimientos (id,empresa_id,entidad_requirente_id,codigo,version,estado) VALUES (1,1,5,'COMPRA-SINT-001',1,'Autorizada')");
  await c.query("INSERT IGNORE INTO compras_requerimiento_lineas (id,empresa_id,requerimiento_id,orden,proveedor_id,proveedor_nombre_snapshot,repuesto_descripcion,serie_factura,numero_factura,total) VALUES (1,1,1,1,3,'Proveedor sintetico','Insumo sintetico','LAB','COMPRA-001',112.00)");
  await c.query("INSERT INTO usuario_modulo (usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) SELECT 93,NULL,'compras_requerimientos',1,0,0,0 WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=93 AND empresa_id IS NULL AND modulo='compras_requerimientos')");
  const tablasLab=['cont_clasificacion_lab','cont_asiento_operacion_lab','cont_fiscal_autoridad_lab','cont_fiscal_autorizacion_lab'];
  const [motoresLab]=await c.query('SELECT TABLE_NAME tabla,ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)',[tablasLab]);
  if(motoresLab.length!==tablasLab.length||motoresLab.some(t=>t.motor!=='InnoDB'))throw Error('Tablas de laboratorio incompletas o sin transacciones.');
  const [clavesLab]=await c.query("SELECT TABLE_NAME tabla,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND INDEX_NAME='PRIMARY' AND TABLE_NAME IN (?) GROUP BY TABLE_NAME",[tablasLab]);
  const primarias=[['cont_clasificacion_lab','empresa_id,entidad_id,cuenta_id'],['cont_asiento_operacion_lab','empresa_id,entidad_id,operacion'],['cont_fiscal_autoridad_lab','empresa_id,usuario_id'],['cont_fiscal_autorizacion_lab','empresa_id,entidad_id,usuario_id']];
  if(!primarias.every(([tabla,columnas])=>clavesLab.some(x=>x.tabla===tabla&&x.columnas===columnas)))throw Error('Claves del laboratorio incompatibles.');
  const [relacionesLab]=await c.query(`SELECT TABLE_NAME tabla,REFERENCED_TABLE_NAME destino,GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) columnas,GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION) referidas FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?) GROUP BY TABLE_NAME,CONSTRAINT_NAME,REFERENCED_TABLE_NAME`,[tablasLab]);
  const esperadasLab=[['cont_clasificacion_lab','cont_cuentas','empresa_id,entidad_id,cuenta_id','empresa_id,entidad_id,id'],['cont_asiento_operacion_lab','cont_asientos','empresa_id,entidad_id,asiento_id','empresa_id,entidad_id,id'],['cont_asiento_operacion_lab','usuarios','actor_id','id'],['cont_fiscal_autoridad_lab','empresas','empresa_id','id'],['cont_fiscal_autoridad_lab','usuarios','usuario_id','id'],['cont_fiscal_autorizacion_lab','cont_entidades','empresa_id,entidad_id','empresa_id,id'],['cont_fiscal_autorizacion_lab','usuarios','usuario_id','id'],['cont_fiscal_autorizacion_lab','usuarios','actualizado_por','id']];
  if(!esperadasLab.every(([tabla,destino,columnas,referidas])=>relacionesLab.some(x=>x.tabla===tabla&&x.destino===destino&&x.columnas===columnas&&x.referidas===referidas)))throw Error('Relaciones del laboratorio incompatibles.');
  const [columnasLab]=await c.query('SELECT TABLE_NAME tabla,COLUMN_NAME columna,COLUMN_TYPE tipo,IS_NULLABLE nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)',[tablasLab]);
  const esperadasColumnas=[['cont_clasificacion_lab','grupo','varchar(12)'],['cont_asiento_operacion_lab','operacion','char(36)'],['cont_asiento_operacion_lab','huella','char(64)'],['cont_fiscal_autoridad_lab','activo','tinyint(4)'],['cont_fiscal_autorizacion_lab','vigente','tinyint(4)'],['cont_fiscal_autorizacion_lab','actualizado_por','int(11)']];
  if(!esperadasColumnas.every(([tabla,columna,tipo])=>columnasLab.some(x=>x.tabla===tabla&&x.columna===columna&&x.tipo===tipo&&x.nullable==='NO')))throw Error('Columnas del laboratorio incompatibles.');
  await c.beginTransaction();
  try {
    const [autoridad] = await c.query("INSERT IGNORE INTO cont_fiscal_autoridad_lab (empresa_id,usuario_id,activo) VALUES (1,93,1)");
    if (autoridad.affectedRows) await c.query("INSERT INTO auditoria (empresa_id,usuario,accion,modulo,detalle) VALUES (1,'sistema_sintetico','fiscal_autoridad_inicial_lab','contabilidad','Autoridad sintética inicial: usuario #93.')");
    await c.commit();
  } catch(e) { await c.rollback(); throw e; }
  await c.query("INSERT INTO cont_ejercicios (empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,creado_por) SELECT 1,5,'SINT2026','2026-01-01','2026-12-31',93 WHERE NOT EXISTS (SELECT 1 FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=5 AND codigo='SINT2026')");
  await c.query("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,creado_por) SELECT 1,5,e.id,'SINT2026',1,'2026-01-01','2026-12-31',93 FROM cont_ejercicios e WHERE e.empresa_id=1 AND e.entidad_id=5 AND e.codigo='SINT2026' AND NOT EXISTS (SELECT 1 FROM cont_periodos p WHERE p.empresa_id=1 AND p.entidad_id=5 AND p.ejercicio_id=e.id AND p.codigo='SINT2026')");
  const credential=`${lab}/acceso-revisor.txt`;
  const [[reviewer]] = await c.query("SELECT password_hash FROM usuarios WHERE id=94 AND username='limitado_qa' AND activo=1");
  if (!reviewer) throw Error('Revisor sintético no disponible.');
  if (!reviewer.password_hash) {
    let clave;
    if (existsSync(credential)) clave=/^Clave sintética: ([A-Za-z0-9_-]+)$/m.exec(readFileSync(credential,'utf8').replaceAll('\r',''))?.[1];
    else { clave=randomBytes(18).toString('base64url');writeFileSync(credential,`Usuario sintético: limitado_qa\nClave sintética: ${clave}\n`,{flag:'wx'}); }
    if(!clave) throw Error('Credencial de revisor inválida.');
    const salt=randomBytes(32).toString('hex'),hash=scryptSync(clave,salt,64).toString('hex');
    await c.execute('UPDATE usuarios SET password_hash=?,salt=? WHERE id=94 AND password_hash IS NULL',[hash,salt]);
  } else if (!existsSync(credential)) throw Error('Falta la credencial del revisor sintético existente.');
  const capacidades=['contabilidad_calendario_ver','cont_periodos_abrir','cont_periodos_cerrar','cont_periodos_reabrir_solicitar','cont_periodos_reabrir_aprobar','cont_periodos_diagnosticar','cont_periodos_activar_solicitar','cont_periodos_activar_aprobar','cont_periodos_operadores'];
  for(const usuario of [93,94]) for(const modulo of capacidades) await c.execute('INSERT INTO usuario_modulo (usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) SELECT ?,NULL,?,1,0,0,0 WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=? AND empresa_id IS NULL AND modulo=?)',[usuario,modulo,usuario,modulo]);
  await c.query('INSERT IGNORE INTO cont_control_libro (empresa_id,entidad_id) VALUES (1,5)');
  let creados=0;
  for(const usuario of [93,94]) for(const capacidad of ['abrir','cerrar','reabrir_solicitar','reabrir_aprobar','diagnosticar','activar_solicitar','activar_aprobar']) {const [r]=await c.execute('INSERT IGNORE INTO cont_periodos_operadores (empresa_id,entidad_id,usuario_id,capacidad,activo,otorgado_por) VALUES (1,5,?,?,1,?)',[usuario,capacidad,usuario===93?94:93]);creados+=r.affectedRows;}
  if(creados) await c.execute('UPDATE cont_control_libro SET operadores_version=operadores_version+1 WHERE empresa_id=1 AND entidad_id=5');
  console.log('Migraciones sintéticas de partidas y períodos disponibles.');
} finally { await c.end(); }
