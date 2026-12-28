# Procedimiento seguro para preparar un NUEVO candidato de homologación (sin tocar el laboratorio anterior)

Principios: el candidato `6b4938c7` y la base original de homologación de Walter **no se modifican, no se reinicializan, no se restauran encima**. El nuevo candidato vive en carpeta, base, puerto y credenciales **distintos**. Esto no es aprobación para producción; A+B1 sigue NO APROBADO.

## 1. Fijar el candidato (lo hace una persona, no el agente)
1. Elegir el SHA definitivo publicado en `claude/mil-acel-uat-01` (ver «CI final» en `REGISTRO-OBSERVACIONES.md`) y comprobar que los 4 workflows están verdes sobre ESE SHA (la única roja admitida, `historial-completo-compras`, es un bloqueo independiente documentado).
2. Obtener el código **solo lectura**: `git fetch` y `git worktree add ../candidato-uat03 <SHA>` (carpeta nueva). No usar `pull`, `reset`, `checkout` sobre la carpeta del laboratorio anterior.

## 2. Base de datos NUEVA y separada
1. Elegir un nombre y puerto que no existan (p. ej. base `hom_uat03`, nunca `hom_sintetico` ni la base original). Verificar con `SHOW DATABASES` que no existe; si existe, **detenerse**.
2. Crear la base nueva con el instalador consolidado del candidato (genera esquema y datos sintéticos) y **solo** contra esa base. No ejecutar `DROP`, `TRUNCATE` ni restauraciones sobre ninguna base existente.
3. Si se quiere partir de datos del laboratorio anterior: tomar primero una copia (`mysqldump` de solo lectura) y cargarla **únicamente** en la base nueva.

## 3. Aplicación
1. Copiar la plantilla de variables a un archivo NUEVO (`.env.local` de la carpeta del candidato) apuntando a la base nueva; no reutilizar ni imprimir credenciales del laboratorio anterior.
2. `npm ci` y `npm run dev` (o el empaquetado de Hostinger) en la carpeta del candidato, en un puerto distinto del laboratorio anterior.
3. La aplicación no migra ni crea tablas al arrancar.

## 4. Verificación mínima antes de entregarlo
- Ejecutar la guía `GUIA-REVALIDACION-REDUCIDA.md` (cambios de UAT-03) y las primeras pruebas del paquete de aceptación (R01 y R13 como mínimo).
- Comparar sellos: el laboratorio anterior debe seguir idéntico (misma huella/manifiesto; ver `docs/MIL-ACEL/aceptacion-homologacion/RESTAURACION-Y-VERIFICACION.md`).

## 5. Reversa
Detener `npm run dev` de la carpeta del candidato y, si se desea, eliminar **solo** la base nueva por parte de la persona administradora. El laboratorio anterior nunca se detiene ni se altera.

## Lo que este procedimiento NO hace
No despliega a producción, no hace merge a `main`, no ejecuta migraciones reales, no usa FEL real, no toca PriceSmart, RRHH ni SKAS.
