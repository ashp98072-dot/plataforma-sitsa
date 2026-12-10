-- =====================================================================================================================
-- REP-SEM-02 · BORRADOR 001 · Modelo de datos de reportes semanales (rep_*)
--
-- ESTADO: BORRADOR PARA AUDITORÍA. NO es una migración aprobada, NO está en sql/, NO debe ejecutarse en ninguna base
-- real (Hostinger, producción, laboratorios activos). Validado solo en una MariaDB desechable (ver REP-SEM-02-05-PLAN-DE-PRUEBAS.md).
-- Preflight/verify definitivos, nombre final de migración y orden de despliegue se definen tras la auditoría.
--
-- Principios:
--  * Aditivo e idempotente (CREATE TABLE IF NOT EXISTS). No altera ninguna tabla existente (fact_*, tms_*, cont_*).
--  * Aislamiento por empresa a nivel de BASE DE DATOS: FKs compuestas (empresa_id, id) hacia tablas que ya exponen
--    UNIQUE (empresa_id, id): tms_planes_viaje, tms_clientes, cont_entidades.
--  * Un viaje en un solo reporte VIGENTE: columna generada plan_vigente_id + UNIQUE (los NULL no colisionan, por lo
--    que el historial de líneas retiradas/anuladas se conserva en la misma tabla).
--  * Vigencias de tarifa sin traslape garantizadas por la base: PERIOD FOR + UNIQUE ... WITHOUT OVERLAPS (MariaDB >= 10.5).
--  * Importes DECIMAL; tasas por km con 4 decimales. Moneda explícita (la facturación actual solo admite GTQ).
--  * El estado de FACTURACIÓN y de COBRO no se almacena en el reporte: se calcula desde fact_factura_viajes / fact_*.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Catálogos y plantillas (configuración por cliente; sin tarifas ni reglas de Quedely/Ultrus en código)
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
  -- Máscara de días hábiles esperados (lun=1, mar=2, mié=4, jue=8, vie=16, sáb=32, dom=64). SOLO genera advertencias.
  dias_esperados TINYINT UNSIGNED NOT NULL DEFAULT 31,
  modo_calculo_defecto ENUM('TARIFA_FIJA','POR_KM','MANUAL_AUTORIZADO') NOT NULL DEFAULT 'TARIFA_FIJA',
  -- POR_LINEA = nunca se asume: cada línea declara si el IVA va incluido o agregado (criterio FACT-4).
  iva_tratamiento ENUM('INCLUIDO','AGREGADO','POR_LINEA') NOT NULL DEFAULT 'POR_LINEA',
  exige_categoria TINYINT(1) NOT NULL DEFAULT 0,
  exige_tamano TINYINT(1) NOT NULL DEFAULT 0,
  columnas_json JSON NOT NULL,
  formato_exportacion VARCHAR(40) NULL,
  creado_por INT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_repplt_version (empresa_id, cliente_tms_id, codigo, version),
  UNIQUE KEY uq_repplt_empresa_id (empresa_id, id),
  CONSTRAINT ck_repplt_json CHECK (JSON_VALID(columnas_json)),
  CONSTRAINT ck_repplt_version CHECK (version >= 1),
  CONSTRAINT fk_repplt_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_repplt_cliente FOREIGN KEY (empresa_id, cliente_tms_id) REFERENCES tms_clientes(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS rep_plantilla_categorias (
  empresa_id INT NOT NULL,
  plantilla_id INT NOT NULL,
  categoria_id INT NOT NULL,
  PRIMARY KEY (plantilla_id, categoria_id),
  CONSTRAINT fk_repplc_plantilla FOREIGN KEY (empresa_id, plantilla_id) REFERENCES rep_plantillas(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_repplc_categoria FOREIGN KEY (empresa_id, categoria_id) REFERENCES rep_categorias_servicio(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Requisitos de evidencia por plantilla (p. ej. liquidación firmada). bloquea_en indica hasta qué paso impide avanzar.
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
  PRIMARY KEY (plantilla_id, entidad_id),
  CONSTRAINT fk_repple_plantilla FOREIGN KEY (empresa_id, plantilla_id) REFERENCES rep_plantillas(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_repple_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Tarifas con vigencia (la base impide traslapes aun con transacciones concurrentes)
--    ruta_id = 0 y tamano_codigo = '' significan «cualquier ruta» / «cualquier tamaño» (centinelas NOT NULL: un NULL en un
--    UNIQUE no colisiona y permitiría traslapes). La resolución prefiere la coincidencia más específica (ver diseño).
--    Una tarifa no se edita: se cierra (vigente_hasta_excl) y se inserta otra; el UNIQUE rechaza cualquier traslape.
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
  CONSTRAINT ck_reptar_monto CHECK (monto > 0),
  CONSTRAINT ck_reptar_periodo CHECK (vigente_hasta_excl > vigente_desde),
  CONSTRAINT fk_reptar_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_reptar_cliente FOREIGN KEY (empresa_id, cliente_tms_id) REFERENCES tms_clientes(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Reportes
--    El estado de facturación/cobro NO se guarda aquí. El total aprobado y su huella se congelan al aprobar.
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
  version_fila INT NOT NULL DEFAULT 1,
  aprobado_total DECIMAL(14,2) NULL,
  aprobado_huella CHAR(64) NULL,
  aprobado_por INT NULL,
  aprobado_en DATETIME NULL,
  -- Advertencias (contenido idéntico a un reporte previo, tarifa desfasada, km repetido...) con su acuse al aprobar.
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
  UNIQUE KEY uq_reprep_empresa_id (empresa_id, id),
  KEY idx_reprep_cliente_periodo (empresa_id, cliente_tms_id, periodo_desde, periodo_hasta),
  KEY idx_reprep_estado (empresa_id, estado),
  CONSTRAINT ck_reprep_json CHECK (advertencias_json IS NULL OR JSON_VALID(advertencias_json)),
  CONSTRAINT ck_reprep_periodo CHECK (periodo_hasta >= periodo_desde AND DATEDIFF(periodo_hasta, periodo_desde) <= 62),
  CONSTRAINT ck_reprep_aprobado CHECK (estado <> 'APROBADO' OR (aprobado_huella IS NOT NULL AND aprobado_por IS NOT NULL AND aprobado_total IS NOT NULL)),
  CONSTRAINT ck_reprep_anulado CHECK (estado <> 'ANULADO' OR (anulado_motivo IS NOT NULL AND anulado_por IS NOT NULL)),
  CONSTRAINT fk_reprep_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_reprep_cliente FOREIGN KEY (empresa_id, cliente_tms_id) REFERENCES tms_clientes(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_reprep_plantilla FOREIGN KEY (empresa_id, plantilla_id) REFERENCES rep_plantillas(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_reprep_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_reprep_reemplaza FOREIGN KEY (empresa_id, reemplaza_reporte_id) REFERENCES rep_reportes(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Líneas (una por viaje). La fotografía de Programación se copia; JAMÁS se escribe de vuelta a tms_*.
--    UNIQUE(plan_vigente_id): un viaje en a lo sumo UNA línea vigente de cualquier reporte; retirar/anular conserva la fila.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rep_reporte_lineas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  reporte_id INT NOT NULL,
  plan_id INT NOT NULL,
  orden SMALLINT NOT NULL DEFAULT 0,
  vigente TINYINT(1) NOT NULL DEFAULT 1,
  plan_vigente_id INT AS (CASE WHEN vigente = 1 THEN plan_id ELSE NULL END) PERSISTENT,
  retirada_motivo VARCHAR(300) NULL,
  retirada_por INT NULL,
  retirada_en DATETIME NULL,
  -- Fotografía de Programación/Flota (valor ORIGINAL; el ajuste vive en las columnas *_final)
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
  -- Valores comerciales del reporte (editables con motivo y rastro en rep_linea_ajustes)
  puntos_final VARCHAR(1000) NULL,
  tamano_codigo VARCHAR(20) NULL,
  categoria_id INT NULL,
  km_final INT NULL,
  modo_calculo ENUM('TARIFA_FIJA','POR_KM','MANUAL_AUTORIZADO') NOT NULL,
  tarifa_origen ENUM('REP_TARIFA','TARIFA_COMERCIAL_PLAN','MANUAL') NULL,
  tarifa_id INT NULL,
  tarifa_unitaria DECIMAL(14,4) NULL,
  monto_calculado DECIMAL(14,2) NOT NULL,
  monto_final DECIMAL(14,2) NOT NULL,
  moneda CHAR(3) NOT NULL DEFAULT 'GTQ',
  precio_incluye_iva TINYINT(1) NULL,
  ajustada TINYINT(1) NOT NULL DEFAULT 0,
  version_fila INT NOT NULL DEFAULT 1,
  creado_por INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_replin_plan_vigente (plan_vigente_id),
  UNIQUE KEY uq_replin_empresa_id (empresa_id, id),
  KEY idx_replin_reporte (empresa_id, reporte_id, vigente, orden),
  KEY idx_replin_plan (empresa_id, plan_id),
  CONSTRAINT ck_replin_montos CHECK (monto_final >= 0 AND monto_calculado >= 0),
  CONSTRAINT ck_replin_km CHECK (km_final IS NULL OR km_final >= 0),
  CONSTRAINT ck_replin_ajuste CHECK (ajustada = 1 OR monto_final = monto_calculado),
  CONSTRAINT ck_replin_retiro CHECK (vigente = 1 OR (retirada_motivo IS NOT NULL AND retirada_por IS NOT NULL)),
  CONSTRAINT ck_replin_manual CHECK (modo_calculo <> 'MANUAL_AUTORIZADO' OR ajustada = 1),
  CONSTRAINT fk_replin_reporte FOREIGN KEY (empresa_id, reporte_id) REFERENCES rep_reportes(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_replin_plan FOREIGN KEY (empresa_id, plan_id) REFERENCES tms_planes_viaje(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_replin_categoria FOREIGN KEY (empresa_id, categoria_id) REFERENCES rep_categorias_servicio(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_replin_tarifa FOREIGN KEY (empresa_id, tarifa_id) REFERENCES rep_tarifas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Bitácora append-only de cada cambio comercial de una línea (la aplicación no emite UPDATE/DELETE sobre esta tabla).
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

-- Evidencias requeridas por línea. Referencia a evidencias existentes (no duplica archivos).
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
-- 5. Procedencia reporte→factura. NO es un mecanismo de facturación: la verdad de «facturado» sigue siendo
--    fact_factura_viajes (UNIQUE plan_id). Esta tabla solo registra de qué línea y a qué monto se creó cada línea de
--    factura, para conciliar diferencias. Soporta facturación parcial (una línea → una factura vigente; un reporte →
--    varias facturas) y consolidada (una factura ← líneas de varios reportes).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rep_linea_facturas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  linea_id INT NOT NULL,
  factura_id INT NOT NULL,
  monto_facturado DECIMAL(14,2) NOT NULL,
  vigente TINYINT(1) NOT NULL DEFAULT 1,
  linea_vigente_id INT AS (CASE WHEN vigente = 1 THEN linea_id ELSE NULL END) PERSISTENT,
  cerrado_motivo VARCHAR(300) NULL,
  cerrado_en DATETIME NULL,
  operacion_id INT NULL,
  creado_por INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_replf_linea_vigente (linea_vigente_id),
  KEY idx_replf_factura (factura_id),
  CONSTRAINT ck_replf_cierre CHECK (vigente = 1 OR (cerrado_motivo IS NOT NULL AND cerrado_en IS NOT NULL)),
  CONSTRAINT fk_replf_linea FOREIGN KEY (empresa_id, linea_id) REFERENCES rep_reporte_lineas(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_replf_factura FOREIGN KEY (factura_id) REFERENCES fact_facturas(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Diario de operaciones multi-paso (idempotencia y recuperación ante COMMIT incierto)
--    Se escribe y CONFIRMA en su propia transacción ANTES de invocar a otro servicio (p. ej. crearFactura). Si el proceso
--    muere o el COMMIT es incierto, la fila queda PENDIENTE/INCIERTA y una reconciliación idempotente la resuelve
--    consultando fact_factura_viajes por los plan_id declarados. Nunca se reintenta a ciegas.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rep_operaciones (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  tipo ENUM('GENERAR','APROBAR','FACTURAR','ANULAR_REPORTE','RECONCILIAR') NOT NULL,
  clave VARCHAR(64) NOT NULL,
  huella CHAR(64) NOT NULL,
  estado ENUM('PENDIENTE','COMPLETADA','INCIERTA','FALLIDA') NOT NULL DEFAULT 'PENDIENTE',
  reporte_id INT NULL,
  plan_ids_json JSON NULL,
  factura_id INT NULL,
  resultado_codigo VARCHAR(40) NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_repop_clave (empresa_id, tipo, clave),
  UNIQUE KEY uq_repop_empresa_id (empresa_id, id),
  KEY idx_repop_estado (empresa_id, estado, actualizado_en),
  CONSTRAINT ck_repop_json CHECK (plan_ids_json IS NULL OR JSON_VALID(plan_ids_json)),
  CONSTRAINT fk_repop_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_repop_reporte FOREIGN KEY (empresa_id, reporte_id) REFERENCES rep_reportes(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
