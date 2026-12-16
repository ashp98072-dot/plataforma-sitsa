# MIL-ACEL-19 P3 — Contrato NEUTRAL de sucursales / establecimientos

**Estado:** IMPLEMENTADO como contrato (sin código ni SQL). No se inventan reglas fiscales: todo lo que depende de normativa o de decisión de Contabilidad/Gerencia queda como PENDIENTE.

## 1. Qué es (neutral)
Un **establecimiento** es una unidad operativa de una **entidad fiscal** `(empresa_id, entidad_id)`. Un establecimiento pertenece a una sola entidad; no existe sin ella.

## 2. Campos mínimos propuestos (sin semántica fiscal)
| Campo | Regla neutral |
|---|---|
| `establecimiento_id` | clave interna autoincremental |
| `(empresa_id, entidad_id)` | obligatorios; FK a `cont_entidades(empresa_id, id)`; todas las claves únicas los incluyen |
| `codigo` | único por entidad; A-Z, 0-9, `.`, `_`, `-`; hasta 30 (mismo patrón que centros de costo y numeraciones) |
| `nombre` | 1–150 |
| `activo` | 0/1; desactivar no borra historia |
| `referencia_externa` | texto opcional (p. ej. código asignado por una autoridad), **sin validar formato** |

## 3. Vínculos permitidos (por referencia, sin FK obligatoria hacia lo existente)
- **Numeraciones** (`cont_numeraciones_lab`): la serie puede declararse por establecimiento con un código convencional (`<SERIE>-<CODIGO_ESTAB>`); no hay columna nueva hasta que se decida.
- **Centros de costo**: un establecimiento puede corresponder a uno o varios centros; relación lógica, nunca automática.
- **Facturación / FEL**: el emisor FEL ya tiene `fel_emisores` por entidad; el establecimiento fiscal que reconoce la autoridad es un dato del emisor y **no** se deduce de este catálogo.

## 4. Reglas de aislamiento y seguridad (heredadas)
Lecturas: módulo contabilidad + B1 consulta. Escrituras: edición del módulo + B1 gestión revalidada en la transacción. Empresa y usuario salen de la sesión; solo la entidad viene del cliente y se valida. Un id de otra entidad o empresa responde “no encontrado” (404), nunca datos.

## 5. PENDIENTE (decisión de negocio/normativa — no implementar)
1. Si el establecimiento es obligatorio en la partida contable, en la factura o en ambos.
2. Reglas de numeración por establecimiento y huecos permitidos.
3. Equivalencias con los establecimientos que reconoce la autoridad fiscal y su ciclo de vida (alta/baja).
4. Si una entidad puede operar con un solo establecimiento “implícito”.
5. Reportes por establecimiento y su conciliación con el ER general (análogo al ER por centro de costo).

Mientras no se decidan, **no se crea tabla** ni se exige establecimiento en ningún escritor.
