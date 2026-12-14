-- Solo bases sintéticas desechables; requiere mil-cxp-anticipo-devolucion-lab.sql.
ALTER TABLE cxp_anticipo_devolucion_lab
 ADD COLUMN reversado_por INT NULL,
 ADD COLUMN reversado_en DATETIME NULL,
 ADD COLUMN motivo_reversion VARCHAR(500) NULL,
 ADD CONSTRAINT fk_cxpad_reversor FOREIGN KEY (reversado_por) REFERENCES usuarios(id),
 ADD CONSTRAINT ck_cxpad_reversion CHECK ((reversado_por IS NULL AND reversado_en IS NULL AND motivo_reversion IS NULL) OR (reversado_por IS NOT NULL AND reversado_en IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_reversion)) >= 3));
