// Consultas de verificación del modelo rep_* (solo lectura). Cada una debe devolver 0 filas en un estado sano, salvo
// las marcadas como «alerta» (V3, V4, V5), que son candidatas de reconciliación y no violaciones de integridad.
export const QUERIES_VERIFICACION = {
  // V1 línea vigente en un reporte anulado
  V1: `SELECT l.id FROM rep_reporte_lineas l JOIN rep_reportes r ON r.empresa_id=l.empresa_id AND r.id=l.reporte_id WHERE l.vigente=1 AND r.estado='ANULADO'`,
  // V2 vínculo vigente cuya factura es de otra empresa o entidad (la FK ya lo impide; se vigila ante cambios de esquema)
  V2: `SELECT v.id FROM rep_linea_facturas v JOIN fact_facturas f ON f.id=v.factura_id WHERE v.vigente=1 AND (f.empresa_id<>v.empresa_id OR f.entidad_id<=>NULL OR f.entidad_id<>v.entidad_id)`,
  // V3 (alerta) vínculo vigente huérfano: la factura ya no contiene ese viaje
  V3: `SELECT v.id FROM rep_linea_facturas v JOIN rep_reporte_lineas l ON l.empresa_id=v.empresa_id AND l.id=v.linea_id LEFT JOIN fact_factura_viajes fv ON fv.factura_id=v.factura_id AND fv.plan_id=l.plan_id WHERE v.vigente=1 AND fv.id IS NULL`,
  // V4 (alerta) viaje con línea vigente facturado fuera del reporte
  V4: `SELECT l.id FROM rep_reporte_lineas l JOIN fact_factura_viajes fv ON fv.plan_id=l.plan_id LEFT JOIN rep_linea_facturas v ON v.linea_id=l.id AND v.vigente=1 WHERE l.vigente=1 AND v.id IS NULL`,
  // V5 (alerta) operaciones sin resolver por más de 15 minutos
  V5: `SELECT id FROM rep_operaciones WHERE estado IN ('PENDIENTE','INCIERTA') AND actualizado_en < NOW() - INTERVAL 15 MINUTE`,
  // V6 total aprobado distinto de la suma actual de líneas vigentes
  V6: `SELECT r.id FROM rep_reportes r JOIN (SELECT empresa_id,reporte_id,SUM(monto_final) t FROM rep_reporte_lineas WHERE vigente=1 GROUP BY 1,2) s ON s.empresa_id=r.empresa_id AND s.reporte_id=r.id WHERE r.estado='APROBADO' AND r.aprobado_total<>s.t`,
  // V7 línea cuyo viaje pertenece a otro cliente TMS que el del reporte (la base no puede impedirlo: falta UNIQUE destino en tms_planes_viaje)
  V7: `SELECT l.id FROM rep_reporte_lineas l JOIN tms_planes_viaje p ON p.empresa_id=l.empresa_id AND p.id=l.plan_id WHERE l.vigente=1 AND (p.cliente_id IS NULL OR p.cliente_id<>l.cliente_tms_id)`,
  // V8 vínculo cuya factura es de un cliente comercial distinto al del reporte (puente clientes.tms_cliente_id)
  V8: `SELECT v.id FROM rep_linea_facturas v JOIN rep_reporte_lineas l ON l.empresa_id=v.empresa_id AND l.id=v.linea_id JOIN fact_facturas f ON f.id=v.factura_id JOIN clientes c ON c.empresa_id=f.empresa_id AND c.id=f.cliente_id WHERE v.vigente=1 AND (c.tms_cliente_id IS NULL OR c.tms_cliente_id<>l.cliente_tms_id)`,
};
