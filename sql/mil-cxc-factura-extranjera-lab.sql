-- E12 CxC (MIL-CONSOL-09): fuente SINTÉTICA de facturación en moneda extranjera con valor funcional HISTÓRICO acreditado. Solo laboratorio; repetible.
-- Una factura emitida en USD (fact_facturas) solo puede cobrarse en moneda extranjera si tiene aquí su valuación: moneda y monto originales, tasa autorizada exacta
-- (id de cont_tipos_cambio), valor funcional histórico y el evento/asiento del motor que lo registró en el Mayor. El valor histórico NO se infiere de la fecha de la factura.
CREATE TABLE IF NOT EXISTS cxc_factura_extranjera_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NOT NULL,
 moneda CHAR(3) NOT NULL, monto_original DECIMAL(14,2) NOT NULL, fecha_documento DATE NOT NULL,
 tasa_id INT NOT NULL, tasa VARCHAR(40) NOT NULL, valor_funcional DECIMAL(14,2) NOT NULL,
 evento_id INT NOT NULL, clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 estado VARCHAR(10) NOT NULL DEFAULT 'VIGENTE', motivo_reverso VARCHAR(300) NULL, evento_reverso_id INT NULL, revertido_por INT NULL, revertido_en DATETIME(3) NULL,
 PRIMARY KEY (empresa_id, entidad_id, factura_id),
 UNIQUE KEY uq_cxc_fext_clave (empresa_id, entidad_id, clave),
 CONSTRAINT fk_cxc_fext_factura FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES fact_facturas (empresa_id, entidad_id, id),
 CONSTRAINT fk_cxc_fext_tasa FOREIGN KEY (tasa_id) REFERENCES cont_tipos_cambio (id),
 CONSTRAINT ck_cxc_fext_monto CHECK (monto_original > 0 AND valor_funcional > 0),
 CONSTRAINT ck_cxc_fext_moneda CHECK (moneda <> 'GTQ'),
 CONSTRAINT ck_cxc_fext_estado CHECK (estado IN ('VIGENTE','REVERTIDA') AND (estado='VIGENTE' OR (motivo_reverso IS NOT NULL AND evento_reverso_id IS NOT NULL AND revertido_por IS NOT NULL)))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxc_cobro_diferencia_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, cobro_id INT NOT NULL, factura_id INT NOT NULL,
 diferencia_id INT NULL, valor_historico DECIMAL(14,2) NOT NULL, principal DECIMAL(14,2) NOT NULL,
 PRIMARY KEY (empresa_id, entidad_id, cobro_id, factura_id),
 KEY ix_cxc_cobdif_factura (empresa_id, entidad_id, factura_id),
 CONSTRAINT fk_cxc_cobdif_cobro FOREIGN KEY (cobro_id) REFERENCES fact_cobros (id),
 CONSTRAINT fk_cxc_cobdif_dif FOREIGN KEY (diferencia_id) REFERENCES cont_diferencia_cambiaria_lab (id)
) ENGINE=InnoDB;
