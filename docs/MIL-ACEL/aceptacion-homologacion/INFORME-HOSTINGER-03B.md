# MIL-ACEL-HOSTINGER-03B — Congelamiento final de homologación

Código verificado en CI: **d0472d8e** (los commits posteriores, si los hay, son solo documentación). Datos sintéticos; sin despliegue, sin infraestructura contratada, sin migraciones reales, sin FEL real, sin merge a main. A+B1 **NO APROBADO**; matriz 177/195 = 90,8 % sin cambios. Candidato local `6b4938c7` conservado.

## 1–2. Credenciales de `hom_verif` fuera del proceso web
- **Servicio verificador independiente** (`scripts/hostinger/verificador-hom.mjs`, núcleo en `verificador-nucleo.mjs`): único proceso con la contraseña de `hom_verif`. Cada 60–120 s verifica marca, manifiesto sellado, triggers de protección y esquema completo y publica un **latido firmado Ed25519** (artefacto, huella, hora, ok). Solo ejecuta `SELECT`/`SHOW` (protección `soloLectura`); su única escritura es el archivo de latido (atómico).
- **Proceso web**: no recibe `HOM_VERIF_USER/PASSWORD/CLAVE_PRIVADA` (si aparece cualquiera, el perfil se rechaza y el proceso termina con código 78); solo tiene la clave **pública** y la ruta del latido. Cada minuto exige un latido válido (firma, artefacto, huella de la marca, antigüedad ≤ 420 s) o se invalida (fail-closed). Sin latido, con latido ajeno, vencido, alterado o con `ok:false` el web no arranca / se detiene.
- **Instalación**: `preparar` escribe dos archivos 0600 distintos (`hom-secretos.env` para el web, `hom-verificador.env` para el verificador). Plantillas de infraestructura: unidad `hom-verificador.service` (cuenta `hom-verif`, directorio de secretos 0700, solo loopback), el web depende de ella.
- **Límite conocido (honesto)**: `hom_verif` conserva `TRIGGER` (MariaDB lo exige para leer triggers); queda confinado al servicio verificador (otra cuenta del SO, archivo ilegible para el web, código de solo lectura probado).

## 3. Pruebas negativas
- `verificador.test.ts` (40) y `perfil.test.ts` (97): permisos exactos de la verificadora, 27 sentencias de escritura/DDL/privilegios rechazadas por la protección de solo lectura, latidos inválidos (firma ajena, campos alterados, vencido, futuro, otro artefacto/huella, `ok:false`), ausencia de credenciales en el código y los lanzadores del web.
- CI (`probar-aislamiento`): **29** ataques con `hom_app` y **27** con `hom_verif` rechazados con control positivo de lectura; `hom-secretos.env` sin secretos de la verificadora.
- CI (navegador real, `next start`): el web con credenciales de la verificadora, **sin latido** o con **latido ajeno** termina con 78; en el web verificado, su entorno real (`/proc/<pid>/environ`) y su línea de comandos **no contienen** la contraseña ni la clave privada; el verificador no recibe `DB_PASSWORD`, `HOM_TOKEN` ni `AUTH_SECRET`.
- CI (SO real): `hom-web` no puede leer ni listar el archivo/directorio del verificador, sí lee el latido y no puede escribirlo.

## 4. Guía rápida de homologación inicial
`GUIA-RAPIDA-HOMOLOGACION-INICIAL.md`: 15 recorridos (371 de los 770 pasos), con rol, tramo exacto del guion, cifras de control y criterios de decisión; **no sustituye** al guion completo ni reduce criterios (prueba automática de que cada tramo existe y el conteo es exacto).

## 5. Restauración y verificación
`RESTAURACION-Y-VERIFICACION.md` y el comando `verificar-restauracion`: restaura en bases temporales y exige que el esquema cumpla el manifiesto sellado y que el control respaldado sea idéntico al vigente; **no modifica `hom_control`, no re-sella y no aprueba diferencias**. CI comprueba que un respaldo con un trigger ajeno es **rechazado**. `respaldar` ahora también guarda marca y manifiesto (solo para comparar).

## Pendientes (lista finita, sin cambios de alcance)
1. Decisiones de Walter: registro de diferencias y plan S09 §8.
2. Ejecución humana de la guía de 15 recorridos y del resto del guion (R11).
3. Cifras de volumen real (R08); D07/D09, O03, migraciones y S09 en ejecución: bloqueados por documentación/autorización.
4. Despliegue real de las plantillas `infra/homologacion/` (requiere autorización e infraestructura).
5. `historial-completo-compras` sigue rojo por diseño (sin excepciones).
