-- E08 CxC: autorizaciones independientes persistidas (MIL-CONSOL-09). Solo laboratorio; repetible.
-- Una autorización la crea una sesión autenticada distinta de quien ejecuta y queda ligada a la HUELLA COMPLETA de la operación
-- (partes, fecha, aplicaciones CxP y CxC; en reversión, compensación, fecha y motivo). Se consume una sola vez. Cambiar cualquier dato invalida la autorización.
CREATE TABLE IF NOT EXISTS cxc_compensacion_autorizacion_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 operacion VARCHAR(10) NOT NULL, huella CHAR(64) NOT NULL,
 autorizado_por INT NOT NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'VIGENTE',
 compensacion_id INT NULL, consumido_por INT NULL, consumido_en DATETIME(3) NULL,
 revocado_en DATETIME(3) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 KEY ix_cxc_comp_aut (empresa_id, entidad_id, operacion, huella, estado),
 CONSTRAINT ck_cxc_comp_aut_op CHECK (operacion IN ('APLICAR','REVERTIR')),
 CONSTRAINT ck_cxc_comp_aut_estado CHECK (estado IN ('VIGENTE','CONSUMIDA','REVOCADA')),
 CONSTRAINT ck_cxc_comp_aut_consumo CHECK ((estado='CONSUMIDA' AND compensacion_id IS NOT NULL AND consumido_por IS NOT NULL AND consumido_en IS NOT NULL AND consumido_por<>autorizado_por) OR (estado<>'CONSUMIDA' AND consumido_en IS NULL)),
 CONSTRAINT ck_cxc_comp_aut_revoca CHECK ((estado='REVOCADA' AND revocado_en IS NOT NULL) OR (estado<>'REVOCADA' AND revocado_en IS NULL))
) ENGINE=InnoDB;
