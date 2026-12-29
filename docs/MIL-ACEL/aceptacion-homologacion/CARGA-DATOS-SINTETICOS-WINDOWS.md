# Carga de datos sintéticos — homologación Windows (candidato `791eec50`)

Estado: **IMPLEMENTADO, VERIFICADO TÉCNICAMENTE y PROBADO en la primera ejecución real en Windows** (ver sección 9). No es aprobación de producción. A+B1 sigue **NO APROBADO**.

## 1. Qué pasó
La instalación quedó con 365 tablas, sellada y verificada, pero `empresas` = 0: el instalador de Windows no ejecutaba la siembra previa al sello que sí hace el workflow de GitHub.

## 2. Qué se entrega
| Pieza | Función |
|---|---|
| `scripts/hostinger/semilla-aceptacion.mjs` | Única fuente de los datos sintéticos (empresas QA/QB, entidades 10/11/20, cuentas, ejercicios, períodos, usuarios por rol, clientes, proveedores, bancos, unidades, pilotos, rutas, tarifas y 12 viajes). Solo DML. |
| `scripts/hostinger/sembrar-homologacion.mjs` | Cargador transaccional y verificado para la instalación **ya sellada**. |
| `instalar-candidato.ps1 -ConDatos` | Instalación **nueva** automatizada con el orden correcto (siembra antes de sellar). |

## 3. Garantías del cargador (post-sello)
- Antes de escribir valida: versión de MariaDB, bind a 127.0.0.1, puerto, datadir (si se indica), base `hom_sintetico`, usuario `hom_app`, `foreign_key_checks=1`, marca de sello (perfil `homologacion-servidor`, sintético, versión/puerto, `sha256(HOM_TOKEN)`), y que **todas las tablas de negocio estén vacías** (solo `admin_hom` permitido).
- Solo `INSERT/UPDATE` en **una transacción**: no cambia esquema, sello, manifiesto, triggers ni privilegios. No desactiva claves foráneas ni triggers.
- Contraseñas aleatorias (scrypt, igual que la app); se guardan en `HOM_SECRETOS\hom-usuarios-sinteticos.txt` (archivo nuevo, modo restringido) **antes** del COMMIT y nunca se imprimen.
- `--ensayo` hace la carga completa y deshace (ROLLBACK).
- Tras el COMMIT espera un latido firmado más reciente del verificador; si no es válido, sale con código 3.
- Una segunda ejecución se bloquea (la base ya no está vacía).

## 4. Impedimento declarado
Los datos de **Reportes Semanales (REP-SEM, empresas LAB1/LAB2, usuarios `lab.*`)** requieren crear tablas (`tms_plan_paradas`, `tms_plan_auxiliares`, `rep_lab_fiscal_*`, columna `flota_viajes.plan_id`). Es DDL y un cargador post-sello **no puede ni debe** hacerlo (alteraría el manifiesto sellado). Para ellos hay que hacer una **instalación nueva** (sección 6). El laboratorio actual no se modifica.

Los escenarios que dependen de estados creados por el arnés automático de navegador no están en la semilla estática: se crean desde la interfaz.

## 4b. Código de salida (carga confirmada ≠ verificación posterior)
| Salida | Significado |
|---|---|
| 0 | Carga confirmada **y** latido posterior válido (o ensayo) |
| 3 | Carga confirmada pero el latido posterior es **inválido**: no continuar |
| 4 | Carga confirmada pero la verificación posterior está **pendiente** (sin latido nuevo, `HOM_LATIDO_RUTA` sin definir o `--sin-latido`): ejecute el verificador y revise |
| otro | BLOQUEO/error: no se escribió nada (rollback) |

## 5a. Descargar el cargador SIN tocar el candidato congelado
```powershell
cd D:\Desarrollo\Novalvion
git clone --no-checkout --branch claude/hom-carga-sintetica --single-branch https://github.com/ashp98072-dot/plataforma-sitsa.git cargador-hom
cd cargador-hom
git checkout <SHA-corregido>
# Dependencias: junction (solo lectura) hacia node_modules del candidato; ESM no usa NODE_PATH. Alternativa: npm ci
cmd /c mklink /J node_modules D:\Desarrollo\Novalvion\plataforma-sitsa-791eec50\node_modules
```
(La carpeta `cargador-hom` es independiente; el worktree `791eec50` no se modifica.)

