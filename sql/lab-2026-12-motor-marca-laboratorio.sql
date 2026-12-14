-- SOLO bases de LABORATORIO/CI desechables. Marca la base como laboratorio: habilita reglas SINTETICAS. NUNCA se ejecuta en una base real ni lo hace la aplicación.
-- Endurecimiento recomendado: el usuario de la aplicación no debe tener INSERT/DELETE sobre cont_motor_laboratorio.
INSERT IGNORE INTO cont_motor_laboratorio (id) VALUES (1);
