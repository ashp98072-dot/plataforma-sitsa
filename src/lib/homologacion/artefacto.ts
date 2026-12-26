/**
 * MIL-ACEL-HOSTINGER-02 — Identificador del ARTEFACTO de homologación.
 * En el código versionado y en CUALQUIER paquete productivo vale `null`: el perfil «homologacion-servidor» no puede activarse con ninguna variable de entorno.
 * Solo `scripts/hostinger/pack-homologacion.mjs` lo sustituye (en la copia de trabajo del paquete de homologación) por `hom-<64 hex>`; el verificador de paquetes
 * rechaza cualquier paquete productivo cuyo valor no sea `null`. No editar a mano.
 */
export const ARTEFACTO_HOMOLOGACION: string | null = null;
