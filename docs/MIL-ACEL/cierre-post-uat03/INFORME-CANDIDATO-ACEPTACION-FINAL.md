# MIL-ACEL — Candidato de aceptación final (informe técnico)

Rama `claude/mil-acel-cierre-post-uat03`. **SHA de código verificado: `791eec50b8f8b4749cc5ea7f4a9c5eec86f162be`** (el SHA de este informe es un commit solo de documentación posterior). Código de aplicación idéntico al de `f0d893aa` (cero cambios en `src/` fuera de pruebas); lo nuevo son instalador/herramientas de Windows, comparador de esquema y pruebas.

Niveles: IMPLEMENTADO · VERIFICADO TÉCNICAMENTE (CI) · PROBADO (por personas) · APROBADO PARA PRODUCCIÓN. **Nada de esto es PROBADO por personas ni APROBADO PARA PRODUCCIÓN. A+B1 sigue NO APROBADO.**

## 1. Instalación integral en Windows — VERIFICADO TÉCNICAMENTE
Job `e2e-mariadb-real` (Windows Server, PowerShell 5.1, **MariaDB 11.8.9 real** desde el zip oficial, instancia desechable): preflight → worktree del SHA → `npm ci` → instancia nueva → instalador oficial → sellar → endurecer → usuarios → aislamiento (29+27 intentos rechazados) → respaldo → restauración probada → restauración verificada contra el manifiesto → rechazo de reinstalar sobre base poblada → `next build` → `next start` → `/login` = 200 → captura de Chrome → detención segura (solo con marca, puerto y PID propios) → la base sigue en disco. Verde en el run 52423726601.
Hallazgos reales que este E2E destapó y quedaron corregidos (cada uno con guarda):
1. El instalador **no ejecutaba ningún subcomando en Windows** (detección de ejecución directa con `URL.pathname` → `/D:/…`); ahora `fileURLToPath`.
2. MariaDB para Windows crea una base vacía `test` que el instalador rechaza correctamente; se retira solo si está vacía o solo contiene `db.opt`, borrado no recursivo, solo en el datadir recién creado.
3. Tras restaurar, 19 triggers “cambiaban” por finales de línea (checkout CRLF vs LF); la huella ya no distingue CRLF/LF (sin efecto en Linux; prueba incluida).
4. Remoto predeterminado `origin` (entorno de Walter). El procedimiento documentado se corrigió.
Instrucciones exactas: `INSTRUCCIONES-WINDOWS-WALTER.md`.

## 2. Rendimiento y operación simultánea — SINTÉTICO, NO es capacidad de producción
Prueba final de `recorridos-consolidados.db.test.ts` (un proceso, MariaDB local pequeña, 2 entidades): 16 facturas (4 simultáneas), 20 intentos de anticipo con 4 claves idempotentes (5 simultáneos por clave), 6 ciclos completos de devolución (reservar→autorizar→emitir→extracto→conciliar, 3 simultáneos), 10 facturas de proveedor con obligación (5 simultáneas) y 6 reportes simultáneos por pasada.
| Operación | n | p50 ms | p95 ms |
|---|---|---|---|
| facturar | 16 | 67 | 92 |
| anticipo idempotente | 20 | 15 | 19 |
| devolución reservar / autorizar / emitir | 6 c/u | 31 / 22 / 49 | 40 / 24 / 73 |
| importar extracto / conciliar | 6 | 36 / 60 | 57 / 89 |
| CxP factura+obligación | 10 | 289 | 339 |
| reportes cartera/proveedores/bancos vs Mayor | 2 c/u | 22 / 238 / 259 | — |
Resultados: **0 fallas, 0 deadlocks, 121 esperas de fila, máx. 23 conexiones, 0 duplicados** (una sola fila por clave idempotente; ningún evento contable repetido), partida doble en 0.00 por entidad, ningún evento sin asiento, residuo no explicado 0.00 en cartera/proveedores/bancos vs Mayor y diferencia de anticipos 0.00. Recursos: CPU ≈0.5 s, memoria sin crecimiento apreciable (el proceso de pruebas ya era grande).
**Límites:** una sola máquina, sin red, sin navegador, volumen mínimo, un proceso para cliente y servidor. No dice nada sobre usuarios reales ni volumen de producción; esa capacidad NO está demostrada.

## 3. Ensayo de migración (solo sintético) — VERIFICADO TÉCNICAMENTE por componentes existentes
Cubierto por `motor-neutro.db.test.ts`, `promocion.db.test.ts`, `cxc-abiertos-migracion.db.test.ts` y el recorrido E4 (todos en la integración amplia): 10 formatos (cuentas, centros, períodos, clientes, proveedores, saldos bancarios, saldos contables, cheques pendientes, CxP y CxC abiertos), 2 entidades, rechazos y duplicados detectados, idempotencia (misma fuente → mismo lote; 5 importaciones concurrentes escriben una vez), todo-o-nada si el destino cambió, reversión en orden inverso, segundo ensayo con la misma huella de contenido, cobro sobre cartera migrada y reversión. Restauración: `probar-restauracion`/`verificar-restauracion` (incluidos en el E2E Windows) y R09.
**Brechas honestas (decisión de negocio, no se cerraron):** los saldos contables iniciales se importan como asiento BORRADOR (no se contabilizan: D-5); la conciliación de auxiliares contra Mayor de lo MIGRADO depende de esa decisión; CxP/proveedores/cheques se “preparan” pero su promoción espera aprobación (nota de los formatos). No se usaron datos reales.

## 4. Aceptación empresarial
`DOSSIER-EJECUTIVO-ACEPTACION-2027.md`: 12 decisiones ordenadas por prioridad y dependencia (D-8 → D-7 → N-1 → D-1 → D-2 → D-5 → D-3 → D-4 → D-6 → N-3 → N-2 → N-5), con propuesta técnica, alternativas, consecuencia de no decidir y campos de aprobación vacíos, y un recorrido funcional reducido de 12 pasos. No se aprobó nada en nombre de Walter ni de Contabilidad.

## 5. CI sobre el candidato
| Workflow | Run | SHA | Resultado |
|---|---|---|---|
| Hostinger homologación | 52422534716 | 5139ccfa | ✓ |
| Hostinger paquete | 52422538123 | 5139ccfa | ✓ |
| MIL-ACEL CxC | 52422542033 | 5139ccfa | ✓ |
| Integración amplia | 52422545512 | 5139ccfa | 15/16: único rojo `historial-completo-compras` (por diseño). `navegador-consolidado (cxp)` falló una vez por intermitencia de la UI de Tesorería (timeout esperando «anulado») y pasó al reintentar del mismo SHA; el código de aplicación es idéntico al de `f0d893aa`. |
| Windows PS 5.1 + E2E MariaDB 11.8.9 | 52423726601 | 791eec50 | ✓ (ps51-funcional y e2e-mariadb-real) |
5139ccfa → 791eec50 solo cambió el workflow de Windows (espera de la captura de Chrome); la aplicación no cambió. El E2E Windows tiene un tiempo total de ≈12 min.

## 6. Bloqueos reales que permanecen
1. A+B1 NO APROBADO (administración).
2. Guardas históricas de Compras en rojo por diseño (decisión D-7/N-4).
3. Decisiones D-1…D-6, N-1…N-5 sin resolver.
4. Capacidad de producción no medida; no hay prueba humana ni datos reales; no hay FEL real.
5. Windows real de Walter (antivirus/permisos/discos) no probado.
