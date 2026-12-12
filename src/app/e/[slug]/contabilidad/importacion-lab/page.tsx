import {notFound} from 'next/navigation';
import {requireTenantModulo} from '@/lib/tenant';
import {permisosEfectivos} from '@/lib/permisos';
import {tienePermiso} from '@/lib/permisos-shared';
import ImportacionLab from '@/components/contabilidad/importacion-lab';
export default async function Pagina({params}:{params:Promise<{slug:string}>}){
 if(process.env.MIL06_ESTADOS_LAB!=='si')notFound();const {slug}=await params;const g=await requireTenantModulo(slug,'contabilidad',true);if(g.error)return <p>Sin permiso de edición.</p>;
 if(g.session.rol!=='Admin'&&!tienePermiso(await permisosEfectivos(g.session.id,g.session.rol),'contabilidad','editar'))return <p>Sin permiso de edición.</p>;
 return <ImportacionLab slug={slug}/>;
}
