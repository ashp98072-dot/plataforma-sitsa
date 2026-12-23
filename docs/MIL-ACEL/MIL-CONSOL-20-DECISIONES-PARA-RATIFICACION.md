# MIL-CONSOL-20 — Decisiones contables para ratificación

Para Walter / Contabilidad. Cada decisión es una pregunta concreta con un ejemplo numérico y las consecuencias de cada alternativa. **No requiere leer código.** Mientras no se decida, el sistema se comporta como se indica en «Hoy» y ninguna política queda inventada. Todos los montos son sintéticos (IVA 12 % solo como ilustración de laboratorio, **no** una tasa aprobada).

---
## D-1. Factura emitida sin certificar: ¿qué debe pasar?
**Ejemplo:** se emite la factura F-100: base Q1,000.00 + IVA Q120.00 = **Q1,120.00**, pero la certificación fiscal no se obtuvo.
**Hoy:** la factura aparece como *pendiente de certificación*; en cartera se muestra aparte como **exposición comercial Q1,120.00**; el Mayor de Clientes (1201) **no** cambia; no admite cobros (si se activa la guarda). No puede certificarse después: solo se anula o se vuelve a facturar.
- **A.** Permitir certificar una factura ya emitida (nuevo flujo). Al certificarse se contabiliza: Mayor +Q1,120.00. *Consecuencia:* cubre el caso de fallos temporales del certificador; requiere definir plazo máximo y quién puede hacerlo.
- **B.** No permitir emitir sin certificar (la emisión y la certificación son un solo paso; si falla, queda en borrador). *Consecuencia:* nunca existen pendientes; una caída del certificador detiene la facturación.
- **C.** Dejarlo como está (anular y re-facturar). *Consecuencia:* queda un número de factura consumido y una anulación por cada fallo.

## D-2. ¿Cuándo se reconoce la cuenta por cobrar?
**Ejemplo:** factura de Q1,120.00 emitida el 20-dic, certificada el 22-dic.
- **A. (vigente)** al certificar: el Mayor sube el 22-dic. *Consecuencia:* la cartera contable del 21-dic no incluye Q1,120.00 aunque ya se entregó.
- **B.** al emitir: el Mayor sube el 20-dic. *Consecuencia:* hay obligación contabilizada de un documento que podría no certificarse; exigiría un reverso si se rechaza.

## D-3. Pagos simples anteriores (sin asiento)
**Ejemplo:** pago legado de **Q200.00** sobre una factura contabilizada de Q1,120.00.
**Hoy:** la cartera baja a Q920.00 pero el Mayor sigue en Q1,120.00; el reporte muestra una **diferencia explicada de Q200.00** (no oculta).
- **A.** Generar la partida de cobro (Caja/Banco contra Clientes) por esos pagos. *Consecuencia:* la diferencia desaparece, pero se crean partidas con fecha posterior a la del pago: requiere definir fecha contable y período.
- **B.** Migrarlos al cobro integrado (que sí genera asiento) uno por uno. *Consecuencia:* más trabajo, trazabilidad completa.
- **C.** Mantenerlos como diferencia explicada y documentada. *Consecuencia:* el Mayor y la cartera no cuadran nunca para esos documentos.

## D-4. Notas de crédito/débito sin asiento
**Ejemplo:** nota de crédito de **Q100.00** aplicada a F-100 con la contabilización de notas apagada.
**Hoy (configurable):** si se enciende «exigir asiento», la nota **se rechaza** salvo que pueda asentarse (Devoluciones 4105 / Clientes 1201); si no, baja la cartera Q100.00 sin tocar el Mayor y queda listada como «efecto sin asiento».
- **A.** Exigir siempre el asiento (recomendado técnicamente). *Consecuencia:* ninguna nota altera la cartera sin el Mayor; las notas anteriores se quedan como diferencia explicada hasta decidir D-3.
- **B.** Permitir notas solo-cartera (memorándum). *Consecuencia:* la diferencia con el Mayor crece con cada nota.
Además: ¿se regularizan con partida las notas anteriores? (no se generó ninguna partida retroactiva).

## D-5. Facturas migradas / de saldo inicial
**Ejemplo:** saldo inicial migrado de un cliente: **Q5,000.00**, sin factura emitida por el sistema ni evento contable.
**Hoy:** la guarda de elegibilidad está **apagada** (si estuviera encendida bloquearía cobros sobre esos saldos).
- **A.** Los saldos migrados se tratan como CONTABILIZADOS por el asiento de apertura (mecanismo de saldos iniciales) y la guarda se enciende. *Consecuencia:* cobros posibles; requiere que cada saldo migrado tenga su asiento de apertura.
- **B.** Mantener la guarda apagada. *Consecuencia:* un cobro sobre una factura pendiente de certificación se acepta (queda visible como «liquidado sobre no contabilizadas»).

## D-6. Versión fiscal con fecha retroactiva
**Ejemplo:** IVA ventas v1 = 12 % hasta el 19-dic; ya existe una factura del 15-dic (base Q1,000.00, IVA Q120.00). Alguien crea v2 = 10 % **desde el 10-dic sin fin**.
**Hoy:** se **rechaza** (409): aplicarla cambiaría la regla bajo la que ya existe esa factura (IVA Q120.00 vs Q100.00). Los documentos siempre conservan su versión.
- **A.** Nunca permitir retroactividad sobre documentos (vigente). 
- **B.** Permitirla solo si el período está abierto y **no** hay documentos (ya cubierto: se permite si no hay efecto).
- **C.** Permitirla con excepción autorizada que anule y re-emita los documentos afectados. *Consecuencia:* requiere definir quién autoriza, cómo se reversan las partidas y el efecto en declaraciones.

## D-7. Guardas de Compras (R12): ratificación de 4 archivos
Dos pruebas heredadas comparan **todo el repositorio** contra el commit base `aebfdc1e` y fallan por cambios de otros proyectos. Se propone una guarda que inspecciona **solo los commits que tocan Compras** (candidato `src/lib/compras/guarda-alcance-compras.ts`, 6 pruebas, incluye pruebas negativas).
Las únicas desviaciones reales de commits de Compras son **4 pares commit/archivo** (commits `6253e186` y `dd042e69`, Codex, 2026-12-03): `sql/preflight-mil-cont04-recepcion-candidato.sql` y `sql/postcheck-mil-cont04-recepcion-candidato.sql` (**solo lectura**, 0 sentencias DDL/DML).
- **A.** Ratificar esos 2 archivos como excepción exacta y sustituir las dos guardas por la nueva. 
- **B.** No ratificar: se mantienen las 2 fallas conocidas y los archivos se mueven fuera de `sql/` (decisión de Codex).

## D-8. A+B1 (O09)
Sigue **NO APROBADO**. Se requiere aprobación expresa de la administración.
