/**
 * MIL-CONSOL-14 P1 (A14/R03, SOLO laboratorio): DIAGNÓSTICO de segregación de funciones por entidad. SOLO LECTURA: no cambia permisos ni los debilita.
 * Combina las asignaciones fiscales B1 vigentes de la entidad con el catálogo de operaciones que EXIGEN una segunda persona, e informa qué operaciones
 * pueden ejecutarse hoy con dos personas distintas y cuáles no. La política definitiva de niveles de autorización la ratifica la administración (no se configura aquí).
 */
import type { RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx } from "@/lib/contabilidad/estados/estados";

/** Operaciones con segunda persona implementada en código (cada una verificada por pruebas MariaDB). `preparador`/`autorizador` indican la acción B1 de cada rol. */
export const OPERACIONES_SEGREGADAS = [
  { operacion: "A09_ROL", control: "autorizador ≠ ejecutor (A15, contenido ligado)" }, { operacion: "A09_REVOCACION", control: "autorizador ≠ ejecutor (A15)" },
  { operacion: "B14_AJUSTE", control: "autorizador ≠ ejecutor (A15)" }, { operacion: "B14_REVERSO", control: "autorizador ≠ ejecutor (A15)" },
  { operacion: "C06_REVERSO", control: "autorizador ≠ ejecutor (A15)" }, { operacion: "F06_PAGO_AUTORIZAR", control: "preparador ≠ revisor ≠ autorizador ≠ ejecutor (A15)" },
  { operacion: "A10_REGLA_AUTORIZAR", control: "autorizador ≠ creador de la regla (A15)" }, { operacion: "C02_OC_AUTORIZAR", control: "autorizador ≠ ejecutor sobre el contenido (A15)" },
  { operacion: "NOTA_FISCAL_REVERSO", control: "autorizador ≠ ejecutor (A15)" }, { operacion: "B05_APROBAR_BORRADOR", control: "quien preparó el borrador no lo aprueba" },
  { operacion: "E11_CHEQUE_ACREDITAR", control: "custodia y acreditación por personas distintas" },
] as const;

export async function diagnosticarSegregacionLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new AccesoContable("El usuario no tiene autorización fiscal vigente para esta entidad.", 403);
    const [a] = await c.query<RowDataPacket[]>("SELECT f.usuario_id, u.username, f.puede_consultar, f.puede_gestionar, f.puede_aprobar FROM cont_fiscal_asignaciones f JOIN usuarios u ON u.id=f.usuario_id AND u.activo=1 JOIN usuario_empresa ue ON ue.empresa_id=f.empresa_id AND ue.usuario_id=f.usuario_id WHERE f.empresa_id=? AND f.entidad_id=? AND f.vigente=1 ORDER BY f.usuario_id", [empresaId, ambito.entidadId]);
    const usuarios = a.map(r => ({ usuarioId: Number(r.usuario_id), usuario: String(r.username), consulta: Number(r.puede_consultar) === 1, gestion: Number(r.puede_gestionar) === 1, aprobacion: Number(r.puede_aprobar) === 1 }));
    const gestores = usuarios.filter(u => u.gestion), aprobadores = usuarios.filter(u => u.aprobacion);
    const parejas = gestores.flatMap(g => aprobadores.filter(p => p.usuarioId !== g.usuarioId).map(p => ({ gestor: g.usuario, aprobador: p.usuario })));
    const hallazgos: { codigo: string; detalle: string }[] = [];
    if (!aprobadores.length) hallazgos.push({ codigo: "SIN_APROBADORES", detalle: "Ninguna persona tiene aprobación B1 vigente en la entidad: las operaciones con segunda persona no pueden completarse." });
    if (gestores.length && !parejas.length) hallazgos.push({ codigo: "SIN_SEGUNDA_PERSONA", detalle: "No existen dos personas distintas (una con gestión y otra con aprobación): ninguna operación segregada puede completarse." });
    for (const u of usuarios.filter(x => x.gestion && x.aprobacion)) hallazgos.push({ codigo: "GESTION_Y_APROBACION_EN_LA_MISMA_PERSONA", detalle: `${u.usuario} reúne gestión y aprobación: el sistema impide que apruebe lo que ejecutó, pero la política debería ratificar si es admisible.` });
    return { entidadId: ambito.entidadId, usuarios, operaciones: OPERACIONES_SEGREGADAS.map(o => ({ ...o, ejecutableConDosPersonas: parejas.length > 0 })), parejasPosibles: parejas.length, hallazgos,
      aviso: "Diagnóstico de solo lectura sobre políticas SINTÉTICAS de laboratorio. No ratifica la política de segregación ni de permisos por entidad: esa decisión es de la administración." };
  });
}
