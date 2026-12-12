/** Un filtro explícito inválido nunca debe interpretarse como acceso a todas las entidades. */
export function filtroEntidadFiscal(params: URLSearchParams): { ok: true; entidadId?: number } | { ok: false; status: 400 | 403 } {
  const valores = params.getAll("entidad");
  if (!valores.length) return { ok: true };
  if (valores.length !== 1) return { ok: false, status: 400 };
  if (valores[0] === "sin") return { ok: false, status: 403 };
  if (!/^[1-9]\d*$/.test(valores[0]) || Number(valores[0]) > 2147483647) return { ok: false, status: 400 };
  return { ok: true, entidadId: Number(valores[0]) };
}
