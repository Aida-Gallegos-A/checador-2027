// ZIP mínimo que se escribe por partes (sin cargar todo en memoria). Sin Zip64: máximo 3.5 GB en total.
import { once } from 'node:events';
import { deflateRawSync } from 'node:zlib';

export const ZIP_MAX_BYTES = 3.5 * 1024 ** 3;

const TABLA = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABLA[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function crearZip(salida) {
  const entradas = [];
  let pos = 0;
  async function escribir(buf) {
    if (salida.destroyed) throw new Error('Descarga cancelada');
    pos += buf.length;
    if (pos > ZIP_MAX_BYTES) throw new Error('El archivo es demasiado grande');
    if (!salida.write(buf)) await Promise.race([once(salida, 'drain'), once(salida, 'close')]);
  }
  const fecha = new Date();
  const hora = (fecha.getHours() << 11) | (fecha.getMinutes() << 5) | (fecha.getSeconds() >> 1);
  const dia = ((fecha.getFullYear() - 1980) << 9) | ((fecha.getMonth() + 1) << 5) | fecha.getDate();
  const comun = (e) => {
    const b = Buffer.alloc(26);
    b.writeUInt16LE(20, 0); b.writeUInt16LE(0x0800, 2); b.writeUInt16LE(e.metodo, 4); // 0x0800: nombres en UTF-8
    b.writeUInt16LE(hora, 6); b.writeUInt16LE(dia, 8); b.writeUInt32LE(e.crc, 10);
    b.writeUInt32LE(e.comprimido, 14); b.writeUInt32LE(e.original, 18); b.writeUInt16LE(e.nombre.length, 22);
    return b;
  };
  return {
    async agregar(nombre, datos, { comprimir = true } = {}) {
      const buf = Buffer.isBuffer(datos) ? datos : Buffer.from(datos);
      const cuerpo = comprimir ? deflateRawSync(buf) : buf;
      const e = { nombre: Buffer.from(nombre), metodo: comprimir ? 8 : 0, crc: crc32(buf), comprimido: cuerpo.length, original: buf.length, pos };
      entradas.push(e);
      const firma = Buffer.alloc(4);
      firma.writeUInt32LE(0x04034b50);
      await escribir(Buffer.concat([firma, comun(e), e.nombre]));
      await escribir(cuerpo);
    },
    async terminar() {
      if (entradas.length > 65000) throw new Error('Demasiados archivos');
      const inicio = pos;
      for (const e of entradas) {
        const a = Buffer.alloc(6);
        a.writeUInt32LE(0x02014b50, 0); a.writeUInt16LE(20, 4);
        const z = Buffer.alloc(14);
        z.writeUInt32LE(e.pos, 10);
        await escribir(Buffer.concat([a, comun(e), z, e.nombre]));
      }
      const tam = pos - inicio;
      const f = Buffer.alloc(22);
      f.writeUInt32LE(0x06054b50, 0); f.writeUInt16LE(entradas.length, 8); f.writeUInt16LE(entradas.length, 10);
      f.writeUInt32LE(tam, 12); f.writeUInt32LE(inicio, 16);
      await escribir(f);
      salida.end();
    },
  };
}
