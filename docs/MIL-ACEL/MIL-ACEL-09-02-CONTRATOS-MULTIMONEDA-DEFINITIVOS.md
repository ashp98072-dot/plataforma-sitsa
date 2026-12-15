# MIL-ACEL-09 §2 — Contratos técnicos definitivos de multimoneda para escritores (CxC, CxP, Tesorería)

Estado: **contrato técnico definitivo de laboratorio** (complementa `MIL-ACEL-08-02-CONTRATO-MULTIMONEDA.md`). Las decisiones empresariales (moneda funcional, fuente de tasas, revaluación) siguen **pendientes**; este contrato no las toma.

## 1. Qué ofrece el módulo (`src/lib/contabilidad/monedas/monedas.ts`)

| Necesidad del escritor | Función | Transacción | Autorización B1 |
|---|---|---|---|
| Resolver la tasa aplicable | `obtenerTasa(empresa, ámbito, {origen,destino,fecha,politica,maxDias})` | propia, solo lectura | consulta |
| Dejar una conversión trazable | `registrarConversion(...)` | propia (inserta fila inmutable) | gestión |
| Consultar conversiones de un documento | `listarConversiones(empresa, ámbito, {tipo,id})` | propia, solo lectura | consulta |
| Calcular diferencia cambiaria (sin contabilizar) | `calcularDiferenciaCambio(...)` | propia, solo lectura | consulta |
| Verificar moneda en catálogo | `listarMonedas`, `obtenerConfiguracion` | propia, solo lectura | consulta |

Las rutas HTTP equivalentes están bajo `/api/empresas/[slug]/contabilidad/monedas/…` (catalogo, configuracion, tasas, consulta, conversiones, diferencia-cambio, historial, reporte).

## 2. Reglas (obligatorias para quien escribe)

1. **Aritmética exacta.** Los importes viajan como cadenas decimales; nunca `number`. La conversión usa BigInt con redondeo explícito (`HALF_UP | HALF_EVEN | DOWN`) y el decimal de la moneda destino.
2. **Sin tasas inventadas.** Toda tasa se registra con `tipoFuente` (`MANUAL|OFICIAL|SINTETICO|IMPORTADO`) y `fuente` obligatoria. Sin tasa para la fecha, `obtenerTasa` falla (`TASA_NO_ENCONTRADA`); la política `ANTERIOR` exige `maxDias` (0–31) y nunca hay tasa inversa implícita.
3. **Inmutabilidad.** Cambiar una tasa crea una versión nueva; la conversión guarda `tipoCambioId` + versión + tasa: el documento no cambia si la tasa se corrige después.
4. **Sin conversión automática de obligaciones.** Ninguna función convierte un saldo de CxC/CxP por sí sola; el escritor decide y lo registra.
5. **Moneda del documento:** debe existir y estar activa en `cont_monedas` de la entidad. `monedasCxpSinCatalogo` (09-05) detecta lo contrario.
6. **Orden de bloqueos:** las funciones abren su propia transacción (empresa → entidad → autorización). El escritor las llama **antes** de abrir la suya (resolver tasa, registrar conversión) y guarda el id resultante; no debe llamarlas mientras sostiene bloqueos de nivel posterior.
7. **Idempotencia:** `registrarConversion` **no** es idempotente por sí sola. El escritor usa `referenciaTipo/referenciaId` y consulta `listarConversiones` antes de repetir. Si Codex confirma este uso se agregará una clave única; no se asume.
8. **Diferencia cambiaria:** requiere regla activa (cuentas de ganancia/pérdida de la entidad); se calcula, no se contabiliza. Contabilizar es del motor con reglas aprobadas.

## 3. Errores (`ErrorMonedas`, `codigo`)

`MONEDA_NO_ENCONTRADA`, `MONEDA_INACTIVA`, `CONFIG_FALTANTE`, `DECIMALES_INMUTABLES`, `MONEDAS_IGUALES`, `FUENTE_INVALIDA`, `FUENTE_REQUERIDA`, `TASA_INVALIDA`, `TASA_NO_ENCONTRADA`, `REDONDEO_NO_COINCIDE`, `REGLA_NO_DEFINIDA`, `CUENTA_NO_ENCONTRADA`, `FECHA_INVALIDA`, `CAMPO_INVALIDO`, aritmética (`NUMERO_INVALIDO`, `DECIMALES_EXCEDIDOS`, `REDONDEO_INVALIDO`), `SIN_AUTORIZACION_FISCAL` (403), `CONFLICTO` (409, reintentable; nunca equivale a denegación).

## 4. Historial y reportes

Toda alta/cambio queda en `cont_moneda_historial` (objeto, referencia, acción, detalle, usuario, fecha) — solo inserciones. `reporteMonetario` totaliza conversiones por par con aritmética exacta y no revalúa nada.

## 5. Pendiente (decisión empresarial)

Moneda funcional definitiva, fuente oficial de tasas y periodicidad, política de revaluación y tratamiento fiscal de la diferencia cambiaria.
