# MIL-CONSOL-06 — Entrega

Rama `claude/milenium-consolidacion-lab`, base `6ae386f2`. Laboratorio con datos sintéticos. **A+B1 sigue NO APROBADO.** Sin merge a main, despliegue, migración real, FEL real ni acceso a producción. Sin equivalencia ni homologación con Milenium.

## Estado de verificación (fc4cfb2a)
- CI «MIL integración amplia» **50340837078: 8/8 jobs en verde** (incluye `navegador-consolidado` con MariaDB 11.8.9) y «MIL-ACEL CxC» 50340837004 en verde. Es la **primera ejecución verde con los bloques A, B, C y D**; los intentos previos fallaron por defectos reales o del arnés, corregidos sin debilitar aserciones (abajo).
- Suite consolidada local 28/28; Tesorería 170/170; `src/lib/contabilidad`+`tesoreria`+`facturacion` 1956 pruebas verdes; `tsc` y `eslint` limpios en lo tocado; `next build --webpack` completo exitoso (sin errores).
- Estado de cada pieza: IMPLEMENTADO + VERIFICADO TÉCNICAMENTE (MariaDB y navegador real donde se indica). NO PROBADO con la cartera de CxC (Codex) ni APROBADO PARA PRODUCCIÓN.

## Bloques
| Bloque | Resultado | Commits |
|---|---|---|
| A. H12 formatos de cheque | API + pantalla «Formatos de cheque»; muestra SINTÉTICA obligatoria identificada (CHECK en base), vista previa PDF, aprobación independiente, un vigente por cuenta, historial, retiro, verificación de huella, uso al imprimir; permisos, B1 y aislamiento; sección de navegador 5e. No se inventa ningún diseño bancario real. | c6c7224b |
| B. E08 compensaciones | Contrato CxP transaccional en la conexión del llamador (identidad por NIT, saldo, autorización independiente, un solo orden de bloqueos, idempotencia, conciliación auxiliar/Mayor, rollback conjunto, aislamiento, rechazo sin política). Sin pagos ni desembolsos bancarios. | dda1b28c y siguiente |
| C. E11/H13 cheques recibidos | Ciclo registro→custodia→consignación (confirma otra persona)→acreditación con evidencia, rechazo, cancelación, vencimiento configurable, posfechados, trazabilidad, API, pantalla, CSV y contrato para CxC. No toca disponibilidad, Mayor ni cartera. Sección de navegador 5f. | 225821f7 |
| D. E12 diferencias cambiarias | Escritor del motor sobre el módulo de monedas existente: tasas con autorización independiente, regla explícita, 4 eventos del motor, trazabilidad, idempotencia, reversión, rollback conjunto, rechazo sin política (`REGLA_NO_DEFINIDA`, `TASA_NO_AUTORIZADA`, `DIFERENCIA_SIN_POLITICA`, `POLITICA_INCONSISTENTE`). | e0cbb899 |
| E. Matriz | H12 y E11 → clase 3. **137/195 = 70,3 %** (antes 135 = 69,2 %). E08/E12 solo contratos: no se reclasifican. H13 (posfechados EMITIDOS) sin cambio. | este commit |
| F. CXC-14 | NO incorporado: sigue sin incremento verde publicado para coexistencia; el crédito sigue no operativo. | — |

## Defectos hallados y corregidos por el CI (sin debilitar aserciones)
1. Las pruebas E08/E12 dejaban movimientos vigentes en Clientes que la cartera no explica → el chequeo «cartera vs Mayor» del navegador detectó el residuo (1000.00). Las pruebas ahora revierten (93c09b63).
2. Pantallas: la recarga de lista y la carga de muestra borraban el aviso de error de una acción (defecto real de pantalla, formatos de cheque y cheques recibidos) (259fcd24, 3890378a).
3. Arnés: reintentos de infraestructura acotados y registrados (solo si no hubo escritura) en desconciliar tránsito y en el duplicado de cheque recibido (79189250, fc4cfb2a).

## Contratos para Codex
Ver `docs/MIL-ACEL/MIL-CONSOL-06-CONTRATOS-CODEX.md` (firmas, orden de bloqueos, códigos de error y qué sigue siendo de Codex).

## Dependencias de negocio abiertas
- Política contable definitiva de compensaciones, diferencias cambiarias (cuentas y reglas del motor) y cheques recibidos: Contabilidad. Las reglas/roles sintéticos son de laboratorio.
- Formatos bancarios reales de cheque: requieren muestra física y aprobación (H12).
- Plazo de vigencia de cheques, política de posfechados y de cheques emitidos posfechados (H13), reposición.
- Aplicación de cheques/compensaciones/diferencias a documentos de cartera: Codex (E04, CXC-14). Límite de crédito no operativo; notas sin asiento definitivo.
- Otros P0 abiertos (I04, A14, N09, O03…) dependen de decisiones o archivos externos; no se inventaron numeración, políticas fiscales ni cuentas.
