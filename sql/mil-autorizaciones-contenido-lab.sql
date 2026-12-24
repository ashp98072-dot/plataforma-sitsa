-- MIL-CONSOL-11 (A15, laboratorio): autorizaciones LIGADAS AL CONTENIDO emitidas por una segunda persona desde SU PROPIA sesión autenticada.
-- La persona que prepara una operación (A09 cuenta por rol, B14 ajuste/reverso) no puede indicar quién autoriza: el servidor toma al autorizador de esta tabla.
CREATE TABLE IF NOT EXISTS cont_autorizaciones_contenido_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, operacion VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, autorizado_por INT NOT NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'VIGENTE', consumido_por INT NULL, consumido_en DATETIME(3) NULL, revocado_en DATETIME(3) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 KEY ix_cont_aut_cont (empresa_id, entidad_id, operacion, huella, estado),
 CONSTRAINT fk_cont_aut_cont_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_cont_aut_cont_op CHECK (operacion IN ('A09_ROL','A09_REVOCACION','B14_AJUSTE','B14_REVERSO','C06_REVERSO','F06_PAGO_AUTORIZAR','A10_REGLA_AUTORIZAR','C02_OC_AUTORIZAR','NOTA_FISCAL_REVERSO','A14_POLITICA_AUTORIZAR','GOP_CONTABILIZAR','GOP_REVERSO')),
 CONSTRAINT ck_cont_aut_cont_estado CHECK (estado IN ('VIGENTE','CONSUMIDA','REVOCADA')),
 CONSTRAINT ck_cont_aut_cont_indep CHECK (consumido_por IS NULL OR consumido_por <> autorizado_por)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_cont_aut_cont_sin_delete;
CREATE TRIGGER trg_cont_aut_cont_sin_delete BEFORE DELETE ON cont_autorizaciones_contenido_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_autorizaciones_contenido_lab no se borra';

-- MIL-CONSOL-12 (A09 revocación): bases de laboratorio ya instaladas con la versión anterior del CHECK (idempotente).
ALTER TABLE cont_autorizaciones_contenido_lab DROP CONSTRAINT IF EXISTS ck_cont_aut_cont_op;
ALTER TABLE cont_autorizaciones_contenido_lab ADD CONSTRAINT ck_cont_aut_cont_op CHECK (operacion IN ('A09_ROL','A09_REVOCACION','B14_AJUSTE','B14_REVERSO','C06_REVERSO','F06_PAGO_AUTORIZAR','A10_REGLA_AUTORIZAR','C02_OC_AUTORIZAR','NOTA_FISCAL_REVERSO','A14_POLITICA_AUTORIZAR','GOP_CONTABILIZAR','GOP_REVERSO'));
