-- MIL-CONSOL-06 D (E12): liquidación de diferencias cambiarias por el motor. SOLO bases desechables de laboratorio. Repetible.
-- Roles SINTÉTICOS de resultado cambiario; la cuenta y la política definitiva son de Contabilidad.
ALTER TABLE cont_cuentas_rol DROP CONSTRAINT IF EXISTS ck_cont_rol_valido;
ALTER TABLE cont_cuentas_rol ADD CONSTRAINT ck_cont_rol_valido CHECK (rol IN ('CLIENTES','IVA_POR_PAGAR','VENTAS_SERVICIOS','RETENCION_IVA','TRANSITO_BANCARIO','ANTICIPOS','DEVOLUCIONES_VENTAS','VENTAS_BIENES','PROVEEDORES','BANCOS','RESULTADO_EJERCICIO',
  'GASTOS_OPERATIVOS','OBLIGACIONES_OPERATIVAS','RECEPCIONES_POR_FACTURAR','INVENTARIO_CANECAS','GASTO_DEPRECIACION','DEPRECIACION_ACUMULADA','ACTIVOS_FIJOS','RESULTADO_BAJA_ACTIVOS','RETENCIONES_PROVEEDOR_POR_PAGAR','ANTICIPOS_PROVEEDORES','GANANCIA_CAMBIARIA','PERDIDA_CAMBIARIA'));
CREATE TABLE IF NOT EXISTS cont_tipo_cambio_autorizacion_lab (
 tipo_cambio_id INT NOT NULL PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, autorizado_por INT NOT NULL, creado_por INT NOT NULL,
 autorizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT fk_tca_tasa FOREIGN KEY (tipo_cambio_id) REFERENCES cont_tipos_cambio(id) ON DELETE RESTRICT,
 CONSTRAINT ck_tca_independiente CHECK (autorizado_por <> creado_por)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_diferencia_cambiaria_lab (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 sentido CHAR(3) NOT NULL, origen_tipo VARCHAR(40) NOT NULL, origen_id VARCHAR(60) NOT NULL, moneda CHAR(3) NOT NULL, monto_extranjero DECIMAL(18,2) NOT NULL,
 fecha_documento DATE NOT NULL, fecha_liquidacion DATE NOT NULL, tasa_documento_id INT NOT NULL, tasa_liquidacion_id INT NOT NULL,
 diferencia DECIMAL(18,2) NOT NULL, resultado VARCHAR(8) NOT NULL, evento_id INT NULL, clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL,
 creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, reversado_por INT NULL, reversado_en DATETIME NULL, motivo_reversion VARCHAR(300) NULL, evento_reverso_id INT NULL,
 UNIQUE KEY uq_dcl_clave (empresa_id, entidad_id, clave),
 CONSTRAINT ck_dcl_sentido CHECK (sentido IN ('CXC','CXP')), CONSTRAINT ck_dcl_resultado CHECK (resultado IN ('GANANCIA','PERDIDA')),
 CONSTRAINT ck_dcl_signo CHECK ((resultado='GANANCIA' AND diferencia > 0) OR (resultado='PERDIDA' AND diferencia < 0)),
 CONSTRAINT ck_dcl_reversa CHECK ((reversado_en IS NULL AND reversado_por IS NULL AND evento_reverso_id IS NULL AND motivo_reversion IS NULL) OR (reversado_en IS NOT NULL AND reversado_por IS NOT NULL AND evento_reverso_id IS NOT NULL AND motivo_reversion IS NOT NULL))
) ENGINE=InnoDB;
