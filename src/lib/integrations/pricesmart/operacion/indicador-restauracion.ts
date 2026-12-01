import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';

// PRICESMART-CIERRE-02 — lectura del INDICADOR DE RESTAURACIÓN que publica root en el host del sandbox (propuesta: docs/integraciones/pricesmart/PRICESMART-CIERRE-02-INDICADOR-RESTAURACION.md).
// Es la ÚNICA evidencia que habilita escrituras de Operaciones en homologación. La AUSENCIA de una marca nunca prueba nada: hace falta un indicador POSITIVO, controlado por root,
// con formato exacto. Cualquier otra cosa → INCIERTO (la escritura se bloquea):
//  · ruta FIJA (sin variable de entorno que la redirija a un directorio vacío o ajeno);
//  · cada directorio de la ruta (/, /var, /var/lib y el propio) es un directorio REAL (no enlace), de root y sin escritura para grupo ni otros (nadie más puede sustituirlo);
//  · el archivo se abre con O_NOFOLLOW y se valida con fstat sobre el MISMO descriptor (sin carrera entre comprobar y leer): archivo regular, de root, sin escritura para
//    grupo/otros, un solo enlace, tamaño acotado;
//  · contenido exacto `ESTADO=LIBRE|EN_CURSO` + `GENERACION=<n>`; la generación permite detectar una restauración que empiece entre la comprobación y la confirmación.
//  · fuera de Linux no hay garantías de propietario/permisos: INCIERTO.
export const DIRECTORIO_INDICADOR = '/var/lib/pricesmart-sandbox-estado';
export const ARCHIVO_INDICADOR = 'restauracion';
const MAX_BYTES = 256;
const FORMATO = /^ESTADO=(LIBRE|EN_CURSO)\nGENERACION=([0-9]{1,12})\n?$/;

export type Indicador = { estado: 'LIBRE'; generacion: number } | { estado: 'EN_CURSO'; generacion: number } | { estado: 'INCIERTO'; motivo: string };
type Stat = { isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean; uid: number; mode: number; nlink: number; size: number; dev: number; ino: number };
export type FsIndicador = {
  platform: string;
  lstat: (p: string) => Stat;
  open: (p: string, flags: number) => number;
  fstat: (fd: number) => Stat;
  read: (fd: number, buf: Buffer) => number;
  close: (fd: number) => void;
};
const FS_REAL: FsIndicador = { platform: process.platform, lstat: (p) => lstatSync(p), open: (p, f) => openSync(p, f), fstat: (fd) => fstatSync(fd),
  read: (fd, buf) => readSync(fd, buf, 0, buf.length, 0), close: (fd) => closeSync(fd) };

const deRootSinEscrituraAjena = (s: Stat) => s.uid === 0 && (s.mode & 0o022) === 0;

export function leerIndicadorRestauracion(fs: FsIndicador = FS_REAL, dir: string = DIRECTORIO_INDICADOR): Indicador {
  if (fs.platform !== 'linux') return { estado: 'INCIERTO', motivo: 'PLATAFORMA' };
  if (!path.posix.isAbsolute(dir) || path.posix.normalize(dir) !== dir) return { estado: 'INCIERTO', motivo: 'RUTA' };
  // Cadena de directorios: /, /var, /var/lib, /var/lib/pricesmart-sandbox-estado.
  const cadena: string[] = []; for (let d = dir; ; d = path.posix.dirname(d)) { cadena.unshift(d); if (d === '/') break; }
  for (const d of cadena) {
    let s: Stat; try { s = fs.lstat(d); } catch { return { estado: 'INCIERTO', motivo: 'DIRECTORIO_AUSENTE' }; }
    if (s.isSymbolicLink() || !s.isDirectory()) return { estado: 'INCIERTO', motivo: 'DIRECTORIO_NO_REAL' };
    if (!deRootSinEscrituraAjena(s)) return { estado: 'INCIERTO', motivo: 'DIRECTORIO_NO_PROTEGIDO' };
  }
  const archivo = path.posix.join(dir, ARCHIVO_INDICADOR);
  let fd: number;
  try { fd = fs.open(archivo, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); }
  catch { return { estado: 'INCIERTO', motivo: 'INDICADOR_AUSENTE' }; }
  try {
    const s = fs.fstat(fd);
    if (!s.isFile() || !deRootSinEscrituraAjena(s) || s.nlink !== 1 || s.size <= 0 || s.size > MAX_BYTES) return { estado: 'INCIERTO', motivo: 'INDICADOR_NO_PROTEGIDO' };
    const buf = Buffer.alloc(MAX_BYTES + 1); const n = fs.read(fd, buf);
    if (n !== s.size) return { estado: 'INCIERTO', motivo: 'INDICADOR_INCONSISTENTE' };
    const m = FORMATO.exec(buf.subarray(0, n).toString('utf8'));
    if (!m) return { estado: 'INCIERTO', motivo: 'INDICADOR_FORMATO' };
    const generacion = Number(m[2]);
    return m[1] === 'LIBRE' ? { estado: 'LIBRE', generacion } : { estado: 'EN_CURSO', generacion };
  } catch { return { estado: 'INCIERTO', motivo: 'INDICADOR_ILEGIBLE' }; }
  finally { try { fs.close(fd); } catch { /* ya cerrado */ } }
}

/** ¿Siguen permitidas las escrituras con la MISMA generación que se comprobó al entrar? (se llama justo antes de confirmar la transacción) */
export const sigueLibre = (generacionInicial: number, fs?: FsIndicador) => { const i = leerIndicadorRestauracion(fs); return i.estado === 'LIBRE' && i.generacion === generacionInicial; };
