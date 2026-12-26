# Restaurar y verificar la base sintética y su manifiesto de control (HOSTINGER-03B)

**Principio:** una restauración **nunca aprueba** un esquema alterado. El manifiesto sellado (`hom_control.hom_esquema_sellado`) y la marca (`hom_control.hom_perfil_origen`) los escribe `sellar` **una sola vez**; ni la restauración, ni la aplicación, ni el servicio verificador pueden modificarlos (triggers que rechazan INSERT/UPDATE/DELETE y la cuenta de la aplicación solo tiene SELECT sobre `hom_control`). Si lo restaurado no cumple el manifiesto, el resultado es **«RESTAURACIÓN NO APROBADA»** y la decisión es humana: no existe ningún comando que «acepte» la diferencia. Todo este documento es procedimiento; **no se ejecutó en ningún servidor real** y no incluye migraciones.

## 1. Qué se respalda (`homologacion-servidor.mjs respaldar`)
| Archivo (en `HOM_SECRETOS`, 0600, fuera del paquete) | Contenido | Para qué sirve |
|---|---|---|
| `hom-respaldo-<marca de tiempo>.sql` | `hom_sintetico`: datos, esquema, triggers, rutinas | Recuperar los datos sintéticos |
| `hom-respaldo-control-<marca de tiempo>.sql` | `hom_control`: marca y manifiesto sellado (sin triggers) | **Solo para COMPARAR**. Nunca se restaura sobre la base de control vigente |
| `hom-secretos.env`, `hom-verificador.env` | Credenciales del web y del verificador (archivos separados) | Se guardan por separado en un almacén de secretos; **no** van en el respaldo SQL |

## 2. Verificación rutinaria, sin tocar nada (`verificar-restauracion`)
`node scripts/hostinger/homologacion-servidor.mjs verificar-restauracion [hom-respaldo-….sql]` (sin argumento hace un respaldo nuevo y lo verifica). Restaura en **bases temporales** (`hom_restore_<aleatorio>`, borradas al terminar) y comprueba:
1. el manifiesto vigente corresponde a la huella de la marca vigente (no fue sustituido);
2. el **esquema restaurado cumple el manifiesto sellado**: triggers, vistas y rutinas exactamente iguales; lo sellado (tablas, columnas, índices, claves, CHECK) presente e igual; tablas/columnas nuevas toleradas solo por el DDL de ejecución de la aplicación;
3. el **control respaldado es idéntico al vigente** (marca y manifiesto);
4. el respaldo de datos no trae tablas de control propias.
Cualquier diferencia ⇒ `RESTAURACIÓN NO APROBADA (no se modificó nada; requiere decisión humana)` y código de salida distinto de cero. CI lo prueba con un respaldo manipulado (trigger ajeno) que **debe** ser rechazado.

## 3. Restaurar datos en el MISMO servidor de homologación (procedimiento manual)
Requiere a la persona administradora de la base; el servicio web y el verificador **no** pueden hacerlo.
1. `infra/homologacion/procedimientos/apagar.sh` (detiene web y verificador; conserva bloqueo de salida).
2. **Antes de restaurar**, `verificar-restauracion <respaldo>`: si no dice «restauración verificada», **detenerse** (ver §5).
3. Respaldar el estado actual (`respaldar`) por si hay que volver atrás.
4. Con la cuenta administrativa y revisión humana del SQL: vaciar y recrear solo `hom_sintetico` y cargar el respaldo de **datos**. No se restaura `hom_control`, no se tocan cuentas ni permisos (los permisos por patrón de base permanecen).
5. Ejecutar `endurecer` (idempotente: reescribe definers y deja los privilegios exactos). **No ejecutar `sellar`** (se rechaza: ya existe marca).
6. Iniciar el servicio verificador y esperar su primer latido «ok»; luego iniciar el web. Si el verificador publica `ok:false` o no hay latido, el web **no arranca** (código 78).
7. `probar-aislamiento` y una verificación del CSV de aceptación (R01 y R13 como mínimo).

## 4. Servidor nuevo o identidad distinta (otro datadir, host o puerto)
La marca sella la identidad del servidor (versión 11.8.9, puerto, datadir, hostname). En otro servidor el perfil se **rechaza por diseño**. No se «migra» la marca: se prepara un servidor nuevo (`preparar → instalar → sellar → endurecer → usuarios → probar-aislamiento`), se cargan los datos sintéticos del respaldo y se sella con el artefacto vigente. Eso es un **nuevo sellado explícito**, hecho por una persona, no una restauración.

## 5. Si el esquema restaurado difiere del manifiesto
| Diferencia | Causa probable | Qué hacer |
|---|---|---|
| Trigger, vista o rutina nuevos o distintos | Manipulación o respaldo de otra versión | **No restaurar.** Investigar el origen; usar otro respaldo |
| Tabla/columna sellada ausente o modificada | Respaldo antiguo o alterado | **No restaurar**; usar otro respaldo |
| Control respaldado distinto del vigente | Respaldo de otra base o manifiesto sustituido | **No restaurar**; escalar a ChatGPT/Walter |
| Se desea adoptar un esquema nuevo (nueva versión del candidato) | Cambio legítimo | Nuevo artefacto + base nueva + `sellar`; decisión explícita registrada en acta, nunca automática |

## 6. Credenciales de la verificadora y del latido
- La contraseña de `hom_verif` y la clave **privada** Ed25519 viven solo en `hom-verificador.env` (0600, usuario `hom-verif`). El web solo tiene la clave **pública** (`HOM_VERIF_CLAVE_PUBLICA`) y la ruta del latido.
- **Rotar el par de claves** no toca la base: `node scripts/hostinger/verificador-hom.mjs --generar-claves`, actualizar la privada en `hom-verificador.env` y la pública en `hom-secretos.env`/`hom-web.env`, reiniciar verificador y web.
- **Cambiar la contraseña de `hom_verif`** requiere SQL administrativo **preparado para revisión** (no se ejecuta automáticamente): `ALTER USER hom_verif@'127.0.0.1' IDENTIFIED BY '<nueva>'` y actualizar `hom-verificador.env`.
- Si se pierde `hom-verificador.env`: se genera uno nuevo con contraseña y par de claves nuevos (SQL de `ALTER USER` revisado) y se actualiza la clave pública del web. La marca y el manifiesto **no cambian**.

## 7. Límite conocido (honesto)
`hom_verif` conserva el privilegio `TRIGGER` porque MariaDB lo exige para **leer** los cuerpos de triggers (necesario para vigilar su integridad). Ese privilegio permitiría a un proceso con sus credenciales crear o borrar triggers: por eso las credenciales existen **solo** en el servicio verificador (otra cuenta del sistema, archivo 0600, directorio 0700, sin red salvo loopback), cuyo código solo emite `SELECT`/`SHOW` (protección `soloLectura`, probada) y cuya única escritura es el archivo de latido. El proceso web no tiene ese privilegio ni forma de obtenerlo: ni en su entorno, ni en su línea de comandos, ni en su archivo de secretos (pruebas negativas en CI y en `src/lib/homologacion/verificador.test.ts`).
