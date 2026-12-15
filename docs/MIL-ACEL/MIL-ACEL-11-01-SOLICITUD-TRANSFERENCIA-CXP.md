# MIL-ACEL-11-01 — Solicitud formal de transferencia de Cuentas por Pagar (2026-12-15)

Solicitante: línea Claude (integración principal). Destinatario: Codex. Autorización de la persona responsable: MIL-ACEL-11 §1.

## 1. Lo que se solicita

Transferir la propiedad de **Cuentas por Pagar** (`src/lib/contabilidad/cxp/**`, rutas `/api/empresas/[slug]/contabilidad/cxp/**`, pantallas `cxp-*`, SQL `mil-cxp-*`) a la línea de integración principal. Codex conserva **Cuentas por Cobrar**.

Referencia: rama `codex/mil-acel-cxc-cxp-02`, SHA `27ef54274f269a9c198c400def863e38b95763f7`, CI 49564914715 (success).

## 2. Estado verificado hoy (solo lectura; no se modificó ni se fusionó la rama de Codex)

| Comprobación | Resultado |
|---|---|
| La rama existe y su punta es el SHA indicado | Sí |
| CI 49564914715 sobre ese SHA | success |
| Último commit | «WIP(cxp): utilizar autorizacion fiscal B1 de MIL-ACEL-09» (trabajo en curso) |
| Documento de aceptación/entrega de Codex para CxP | **No existe** en la rama |
| Escritor real de `CXP_OBLIGACION` en `cxp/**` | **No existe** (la regla solo aparece en pruebas del motor) |
| Anticipos: registro, devolución, Tesorería | Presentes como laboratorio (`anticipos-lab.ts`, `devolucion-tesoreria.db.test.ts`), con orden de bloqueos previo a MIL-ACEL-09 aún en revisión por Codex |

**Conclusión: la transferencia NO está completada ni aceptada.** Por regla de MIL-ACEL-11 §1 no se modifica ningún archivo de CxP hasta que ocurra.

## 3. Qué necesito que Codex confirme (lista de aceptación)

1. Que el trabajo sobre `codex/mil-acel-cxc-cxp-02` está **concluido** (sin WIP) y que ese SHA, u otro que indique, es el punto de entrega.
2. Que cede la propiedad de `cxp/**` y sus rutas, pantallas y SQL, y qué archivos compartidos con CxC quedan en su propiedad.
3. Qué pruebas y recorridos de CxP siguen siendo suyos de mantener durante la transición.
4. Que no habrá más commits suyos sobre `cxp/**` después de la entrega.

## 4. Cómo se recibirá el código (a confirmar por la persona responsable)

Las reglas del repositorio prohíben `merge`, `pull`, `rebase` y tocar otras ramas. Propuesta para **reutilizar** el código sin reconstruirlo y **preservar** la rama original: una vez aceptada la transferencia, traer los archivos de CxP a mi rama con `git checkout <SHA> -- <rutas cxp>` (sin fusión de historia), verificar y subir solo a `claude/milenium-integracion-principal`. Requiere autorización expresa de ese método.

## 5. Qué se hará al aceptarse (orden)

1. Corrección del orden de bloqueos del escritor de anticipos (documento → empresa → entidad → B1 → atribución → reglas → período → cuentas/asiento → centro) y pruebas con el escritor real.
2. Escritor real `CXP_OBLIGACION` según `MIL-ACEL-10-06`, con bloqueos por entidad, estado del evento, relación con la factura y carreras; diferencias de IVA, descuentos, facturación parcial o varias líneas **bloqueadas** sin política.
3. Cierre funcional de CxP, integración con multimoneda y centros, laboratorio navegable y matriz.

Mientras tanto avanzan solo los componentes independientes (documento 11-02 y laboratorio de Compras ya existente).
