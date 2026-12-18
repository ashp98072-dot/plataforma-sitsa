import {afterEach,expect,it,vi} from 'vitest';

vi.mock('@/lib/tenant',()=>({requireTenantCxc:vi.fn()}));
vi.mock('@/lib/contabilidad/ambito',async importOriginal=>({...(await importOriginal<typeof import('@/lib/contabilidad/ambito')>()),ambitoDesdeRequest:vi.fn(()=>({entidadId:5})),errorAmbito:vi.fn()}));
vi.mock('@/lib/facturacion/anticipos-lab',()=>({exigirAccesoTx:vi.fn(),listarAnticiposLab:vi.fn(),listarAnticiposPaginadosLab:vi.fn(),registrarAnticipoLab:vi.fn()}));
vi.mock('@/lib/facturacion/aplicaciones-anticipo-lab',()=>({aplicarAnticipoLab:vi.fn(),reversarAplicacionAnticipoLab:vi.fn()}));
import {requireTenantCxc} from '@/lib/tenant';
import {listarAnticiposPaginadosLab} from '@/lib/facturacion/anticipos-lab';
import {GET} from './route';

const ctx={params:Promise.resolve({slug:'qa'})};
afterEach(()=>vi.resetAllMocks());
it('filtra y pagina usando exclusivamente el actor y la empresa de la sesión',async()=>{
 vi.mocked(requireTenantCxc).mockResolvedValue({empresa:{id:1},session:{id:9,username:'actor'}} as never);
 vi.mocked(listarAnticiposPaginadosLab).mockResolvedValue({anticipos:[],movimientos:[],total:121,totalMovimientos:0,pagina:6,paginaMovimientos:1});
 const res=await GET(new Request('http://localhost/x?entidad=5&paginado=1&pagina=6&cliente=demo&empresaId=99&usuarioId=99'),ctx);
 expect(res.status).toBe(200);expect((await res.json()).total).toBe(121);
 expect(listarAnticiposPaginadosLab).toHaveBeenCalledWith({empresaId:1,usuarioId:9,usuario:'actor'},5,expect.objectContaining({pagina:6,cliente:'demo'}));
});
it('rechaza páginas y filtros no válidos antes de consultar',async()=>{
 vi.mocked(requireTenantCxc).mockResolvedValue({empresa:{id:1},session:{id:9,username:'actor'}} as never);
 for(const p of ['pagina=0','pagina=1.5','moneda=EUR','estado=inventado','fecha=2026-02-29','fecha=2026-04-31','fecha=2026-13-01'])expect((await GET(new Request(`http://localhost/x?entidad=5&paginado=1&${p}`),ctx)).status).toBe(400);
 expect(listarAnticiposPaginadosLab).not.toHaveBeenCalled();
});
it('no ejecuta consultas si se revoca el permiso de CxC',async()=>{
 vi.mocked(requireTenantCxc).mockResolvedValue({error:new Response(null,{status:403})} as never);
 expect((await GET(new Request('http://localhost/x?entidad=5&paginado=1'),ctx)).status).toBe(403);
 expect(listarAnticiposPaginadosLab).not.toHaveBeenCalled();
});
it('acepta fechas existentes, incluido el día bisiesto',async()=>{
 vi.mocked(requireTenantCxc).mockResolvedValue({empresa:{id:1},session:{id:9,username:'actor'}} as never);
 vi.mocked(listarAnticiposPaginadosLab).mockResolvedValue({anticipos:[],movimientos:[],total:0,totalMovimientos:0,pagina:1,paginaMovimientos:1});
 expect((await GET(new Request('http://localhost/x?entidad=5&paginado=1&fecha=2024-02-29'),ctx)).status).toBe(200);
 expect(listarAnticiposPaginadosLab).toHaveBeenCalledWith(expect.anything(),5,expect.objectContaining({fecha:'2024-02-29'}));
});
