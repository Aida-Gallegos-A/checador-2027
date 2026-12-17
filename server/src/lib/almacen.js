// Guarda la foto de evidencia. En producción se cambia por S3 o similar sin tocar las rutas.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { dirAlmacen } from './rutas.js';

const MAX_BYTES = 2 * 1024 * 1024;

/**
 * Recibe una foto en data URL (image/jpeg o image/png), la guarda con su sha256 como nombre
 * y devuelve la huella. La huella va a la bitácora: si la foto se cambia, ya no coincide.
 */
export async function guardarFoto(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(dataUrl ?? '');
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;

  const huella = createHash('sha256').update(bytes).digest('hex');
  const dir = path.join(dirAlmacen(), 'fotos');
  await mkdir(dir, { recursive: true });
  const archivo = `${huella}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  await writeFile(path.join(dir, archivo), bytes);
  return { foto_sha256: huella, foto_archivo: archivo, foto_bytes: bytes.length };
}

const EVIDENCIA_MAX_BYTES = 2.5 * 1024 * 1024;
const EXTENSION = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/**
 * Foto o escaneo (PDF) de la bitácora en papel. Se guarda igual que las fotos (nombre = huella), para que entre en
 * los respaldos y se pueda verificar. Devuelve { foto_sha256, foto_archivo, foto_bytes } o null.
 */
export async function guardarEvidencia(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,(.+)$/.exec(dataUrl ?? '');
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length === 0 || bytes.length > EVIDENCIA_MAX_BYTES) return null;
  if (m[1] === 'application/pdf' && bytes.subarray(0, 5).toString() !== '%PDF-') return null;
  const huella = createHash('sha256').update(bytes).digest('hex');
  const dir = path.join(dirAlmacen(), 'fotos');
  await mkdir(dir, { recursive: true });
  const archivo = `${huella}.${EXTENSION[m[1]]}`;
  await writeFile(path.join(dir, archivo), bytes);
  return { foto_sha256: huella, foto_archivo: archivo, foto_bytes: bytes.length };
}
