import type { Connection, RowDataPacket } from 'mysql2/promise';

/** Actualización exclusiva del servicio MariaDB desechable del CI financiero. */
export async function migrarCuotasCi(c: Connection): Promise<void> {
  if (process.platform !== 'linux' || process.env.GITHUB_ACTIONS !== 'true' || process.env.CXC_FINANCIERO_CI !== 'si') throw new Error('Solo CI financiero desechable.');
  const [identidad] = await c.query<RowDataPacket[]>('SELECT DATABASE() db,VERSION() version,@@datadir datadir,@@port puerto,@@foreign_key_checks fks');
  const s=identidad[0];
  if (s.db!=='mil06_ci_desechable' || !String(s.version).startsWith('11.8.9-MariaDB') || s.datadir!=='/var/lib/mysql/' || Number(s.puerto)!==3306 || Number(s.fks)!==1) throw new Error('Base de CI inesperada.');
  const [tablas]=await c.query<RowDataPacket[]>("SELECT TABLE_NAME nombre,ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('fact_facturas','fact_cobros','fact_cobro_aplicaciones','cxc_plan_cuotas_lab','cxc_cuota_lab','cxc_cuota_aplicacion_lab','cxc_cuota_historial_lab')");
  if(tablas.length!==7 || tablas.some(t=>t.motor!=='InnoDB'))throw new Error('Tablas o motor incompatibles.');
  const [inconsistencias]=await c.query<RowDataPacket[]>(`SELECT
    (SELECT COUNT(*) FROM cxc_plan_cuotas_lab p LEFT JOIN fact_facturas f ON f.empresa_id=p.empresa_id AND f.entidad_id=p.entidad_id AND f.id=p.factura_id WHERE f.id IS NULL) planes,
    (SELECT COUNT(*) FROM cxc_cuota_lab q LEFT JOIN cxc_plan_cuotas_lab p ON p.empresa_id=q.empresa_id AND p.entidad_id=q.entidad_id AND p.id=q.plan_id WHERE p.id IS NULL) cuotas,
    (SELECT COUNT(*) FROM cxc_cuota_aplicacion_lab a LEFT JOIN cxc_cuota_lab q ON q.empresa_id=a.empresa_id AND q.entidad_id=a.entidad_id AND q.id=a.cuota_id LEFT JOIN cxc_plan_cuotas_lab p ON p.empresa_id=q.empresa_id AND p.entidad_id=q.entidad_id AND p.id=q.plan_id LEFT JOIN fact_cobros c ON c.empresa_id=a.empresa_id AND c.entidad_id=a.entidad_id AND c.id=a.cobro_id LEFT JOIN fact_cobro_aplicaciones f ON f.empresa_id=a.empresa_id AND f.entidad_id=a.entidad_id AND f.cobro_id=a.cobro_id AND f.factura_id=p.factura_id WHERE q.id IS NULL OR p.id IS NULL OR c.id IS NULL OR f.id IS NULL) aplicaciones,
    (SELECT COUNT(*) FROM cxc_cuota_historial_lab h LEFT JOIN cxc_plan_cuotas_lab p ON p.empresa_id=h.empresa_id AND p.entidad_id=h.entidad_id AND p.id=h.plan_id WHERE p.id IS NULL) historial`);
  if(Object.values(inconsistencias[0]).some(v=>Number(v)!==0))throw new Error('Existen referencias de cuotas incompatibles.');
  const esperadas=[
    {tabla:'cxc_plan_cuotas_lab',nombre:'fk_plan_factura_lab',columnas:'empresa_id,entidad_id,factura_id',destino:'fact_facturas',referidas:'empresa_id,entidad_id,id',ddl:'ALTER TABLE cxc_plan_cuotas_lab ADD CONSTRAINT fk_plan_factura_lab FOREIGN KEY (empresa_id,entidad_id,factura_id) REFERENCES fact_facturas(empresa_id,entidad_id,id)'},
    {tabla:'cxc_cuota_aplicacion_lab',nombre:'fk_cuota_cobro_lab',columnas:'empresa_id,entidad_id,cobro_id',destino:'fact_cobros',referidas:'empresa_id,entidad_id,id',ddl:'ALTER TABLE cxc_cuota_aplicacion_lab ADD CONSTRAINT fk_cuota_cobro_lab FOREIGN KEY (empresa_id,entidad_id,cobro_id) REFERENCES fact_cobros(empresa_id,entidad_id,id)'},
  ];
  const [fks]=await c.query<RowDataPacket[]>(`SELECT TABLE_NAME tabla,CONSTRAINT_NAME nombre,REFERENCED_TABLE_NAME destino,GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) columnas,GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION) referidas FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL AND TABLE_NAME IN ('cxc_plan_cuotas_lab','cxc_cuota_aplicacion_lab') GROUP BY TABLE_NAME,CONSTRAINT_NAME,REFERENCED_TABLE_NAME`);
  for(const fk of esperadas){
    const coincide=fks.some(f=>f.tabla===fk.tabla&&f.destino===fk.destino&&f.columnas===fk.columnas&&f.referidas===fk.referidas);
    if(!coincide&&fks.some(f=>f.nombre===fk.nombre))throw new Error('Nombre de restricción incompatible.');
  }
  for(const fk of esperadas)if(!fks.some(f=>f.tabla===fk.tabla&&f.destino===fk.destino&&f.columnas===fk.columnas&&f.referidas===fk.referidas))await c.query(fk.ddl);
}
