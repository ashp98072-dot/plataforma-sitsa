-- =====================================================================================================================
-- REP-SEM-03 · BORRADOR 001 v2 · Modelo de datos de reportes semanales (rep_*)
--
-- ESTADO: BORRADOR PARA AUDITORÍA. NO es una migración aprobada, NO está en sql/, NO debe ejecutarse en ninguna base
-- real (Hostinger, producción, laboratorios activos). Se valida únicamente en bases SINTÉTICAS DESECHABLES
-- (scripts/ci/rep-sem + .github/workflows/rep-sem-mariadb.yml).
--
-- Cambios respecto de REP-SEM-02 (hallazgo REP-H01, aislamiento y coherencia):
--  * rep_linea_facturas y rep_operaciones llevan entidad_id y reporte_id; la factura se enlaza con la FK compuesta
--    (empresa_id, entidad_id, factura_id) -> fact_facturas(uq_factura_ambito), índice UNIQUE que YA existe en main
--    (sql/migrate-2026-10-fel-2a-modelo.sql). Un vínculo no puede apuntar a una factura de otra empresa ni de otra entidad.
--  * La entidad del vínculo debe ser la del reporte: FK (empresa_id, entidad_id, reporte_id) -> rep_reportes.
--  * La línea pertenece al reporte y comparte con él cliente y plantilla (FKs compuestas con columnas denormalizadas).
--  * La tarifa de una línea es del mismo cliente; la categoría es una de las admitidas por la plantilla.
--  * La plantilla de un reporte es del mismo cliente; la entidad de un reporte es una de las admitidas por su plantilla.
--  * Un reporte de reemplazo es del mismo cliente que el reemplazado.
--
-- Límites que la base NO puede expresar (no existe el UNIQUE destino y no se modifican tablas existentes): que el cliente
-- del viaje (tms_planes_viaje.cliente_id) sea el del reporte, que fact_facturas.cliente_id corresponda al cliente TMS del
-- reporte (puente clientes.tms_cliente_id) y la referencia polimórfica de rep_linea_evidencias. Se cubren con el servicio,
-- con las consultas de verificación V7-V8 (docs REP-SEM-02-02 §5 y REP-SEM-03-00; V9 de evidencias queda PENDIENTE) y con pruebas negativas.
--
-- Entidad nula: si una empresa no tiene entidades contables, rep_reportes.entidad_id es NULL y las FKs con entidad no se
-- evalúan (MATCH SIMPLE). Por eso rep_linea_facturas y rep_operaciones exigen entidad_id NOT NULL: sin entidad no hay vínculo.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Catálogos y plantillas
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rep_categorias_servicio (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  codigo VARCHAR(40) NOT NULL,
  nombre VARCHAR(120) NOT NULL,
  activa TINYINT(1) NOT NULL DEFAULT 1,
  creado_por INT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_repcat_codigo (empresa_id, codigo),
  UNIQUE KEY uq_repcat_empresa_id (empresa_id, id),
  CONSTRAINT fk_repcat_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Plantilla INMUTABLE una vez VIGENTE (regla de aplicación + prueba): un cambio crea una versión nueva.
CREATE TABLE IF NOT EXISTS rep_plantillas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  cliente_tms_id INT NOT NULL,
  codigo VARCHAR(40) NOT NULL,
  version INT NOT NULL DEFAULT 1,
  nombre VARCHAR(120) NOT NULL,
  estado ENUM('BORRADOR','VIGENTE','RETIRADA') NOT NULL DEFAULT 'BORRADOR',
  periodo_tipo ENUM('SEMANA','QUINCENA','MES','RANGO') NOT NULL DEFAULT 'RANGO',
  -- Máscara de días esperados (lun=1, mar=2, mié=4, jue=8, vie=16, sáb=32, dom=64). SOLO genera advertencias.
  dias_esperados TINYINT UNSIGNED NOT NULL DEFAULT 31,
  modo_calculo_defecto ENUM('TARIFA_FIJA','POR_KM','MANUAL_AUTORIZADO') NOT NULL DEFAULT 'TARIFA_FIJA',
  -- POR_LINEA = nunca se asume: cada línea declara si el IVA va incluido o agregado (criterio FACT-4).
  iva_tratamiento ENUM('INCLUIDO','AGREGADO','POR_LINEA') NOT NULL DEFAULT 'POR_LINEA',
  exige_categoria TINYINT(1) NOT NULL DEFAULT 0,
  exige_tamano TINYINT(1) NOT NULL DEFAULT 0,
  -- D-SEG-2: separación de funciones configurable por plantilla; desactivada hasta decisión de Administración.
  segregacion_funciones TINYINT(1) NOT NULL DEFAULT 0,
  columnas_json JSON NOT NULL,
  formato_exportacion VARCHAR(40) NULL,
  creado_por INT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_repplt_version (empresa_id, cliente_tms_id, codigo, version),
  UNIQUE KEY uq_repplt_empresa_id (empresa_id, id),
  UNIQUE KEY uq_repplt_ambito_cliente (empresa_id, cliente_tms_id, id),
  CONSTRAINT ck_repplt_json CHECK (JSON_VALID(columnas_json)),
  CONSTRAINT ck_repplt_version CHECK (version >= 1),
  CONSTRAINT fk_repplt_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_repplt_cliente FOREIGN KEY (empresa_id, cliente_tms_id) REFERENCES tms_clientes(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS rep_plantilla_categorias (
  empresa_id INT NOT NULL,
  plantilla_id INT NOT NULL,
  categoria_id INT NOT NULL,
  PRIMARY KEY (empresa_id, plantilla_id, categoria_id),
  CONSTRAINT fk_repplc_plantilla FOREIGN KEY (empresa_id, plantilla_id) REFERENCES rep_plantillas(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_repplc_categoria FOREIGN KEY (empresa_id, categoria_id) REFERENCES rep_categorias_servicio(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS rep_plantilla_requisitos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  plantilla_id INT NOT NULL,
  tipo VARCHAR(40) NOT NULL,
  obligatorio TINYINT(1) NOT NULL DEFAULT 1,
  bloquea_en ENUM('APROBACION','FACTURACION') NOT NULL DEFAULT 'APROBACION',
  UNIQUE KEY uq_repplr_tipo (plantilla_id, tipo),
  CONSTRAINT fk_repplr_plantilla FOREIGN KEY (empresa_id, plantilla_id) REFERENCES rep_plantillas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Entidades emisoras (libros contables) que una plantilla puede usar. Un reporte solo puede elegir entre estas.
CREATE TABLE IF NOT EXISTS rep_plantilla_entidades (
  empresa_id INT NOT NULL,
  plantilla_id INT NOT NULL,
  entidad_id INT NOT NULL,
  PRIMARY KEY (empresa_id, plantilla_id, entidad_id),
  CONSTRAINT fk_repple_plantilla FOREIGN KEY (empresa_id, plantilla_id) REFERENCES rep_plantillas(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_repple_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Tarifas con vigencia (sin traslape garantizado por la base)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rep_tarifas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  cliente_tms_id INT NOT NULL,
  ruta_id INT NOT NULL DEFAULT 0,
  tamano_codigo VARCHAR(20) NOT NULL DEFAULT '',
  modo ENUM('FIJA','POR_KM') NOT NULL,
  monto DECIMAL(14,4) NOT NULL,
  moneda CHAR(3) NOT NULL DEFAULT 'GTQ',
  vigente_desde DATE NOT NULL,
  vigente_hasta_excl DATE NOT NULL DEFAULT '9999-12-31',
  motivo VARCHAR(300) NULL,
  creado_por INT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PERIOD FOR vigencia (vigente_desde, vigente_hasta_excl),
  UNIQUE KEY uq_reptar_sin_traslape (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, moneda, vigencia WITHOUT OVERLAPS),
  UNIQUE KEY uq_reptar_empresa_id (empresa_id, id),
  UNIQUE KEY uq_reptar_ambito_cliente (empresa_id, cliente_tms_id, id),
  CONSTRAINT ck_reptar_monto CHECK (monto > 0),
  CONSTRAINT ck_reptar_periodo CHECK (vigente_hasta_excl > vigente_desde),
  CONSTRAINT fk_reptar_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_reptar_cliente FOREIGN KEY (empresa_id, cliente_tms_id) REFERENCES tms_clientes(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Reportes
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rep_reportes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  cliente_tms_id INT NOT NULL,
  plantilla_id INT NOT NULL,
  entidad_id INT NULL,
  periodo_desde DATE NOT NULL,
  periodo_hasta DATE NOT NULL,
  estado ENUM('BORRADOR','EN_REVISION','APROBADO','ANULADO') NOT NULL DEFAULT 'BORRADOR',
  reemplaza_reporte_id INT NULL,
  -- REP-SEM-05 (F3): número visible y único por empresa, asignado desde rep_secuencias en la misma transacción que crea el reporte. NULL solo para filas anteriores a F3.
  numero VARCHAR(30) NULL,
  version_fila INT NOT NULL DEFAULT 1,
  aprobado_total DECIMAL(14,2) NULL,
  aprobado_huella CHAR(64) NULL,
  aprobado_por INT NULL,
  aprobado_en DATETIME NULL,
  advertencias_json JSON NULL,
  anulado_por INT NULL,
  anulado_en DATETIME NULL,
  anulado_motivo VARCHAR(300) NULL,
  clave_envio VARCHAR(64) NOT NULL,
  huella_creacion CHAR(64) NOT NULL,
  creado_por INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_reprep_clave (empresa_id, clave_envio),
  UNIQUE KEY uq_reprep_numero (empresa_id, numero),
  UNIQUE KEY uq_reprep_empresa_id (empresa_id, id),
  UNIQUE KEY uq_reprep_ambito_entidad (empresa_id, entidad_id, id),
  UNIQUE KEY uq_reprep_ambito_cliente (empresa_id, cliente_tms_id, id),
  UNIQUE KEY uq_reprep_ambito_plantilla (empresa_id, plantilla_id, id),
  KEY idx_reprep_cliente_periodo (empresa_id, cliente_tms_id, periodo_desde, periodo_hasta),
  KEY idx_reprep_estado (empresa_id, estado),
  CONSTRAINT ck_reprep_json CHECK (advertencias_json IS NULL OR JSON_VALID(advertencias_json)),
  CONSTRAINT ck_reprep_periodo CHECK (periodo_hasta >= periodo_desde AND DATEDIFF(periodo_hasta, periodo_desde) <= 62),
  CONSTRAINT ck_reprep_aprobado CHECK (estado <> 'APROBADO' OR (aprobado_huella IS NOT NULL AND aprobado_por IS NOT NULL AND aprobado_total IS NOT NULL)),
  CONSTRAINT ck_reprep_anulado CHECK (estado <> 'ANULADO' OR (anulado_motivo IS NOT NULL AND anulado_por IS NOT NULL)),
  CONSTRAINT fk_reprep_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_reprep_cliente FOREIGN KEY (empresa_id, cliente_tms_id) REFERENCES tms_clientes(empresa_id, id) ON DELETE RESTRICT,
  -- La plantilla debe ser del MISMO cliente que el reporte.
  CONSTRAINT fk_reprep_plantilla FOREIGN KEY (empresa_id, cliente_tms_id, plantilla_id) REFERENCES rep_plantillas(empresa_id, cliente_tms_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_reprep_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  -- La entidad debe ser una de las admitidas por la plantilla (no se evalúa si entidad_id es NULL).
  CONSTRAINT fk_reprep_entidad_admitida FOREIGN KEY (empresa_id, plantilla_id, entidad_id) REFERENCES rep_plantilla_entidades(empresa_id, plantilla_id, entidad_id) ON DELETE RESTRICT,
  -- Un reporte de reemplazo es del mismo cliente que el reemplazado.
  CONSTRAINT fk_reprep_reemplaza FOREIGN KEY (empresa_id, cliente_tms_id, reemplaza_reporte_id) REFERENCES rep_reportes(empresa_id, cliente_tms_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Líneas (una por viaje). UNIQUE(plan_vigente_id): un viaje en a lo sumo UNA línea vigente de cualquier reporte.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rep_reporte_lineas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  reporte_id INT NOT NULL,
  -- Denormalizados desde el reporte para poder expresar coherencia con FKs compuestas.
  cliente_tms_id INT NOT NULL,
  plantilla_id INT NOT NULL,
  plan_id INT NOT NULL,
  orden SMALLINT NOT NULL DEFAULT 0,
  vigente TINYINT(1) NOT NULL DEFAULT 1,
  plan_vigente_id INT AS (CASE WHEN vigente = 1 THEN plan_id ELSE NULL END) PERSISTENT,
  retirada_motivo VARCHAR(300) NULL,
  retirada_por INT NULL,
  retirada_en DATETIME NULL,
  plan_codigo VARCHAR(80) NOT NULL,
  fecha_servicio DATE NOT NULL,
  estado_viaje VARCHAR(30) NOT NULL,
  placa VARCHAR(20) NULL,
  piloto_nombre VARCHAR(200) NULL,
  auxiliar_nombre VARCHAR(200) NULL,
  ruta_codigo VARCHAR(40) NULL,
  origen VARCHAR(200) NULL,
  destino VARCHAR(300) NULL,
  puntos_origen VARCHAR(1000) NULL,
  tamano_sugerido VARCHAR(20) NULL,
  km_origen INT NULL,
  sincronizada_en DATETIME NOT NULL,
  puntos_final VARCHAR(1000) NULL,
  tamano_codigo VARCHAR(20) NULL,
  categoria_id INT NULL,
  km_final INT NULL,
  -- REP-SEM-05 (F3): NULL = «sin tarifar». Un borrador NO inventa tarifas ni montos; los CHECK de abajo se cumplen con NULL.
  modo_calculo ENUM('TARIFA_FIJA','POR_KM','MANUAL_AUTORIZADO') NULL,
  tarifa_origen ENUM('REP_TARIFA','TARIFA_COMERCIAL_PLAN','MANUAL') NULL,
  tarifa_id INT NULL,
  tarifa_unitaria DECIMAL(14,4) NULL,
  monto_calculado DECIMAL(14,2) NULL,
  monto_final DECIMAL(14,2) NULL,
  moneda CHAR(3) NOT NULL DEFAULT 'GTQ',
  precio_incluye_iva TINYINT(1) NULL,
  ajustada TINYINT(1) NOT NULL DEFAULT 0,
  version_fila INT NOT NULL DEFAULT 1,
  creado_por INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_replin_plan_vigente (plan_vigente_id),
  UNIQUE KEY uq_replin_empresa_id (empresa_id, id),
  UNIQUE KEY uq_replin_ambito_reporte (empresa_id, reporte_id, id),
  KEY idx_replin_reporte (empresa_id, reporte_id, vigente, orden),
  KEY idx_replin_plan (empresa_id, plan_id),
  CONSTRAINT ck_replin_montos CHECK (monto_final >= 0 AND monto_calculado >= 0),
  CONSTRAINT ck_replin_km CHECK (km_final IS NULL OR km_final >= 0),
  CONSTRAINT ck_replin_ajuste CHECK (ajustada = 1 OR monto_final = monto_calculado),
  CONSTRAINT ck_replin_retiro CHECK (vigente = 1 OR (retirada_motivo IS NOT NULL AND retirada_por IS NOT NULL)),
  CONSTRAINT ck_replin_manual CHECK (modo_calculo <> 'MANUAL_AUTORIZADO' OR ajustada = 1),
  CONSTRAINT fk_replin_reporte_cliente FOREIGN KEY (empresa_id, cliente_tms_id, reporte_id) REFERENCES rep_reportes(empresa_id, cliente_tms_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_replin_reporte_plantilla FOREIGN KEY (empresa_id, plantilla_id, reporte_id) REFERENCES rep_reportes(empresa_id, plantilla_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_replin_plan FOREIGN KEY (empresa_id, plan_id) REFERENCES tms_planes_viaje(empresa_id, id) ON DELETE RESTRICT,
  -- La categoría debe ser una de las admitidas por la plantilla del reporte.
  CONSTRAINT fk_replin_categoria FOREIGN KEY (empresa_id, plantilla_id, categoria_id) REFERENCES rep_plantilla_categorias(empresa_id, plantilla_id, categoria_id) ON DELETE RESTRICT,
  -- La tarifa debe ser del mismo cliente que el reporte.
  CONSTRAINT fk_replin_tarifa FOREIGN KEY (empresa_id, cliente_tms_id, tarifa_id) REFERENCES rep_tarifas(empresa_id, cliente_tms_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS rep_linea_ajustes (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  linea_id INT NOT NULL,
  campo ENUM('KM','MONTO','TAMANO','PUNTOS','CATEGORIA','IVA','RETIRO','REINCORPORACION') NOT NULL,
  valor_anterior VARCHAR(300) NULL,
  valor_nuevo VARCHAR(300) NULL,
  motivo VARCHAR(300) NOT NULL,
  autorizado_por INT NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_replaj_linea (empresa_id, linea_id, creado_en),
  CONSTRAINT fk_replaj_linea FOREIGN KEY (empresa_id, linea_id) REFERENCES rep_reporte_lineas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Referencia polimórfica a evidencias existentes: la base no puede garantizar empresa de origen_id (ver cabecera; la verificación V9 queda PENDIENTE hasta implementar evidencias).
CREATE TABLE IF NOT EXISTS rep_linea_evidencias (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  linea_id INT NOT NULL,
  tipo VARCHAR(40) NOT NULL,
  origen ENUM('FLOTA_VIAJE_EVIDENCIA','TMS_EVIDENCIA') NOT NULL,
  origen_id INT NOT NULL,
  verificada_por INT NULL,
  verificada_en DATETIME NULL,
  creado_por INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_replev (linea_id, tipo, origen, origen_id),
  CONSTRAINT fk_replev_linea FOREIGN KEY (empresa_id, linea_id) REFERENCES rep_reporte_lineas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Diario de operaciones multi-paso. Debe crearse ANTES que rep_linea_facturas (que lo referencia).
--    La identidad de la operación (empresa, tipo, clave) es la que se propone compartir con la idempotencia de FACT-4
--    (ver REP-SEM-03-02): ninguna factura se atribuye a una operación por coincidencia de viajes y montos.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rep_operaciones (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  entidad_id INT NOT NULL,
  tipo ENUM('GENERAR','APROBAR','FACTURAR','ANULAR_REPORTE','RECONCILIAR') NOT NULL,
  clave VARCHAR(64) NOT NULL,
  huella CHAR(64) NOT NULL,
  estado ENUM('PENDIENTE','COMPLETADA','INCIERTA','FALLIDA','REVISION_MANUAL') NOT NULL DEFAULT 'PENDIENTE',
  reporte_id INT NULL,
  plan_ids_json JSON NULL,
  factura_id INT NULL,
  resultado_codigo VARCHAR(40) NULL,
  intentos_reconciliacion SMALLINT NOT NULL DEFAULT 0,
  ultima_reconciliacion_en DATETIME NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_repop_clave (empresa_id, tipo, clave),
  UNIQUE KEY uq_repop_empresa_id (empresa_id, id),
  UNIQUE KEY uq_repop_ambito_entidad (empresa_id, entidad_id, id),
  KEY idx_repop_estado (empresa_id, estado, actualizado_en),
  CONSTRAINT ck_repop_json CHECK (plan_ids_json IS NULL OR JSON_VALID(plan_ids_json)),
  CONSTRAINT fk_repop_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_repop_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  -- El reporte de la operación es de la misma entidad.
  CONSTRAINT fk_repop_reporte FOREIGN KEY (empresa_id, entidad_id, reporte_id) REFERENCES rep_reportes(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  -- La factura (si ya se conoce) es de la misma empresa y entidad: destino uq_factura_ambito de main.
  CONSTRAINT fk_repop_factura FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES fact_facturas(empresa_id, entidad_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Procedencia reporte→factura. NO es un mecanismo de facturación: la verdad de «facturado» sigue siendo
--    fact_factura_viajes (UNIQUE plan_id).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rep_linea_facturas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  entidad_id INT NOT NULL,
  reporte_id INT NOT NULL,
  linea_id INT NOT NULL,
  factura_id INT NOT NULL,
  operacion_id INT NULL,
  monto_facturado DECIMAL(14,2) NOT NULL,
  vigente TINYINT(1) NOT NULL DEFAULT 1,
  linea_vigente_id INT AS (CASE WHEN vigente = 1 THEN linea_id ELSE NULL END) PERSISTENT,
  cerrado_motivo VARCHAR(300) NULL,
  cerrado_en DATETIME NULL,
  creado_por INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_replf_linea_vigente (linea_vigente_id),
  KEY idx_replf_factura (empresa_id, entidad_id, factura_id),
  CONSTRAINT ck_replf_cierre CHECK (vigente = 1 OR (cerrado_motivo IS NOT NULL AND cerrado_en IS NOT NULL)),
  -- La línea pertenece al reporte indicado.
  CONSTRAINT fk_replf_linea FOREIGN KEY (empresa_id, reporte_id, linea_id) REFERENCES rep_reporte_lineas(empresa_id, reporte_id, id) ON DELETE RESTRICT,
  -- El reporte es de la entidad indicada.
  CONSTRAINT fk_replf_reporte FOREIGN KEY (empresa_id, entidad_id, reporte_id) REFERENCES rep_reportes(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  -- La factura es de la misma empresa y entidad (destino uq_factura_ambito de main).
  CONSTRAINT fk_replf_factura FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES fact_facturas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  -- La operación (si existe) es de la misma empresa y entidad.
  CONSTRAINT fk_replf_operacion FOREIGN KEY (empresa_id, entidad_id, operacion_id) REFERENCES rep_operaciones(empresa_id, entidad_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. REP-SEM-05 (F3) · Numeración y historial de cambios de los reportes (borradores)
-- ---------------------------------------------------------------------------------------------------------------------
-- Secuencia por empresa y año: se incrementa con `INSERT ... ON DUPLICATE KEY UPDATE ultimo = LAST_INSERT_ID(ultimo + 1)` dentro de la transacción que
-- crea el reporte (si la transacción se revierte, el número no se consume).
CREATE TABLE IF NOT EXISTS rep_secuencias (
  empresa_id INT NOT NULL,
  clave VARCHAR(20) NOT NULL,
  ultimo INT NOT NULL DEFAULT 0,
  PRIMARY KEY (empresa_id, clave),
  CONSTRAINT fk_repsec_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historial APPEND-ONLY de cambios del reporte (usuario, fecha y motivo). `clave` + `huella` dan idempotencia a incorporar/retirar/editar: la misma clave con la
-- misma huella devuelve el resultado ya registrado; con otra huella es un conflicto.
CREATE TABLE IF NOT EXISTS rep_reporte_historial (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  reporte_id INT NOT NULL,
  accion ENUM('CREAR','INCORPORAR','RETIRAR','EDITAR_PERIODO') NOT NULL,
  clave VARCHAR(64) NULL,
  huella CHAR(64) NULL,
  version_resultante INT NOT NULL,
  motivo VARCHAR(300) NOT NULL,
  detalle_json JSON NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rephis_clave (empresa_id, reporte_id, clave),
  KEY idx_rephis_reporte (empresa_id, reporte_id, id),
  CONSTRAINT ck_rephis_json CHECK (detalle_json IS NULL OR JSON_VALID(detalle_json)),
  CONSTRAINT fk_rephis_reporte FOREIGN KEY (empresa_id, reporte_id) REFERENCES rep_reportes(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