## 5. Instrucciones — instalación actual (PowerShell 5.1)
Ajuste las rutas a su equipo. Puerto de la instalación: 3417.
```powershell
cd D:\Desarrollo\Novalvion\plataforma-sitsa-791eec50      # worktree del candidato
$env:HOM_DB_PORT   = '3417'
$env:HOM_SECRETOS  = 'D:\Desarrollo\Novalvion\secretos-791eec50'   # carpeta con hom-secretos.env
$env:HOM_DATADIR   = 'D:\Desarrollo\Novalvion\mariadb-datos-791eec50\'   # opcional: se compara si se indica
$env:HOM_LATIDO_RUTA = 'D:\Desarrollo\Novalvion\latido-791eec50\latido.json'   # ya acepta letra de unidad
# 1) Ensayo (carga completa y ROLLBACK; no deja nada)
node scripts/hostinger/sembrar-homologacion.mjs --ensayo
# 2) Carga real (si el ensayo dice OK)
node scripts/hostinger/sembrar-homologacion.mjs
# 3) Verificacion
mariadb -h127.0.0.1 -P3417 -uroot -p -e "SELECT COUNT(*) FROM hom_sintetico.empresas"
```
Resultado esperado: empresas 2, usuarios **9** (8 sintéticos + `admin_hom`, que se conserva intacto con su contraseña), usuarios sintéticos 8, entidades 3, ejercicios 3, períodos 4, clientes 4, cuentas bancarias 3, viajes 12. El latido sigue válido (el verificador compara esquema, manifiesto, marca y privilegios; la carga no los toca). Si el verificador corre como servicio, espere ≤ 2 minutos al siguiente latido.

Usuarios (las contraseñas están en `hom-usuarios-sinteticos.txt`): `u91` Contador A, `u92` Autorizador A, `u93` Sin B1, `u94` Aprobador, `u98` Contador B, `admin_qa` Admin (empresas 1 y 2), `operaciones_qa` Operaciones, `facturacion_qa` Facturación. Si un campo no cabe (columna ausente) el cargador lo informa como «omitido» y no inventa datos.

Si el cargador responde BLOQUEO, **no escribió nada**: el mensaje dice qué validación falló.

## 6. Instrucciones — instalación NUEVA completa (datos + REP-SEM + sello)
```powershell
cd D:\Desarrollo\Novalvion\plataforma-sitsa
git fetch origin claude/hom-carga-sintetica
powershell -ExecutionPolicy Bypass -File .\scripts\hostinger\windows\instalar-candidato.ps1 -ConDatos
```
(Use puertos/rutas **nuevos**; el script rechaza reutilizar un datadir ajeno.) Orden: preflight → preparar → instalar → siembra de aceptación → siembra REP-SEM → empaquetado → sellar → endurecer → probar-aislamiento → usuarios. Las variables `REP_SEM_LAB_*` quedan en `…\rep-lab\laboratorio-f2.json`.

## 7. Correcciones de compatibilidad con Windows (con pruebas)
- `HOM_LATIDO_RUTA` acepta `D:\ruta\latido.json` y `D:/ruta/latido.json` además de `/ruta`; rechaza relativas, `D:latido.json` (relativa a la unidad), UNC y vacías (`perfil.test.ts`).
- El empaquetador ya no exige `zip.exe`: usa `tar -a` (bsdtar de Windows 10+) y, si no hay ninguno, falla con mensaje claro (`empaquetado-compat-windows.test.ts`).

## 8. Pruebas realizadas
Real MariaDB 10.11: `sembrar-homologacion.db.test.ts` (validaciones negativas sin escritura, ensayo, carga real, contraseñas verificadas con `verifyPassword`, esquema/triggers/marca/privilegios intactos, sin huérfanos, aislamiento por empresa, latido, segunda carga bloqueada) y recorridos consolidados con la semilla compartida (120 pasan, 3 omitidas). No ejecutado: MariaDB 11.8.9 ni PowerShell real (sin Windows aquí); lo cubren los tests estáticos de scripts y el workflow.

## 9. Evidencia de la primera ejecución real en Windows (2026-12-29, equipo de Walter)
Reportada por la dirección técnica/Walter; no reproducida por Claude (no hay acceso a ese equipo).
- Cargador `c6794bdd`, PowerShell 5.1, MariaDB 11.8.9, instalación actual `791eec50` sin reinstalar ni modificar.
- Ensayo con rollback satisfactorio.
- Carga definitiva confirmada: 2 empresas, 9 usuarios, 3 entidades, 13 cuentas contables, 3 cuentas bancarias, 4 clientes y 12 viajes.
- Latido posterior válido y firmado.
- Inicio de sesión y selección de empresas correctos.
- Aislamiento entre empresas comprobado manualmente: `u98` no puede acceder a QA.
- Partida manual `UAT04-001` registrada y verificada en el Libro Diario, diferencia 0.00.

Alcance: prueba humana puntual del P0 de carga y de un registro contable básico. UAT-04 continúa (Walter y ChatGPT). A+B1 sigue **NO APROBADO**; nada aquí declara aprobación funcional ni de producción.
