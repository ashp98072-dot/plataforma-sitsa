# MIL-ACEL-01-07 — Plan de migración desde Milenium

Diseño, no ejecución. Ningún paso toca producción ni datos reales hasta tu autorización; los ensayos usan copias.

## 1. Principios

- **Solo lectura sobre Milenium**: se trabaja sobre una copia verificada con hash, nunca sobre la carpeta viva.
- **Idempotente**: cada importación tiene lote, huella y clave natural; reejecutar no duplica.
- **Todo rechazo queda registrado** con causa y se corrige en origen o por regla aprobada.
- **Sin invención**: cada transformación sale de una tabla de mapeo aprobada por Contabilidad.
- **Cuadre a centavo** antes de pasar de etapa.

## 2. Etapas

| # | Etapa | Entrada → Salida | Criterio de salida |
|---|---|---|---|
| 1 | Extracción | DBF (copia) → tablas neutrales (CSV/Parquet) + diccionario de datos por empresa | Conteo por tabla y empresa; hash del origen |
| 2 | Perfilado | Tablas neutrales → reporte de calidad (nulos, duplicados, NIT inválidos, fechas imposibles) | Reporte revisado |
| 3 | Mapeo | Diccionario → plan de mapeo (campo origen → tabla destino, regla, responsable) | Mapeo firmado por Contabilidad |
| 4 | Transformación | Neutral → formato de carga | Reglas probadas con casos sintéticos |
| 5 | Carga a laboratorio | Formato de carga → MariaDB 11.8.9 aislada | Carga repetible dos veces con el mismo resultado |
| 6 | Conciliación | Laboratorio ↔ Milenium | Diferencias = 0 o explicadas |
| 7 | Ensayos de corte | Procedimiento completo cronometrado | 2 ensayos exitosos, con reversión probada |
| 8 | Corte real | Autorizado por ti | Acta de cuadre |
| 9 | Retención | Archivo histórico de solo lectura | Hash y consulta verificados |

## 3. Qué se migra, qué se archiva, qué no (según la auditoría previa §18)

| Decisión | Contenido |
|---|---|
| **Migrar** | Catálogo de cuentas; clientes y proveedores activos; saldos de apertura por cuenta; cartera abierta por documento; obligaciones abiertas; anticipos y notas por liquidar; cheques en tránsito; saldos y última conciliación bancaria; series y último correlativo; UUID/serie/número/autorización de facturas vigentes |
| **Archivar** (solo lectura, consultable) | Partidas históricas (196 002 líneas en KT) si Contabilidad opta por saldos iniciales; XML/PDF certificados; historial FEL `f61`; documentos de CxP cerrados; bancos de ejercicios cerrados |
| **No migrar** | Series sin FEL (0A, FL) salvo consulta; formas preimpresas; permisos de Milenium; menús; módulos sin uso; empresas de prueba; **credenciales** (se crean nuevas) |
| **Decisión pendiente** | Historia completa vs saldos iniciales (doc 08, pregunta M-01) |

## 4. Mapeo (esquema a completar con Contabilidad)

| Origen (tabla Milenium, inferida de la auditoría) | Destino NOVALVION | Regla | Estado |
|---|---|---|---|
| `co01` catálogo | `cont_cuentas` | Jerarquía y imputabilidad: **falta definir** (B02) | Pendiente |
| `co02/co03` partidas | `cont_asientos` / `cont_asiento_detalle` | Solo si se migra historia | Pendiente de decisión |
| `cc01` clientes | `fact_cliente_perfil` | Validar NIT, unificar duplicados | Pendiente |
| `cc02` proveedores | `compras_proveedores` + `cxp_proveedor_fiscal` | Unificar códigos | Pendiente |
| `cc03` CxC detalle | `fact_facturas` + cobros | Solo abiertos | Pendiente |
| `b01/b02/b03` bancos | `cont_cuentas_bancarias`, `tes_*` | Saldos y tránsito | Pendiente |
| `f06/f61` facturas y FEL | Archivo + referencias para NC | Preservar íntegro | Pendiente |

Los nombres de tablas vienen de la auditoría estática; hay que validarlos contra la copia real al iniciar la etapa 1.

## 5. Validaciones

- Totales por empresa/entidad/cuenta/período: debe = haber; saldos iniciales = balance de comprobación de Milenium al 31-dic.
- Cartera: suma por cliente igual a Milenium; mismo conteo de documentos abiertos.
- CxP: igual por proveedor.
- Bancos: saldo contable = último saldo conciliado + partidas en tránsito.
- Duplicados: NIT, correlativo de factura, número de cheque.
- Cobertura: toda fila de origen termina en cargada, archivada o rechazada con causa.

## 6. Ensayos y corte

1. Ensayo 1 con datos sintéticos del mismo volumen (verifica rendimiento y procedimiento).
2. Ensayo 2 con copia real en laboratorio aislado, **solo con tu autorización y acuerdo de manejo de datos**.
3. Ensayo 3 cronometrado: ventana de corte realista.
4. **Reversión:** el corte no modifica Milenium; revertir = seguir en Milenium y descartar la carga en NOVALVION (restauración de respaldo previo al corte, probado).
5. **Ventana de congelación:** captura en Milenium suspendida entre el último movimiento migrado y el arranque de NOVALVION; lo posterior se carga como delta.

## 7. Retención histórica

Conservar Milenium completo (datos y ejecutable) en solo lectura por el plazo que Contabilidad/asesor fiscal confirmen (no lo invento: **pregunta M-05**). Preservar `f61` y XML con hash antes de retirar cualquier equipo.

## 8. Riesgos

Reglas implícitas del ejecutable; nombres de tablas distintos a los inferidos; datos sucios; volumen; falta de llave de hardware para abrir Milenium; copias con credenciales en claro (resguardo).
