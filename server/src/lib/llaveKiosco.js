// Llave del servidor para los registros que la tablet guarda sin conexión (lineamientos de la STPS, fase 6).
// La tablet cifra el PIN y la foto con la llave pública: en el dispositivo nunca queda el PIN legible, y solo el
// servidor puede abrirlos al recibirlos. La llave privada se guarda cifrada con una llave derivada de APP_SECRET.
//
// Sobre: { llave, iv, datos } en base64. `llave` es una llave AES-256 cifrada con RSA-OAEP (SHA-256); `datos` es el JSON
// cifrado con AES-256-GCM (la etiqueta de 16 bytes va al final, como la deja Web Crypto).
import {
  constants, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, hkdfSync, privateDecrypt, publicEncrypt, randomBytes,
} from 'node:crypto';

const llaveLocal = () => Buffer.from(hkdfSync('sha256', process.env.APP_SECRET ?? 'secreto-de-desarrollo', 'codiwork', 'llave-kiosco', 32));
const OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };

function sellar(texto) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', llaveLocal(), iv);
  const d = Buffer.concat([c.update(texto), c.final()]);
  return { iv: iv.toString('base64'), datos: d.toString('base64'), sello: c.getAuthTag().toString('base64') };
}
function abrirSello(x) {
  const d = createDecipheriv('aes-256-gcm', llaveLocal(), Buffer.from(x.iv, 'base64'));
  d.setAuthTag(Buffer.from(x.sello, 'base64'));
  return Buffer.concat([d.update(Buffer.from(x.datos, 'base64')), d.final()]).toString();
}

const cache = new WeakMap(); // por base de datos (las pruebas abren varias)

/** { publica (SPKI en base64), privada (KeyObject) }. La crea la primera vez. */
export async function llaveKiosco(db) {
  if (cache.has(db)) return cache.get(db);
  const leer = async () => (await db.query(`SELECT publica, privada_cifrada FROM llave_kiosco WHERE id = 1`)).rows[0];
  let f = await leer();
  if (!f) {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    await db.query(
      `INSERT INTO llave_kiosco (id, publica, privada_cifrada) VALUES (1, $1, $2) ON CONFLICT (id) DO NOTHING`,
      [publicKey.toString('base64'), JSON.stringify(sellar(privateKey))],
    );
    f = await leer();
  }
  const sellada = typeof f.privada_cifrada === 'string' ? JSON.parse(f.privada_cifrada) : f.privada_cifrada;
  const v = { publica: f.publica, privada: createPrivateKey(abrirSello(sellada)) };
  cache.set(db, v);
  return v;
}

/** Abre un sobre de la tablet. Devuelve el objeto, o null si no se puede leer (cifrado con otra llave, alterado…). */
export async function abrirSobre(db, sobre) {
  try {
    const { privada } = await llaveKiosco(db);
    const clave = privateDecrypt({ key: privada, ...OAEP }, Buffer.from(sobre.llave, 'base64'));
    const datos = Buffer.from(sobre.datos, 'base64');
    const d = createDecipheriv('aes-256-gcm', clave, Buffer.from(sobre.iv, 'base64'));
    d.setAuthTag(datos.subarray(-16));
    return JSON.parse(Buffer.concat([d.update(datos.subarray(0, -16)), d.final()]).toString());
  } catch {
    return null;
  }
}

/** Lo mismo que hace la tablet con Web Crypto (para pruebas y herramientas). */
export function cerrarSobre(publicaB64, objeto) {
  const clave = randomBytes(32);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', clave, iv);
  const datos = Buffer.concat([c.update(JSON.stringify(objeto)), c.final(), c.getAuthTag()]);
  const publica = createPublicKey({ key: Buffer.from(publicaB64, 'base64'), format: 'der', type: 'spki' });
  return { llave: publicEncrypt({ key: publica, ...OAEP }, clave).toString('base64'), iv: iv.toString('base64'), datos: datos.toString('base64') };
}
