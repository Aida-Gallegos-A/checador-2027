// Sobres cifrados para la copia externa. El servidor solo tiene la llave pública: puede cerrar sobres, no abrirlos.
// La llave privada viaja cifrada con la frase de quien opera la plataforma; la frase no se guarda en ningún lado.
import {
  createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, scrypt,
} from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const MAGIA = Buffer.from('CDWK1');
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
export const FRASE_MIN = 14;

const clave = (frase, sal) => scryptAsync(String(frase).normalize('NFC'), sal, 32, SCRYPT);

/** Par de llaves nuevo; la privada sale cifrada con la frase. */
export async function crearLlaves(frase) {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const sal = randomBytes(16);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', await clave(frase, sal), iv);
  const datos = Buffer.concat([c.update(privateKey.export({ type: 'pkcs8', format: 'der' })), c.final()]);
  return {
    id: randomBytes(8).toString('hex'),
    publica: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privada_cifrada: { v: 1, sal: sal.toString('base64'), iv: iv.toString('base64'), datos: datos.toString('base64'), sello: c.getAuthTag().toString('base64') },
  };
}

export async function abrirLlave(privadaCifrada, frase) {
  const b = (k) => Buffer.from(privadaCifrada[k], 'base64');
  try {
    const d = createDecipheriv('aes-256-gcm', await clave(frase, b('sal')), b('iv'));
    d.setAuthTag(b('sello'));
    return createPrivateKey({ key: Buffer.concat([d.update(b('datos')), d.final()]), type: 'pkcs8', format: 'der' });
  } catch { throw new Error('La frase no es correcta'); }
}

const derivar = (privada, publica, efimera) => Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: privada, publicKey: publica }), efimera, 'codiwork-copia', 32));

/** Cierra un sobre. `nombre` queda atado al contenido: un archivo no se puede hacer pasar por otro. */
export function cerrar(publicaB64, idLlave, nombre, contenido) {
  const destino = createPublicKey({ key: Buffer.from(publicaB64, 'base64'), type: 'spki', format: 'der' });
  const ef = generateKeyPairSync('x25519');
  const efPub = ef.publicKey.export({ type: 'spki', format: 'der' });
  const iv = randomBytes(12);
  const cabeza = Buffer.concat([MAGIA, Buffer.from(idLlave, 'hex'), efPub, iv]);
  const c = createCipheriv('aes-256-gcm', derivar(ef.privateKey, destino, efPub), iv);
  c.setAAD(Buffer.concat([cabeza, Buffer.from(nombre)]));
  return Buffer.concat([cabeza, c.update(contenido), c.final(), c.getAuthTag()]);
}

const LARGO_EF = 44;
const LARGO_CABEZA = 5 + 8 + LARGO_EF + 12;
export const idDeSobre = (s) => (s.length > LARGO_CABEZA + 16 && s.subarray(0, 5).equals(MAGIA) ? s.subarray(5, 13).toString('hex') : null);

export function abrir(privada, nombre, sobre) {
  if (!idDeSobre(sobre)) throw new Error(`${nombre}: no es un sobre válido`);
  const cabeza = sobre.subarray(0, LARGO_CABEZA);
  const efPub = cabeza.subarray(13, 13 + LARGO_EF);
  try {
    const d = createDecipheriv('aes-256-gcm', derivar(privada, createPublicKey({ key: efPub, type: 'spki', format: 'der' }), efPub), cabeza.subarray(13 + LARGO_EF));
    d.setAAD(Buffer.concat([cabeza, Buffer.from(nombre)]));
    d.setAuthTag(sobre.subarray(-16));
    return Buffer.concat([d.update(sobre.subarray(LARGO_CABEZA, -16)), d.final()]);
  } catch { throw new Error(`${nombre}: está dañado o fue alterado`); }
}
