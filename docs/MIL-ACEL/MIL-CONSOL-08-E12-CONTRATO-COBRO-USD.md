# MIL-CONSOL-08 — E12: contrato de cobro en moneda extranjera (para Codex)

Laboratorio; **no son políticas empresariales aprobadas**. A+B1 NO APROBADO. No se tocó ningún escritor CxC ni se relajó el motor (sigue aceptando solo GTQ).

## Qué estaba mal
Tesorería pasaba la moneda original (USD) al motor, que la rechazaba; y E12 solo asienta la **diferencia**, no el principal. Faltaba quien valorara el principal a tasa autorizada sin duplicar la diferencia.

## Efecto contable neto (aceptación; USD 100, factura a Q750, cobro a Q7.80)
| Pieza | Quién | Asiento |
|---|---|---|
| Principal | Tesorería (`contabilizarIngreso`, ahora valora) | Dr Bancos 780 / Cr Clientes 780 |
| Diferencia | E12 (`liquidarDiferenciaCambiariaTx`, sin cambios) | Dr Clientes 30 / Cr Ganancia cambiaria 30 |
| **Neto** | | **Bancos +780, Clientes −750 (valor histórico), Ganancia 30** |
Inverso (Q7.20): Dr Bancos 720 / Cr Clientes 720; Dr Pérdida 30 / Cr Clientes 30 → Clientes −750. Sin diferencia (misma tasa): solo principal (Bancos +750, Clientes −750), E12 devuelve `sinDiferencia:true`. Probado en `recorridos-consolidados.db.test.ts` («E12 (MIL-CONSOL-08)»).

## Firmas publicadas (`src/lib/contabilidad/diferencia-cambiaria.ts`)
```ts
valorFuncionalAutorizadoTx(c, empresaId, ambito, { monto, moneda, fecha }) → { valor, monedaFuncional, tasa:{id,version,tasa,fuente,...}, redondeo }   // tasa EXACTA y autorizada
valorizarCobroMonedaExtranjeraTx(c, ctx, { moneda, montoIngreso, fechaLiquidacion, aplicaciones:[{origenTipo, origenId, monto, fechaDocumento}] })
   → { monedaFuncional, tasaLiquidacion:{id,version,tasa,fuente}, redondeo, principalTotal, principalPorAplicacion:[{origenId,monto,principal}] }
liquidarCobroMonedaExtranjeraTx(c, ctx, { ...lo anterior, claveBase })  → valorización + diferencias[] (una por aplicación, clave `${claveBase}-${n}`)
reversarCobroMonedaExtranjeraTx(c, ctx, { diferenciaIds, fecha, motivo })
```
`ctx = { empresaId, ambito, actor:{id,username} }`. Tesorería (`tesoreria/contabilizacion.ts: contabilizarIngreso`) valora **por sí misma** el ingreso en moneda ≠ funcional con `valorFuncionalAutorizadoTx` a la fecha del ingreso: el llamador **no** pasa valores funcionales (no se confía en importes del cliente).

## Instrucciones exactas para Codex (en UNA transacción, con empresa/entidad bloqueadas antes del documento CxC)
1. Registrar el ingreso en Tesorería con `moneda:"USD"`, `monto` = importe original (el ingreso conserva moneda e importe originales).
2. En la misma conexión llamar `liquidarCobroMonedaExtranjeraTx` con las aplicaciones (monto USD por factura, `fechaDocumento` = fecha de la tasa histórica de cada factura). **No** asentar nada más para la diferencia ni para el principal en CxC.
3. Valor histórico de cartera: es el de la tasa del documento (Q750 en el caso); E12 lo preserva por construcción: Clientes neto = principal − diferencia = valor histórico.
4. Cobros parciales / varias facturas: una aplicación por factura; la suma de montos debe igualar el ingreso (`APLICACIONES_NO_CUADRAN`). Si conv(total) ≠ Σ conv(aplicación) se rechaza con `RESIDUO_REDONDEO_NO_POLITICA` (la política de reparto es de Contabilidad; no se inventó). El redondeo es el de `cont_dif_cambio_reglas`.
5. Reversión conjunta: `reversarCobroMonedaExtranjeraTx` + `reversarHecho` de Tesorería en la misma transacción (probado: neto cero).
6. Idempotencia: E12 por clave+huella (`repetido:true`); el motor reconoce el ingreso repetido por contenido económico.

## Rechazos seguros conservados
Sin moneda funcional/regla → el motor mantiene `MONEDA_NO_SOPORTADA` (igual que antes). Con configuración pero sin tasa → `CONTAB_TASA_NO_ENCONTRADA`; tasa sin autorización independiente → `CONTAB_TASA_NO_AUTORIZADA`; nada se escribe (probado con el estado contable intacto). Tesorería ahora conserva el código de monedas en `CONTAB_<codigo>`.

## Alcance exacto de la valoración USD (protección)
`contabilizarIngreso` valora moneda extranjera **solo** si `origenTipo = CXC_COBRO` **y** `tipoEvento = TES_INGRESO_COBRO_CXC` **y** política de contabilización `LABORATORIO` **y** guarda efectiva de laboratorio (`esLaboratorioTx`), además de tasa exacta y autorizada. Cualquier otro origen (`CXC_ANTICIPO_CLIENTE`, `CXP_DEVOLUCION_ANTICIPO`, otros), otro evento, o política fuera de laboratorio **conserva el comportamiento anterior**: el motor rechaza la moneda extranjera (`CONTAB_MONEDA_NO_SOPORTADA`) aunque la entidad tenga tasas válidas. Probado sin efectos parciales (saldos, eventos y asientos intactos) y con GTQ sin cambios (prueba «E12 (MIL-CONSOL-08)», sección 8b). Anticipos y devoluciones en USD requieren su propio tratamiento integral (pendiente).

## Límites
- Valoración a tasa **exacta** de la fecha (sin interpolar ni tolerancia).
- Solo sentido CXC en el orquestador; CXP sigue con `liquidarDiferenciaCambiariaTx` directo (su principal no pasa por Tesorería ingresos).
- No incluye revaluación de saldos abiertos ni anticipos en USD.
