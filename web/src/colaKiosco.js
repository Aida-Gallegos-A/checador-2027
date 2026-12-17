// Registros que la tablet hace sin internet (lineamientos de la STPS). El PIN y la foto se cifran con la llave
// pública del servidor antes de guardarse: en la tablet nunca queda el PIN legible ni se sabe de quién es cada
// registro. Al volver la conexión se envían en orden; solo se borra lo que el servidor confirmó.
import { kiosco } from './api.js';

const LLAVE = 'checador.kiosco.llave';
const DEFINITIVOS = [400, 404, 409, 413, 422]; // reintentar no cambiaría la respuesta

let bd;
function abrir() {
  bd ??= new Promise((ok, mal) => {
    const p = indexedDB.open('checador-kiosco', 1);
    p.onupgradeneeded = () => p.result.createObjectStore('cola', { keyPath: 'id_cliente' });
    p.onsuccess = () => ok(p.result);
    p.onerror = () => { bd = undefined; mal(p.error); };
  });
  return bd;
}
async function operar(modo, fn) {
  const t = (await abrir()).transaction('cola', modo);
  const s = fn(t.objectStore('cola'));
  return new Promise((ok, mal) => {
    t.oncomplete = () => ok(s.result);
    t.onerror = () => mal(t.error);
    t.onabort = () => mal(t.error ?? new Error('No se pudo guardar en la tablet'));
  });
}
const poner = (item) => operar('readwrite', (s) => s.put(item));
const quitar = (id) => operar('readwrite', (s) => s.delete(id));
export const pendientes = async () => (await operar('readonly', (s) => s.getAll())).sort((a, b) => a.hora_dispositivo.localeCompare(b.hora_dispositivo));

/** Guarda la llave pública del servidor (se pide cada vez que hay conexión). */
export async function actualizarLlave() {
  try { localStorage.setItem(LLAVE, (await kiosco.llave()).publica); } catch { /* sin conexión: se queda la anterior */ }
}
export const tieneLlave = () => Boolean(localStorage.getItem(LLAVE));

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function b64Grande(buf) {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Cifra { pin, tipo, foto, id_cliente }: llave AES al azar para los datos y RSA-OAEP para la llave AES. */
async function cerrarSobre(objeto) {
  const publica = await crypto.subtle.importKey('spki', deB64(localStorage.getItem(LLAVE)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const clave = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, clave, new TextEncoder().encode(JSON.stringify(objeto)));
  const llave = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publica, await crypto.subtle.exportKey('raw', clave));
  return { llave: b64(llave), iv: b64(iv), datos: b64Grande(datos) };
}

/** Guarda un registro hecho sin conexión. Si esto falla, el registro NO quedó y hay que avisar. */
export async function guardarSinConexion({ pin, tipo, foto }) {
  if (!tieneLlave()) throw new Error('Esta tablet todavía no puede registrar sin conexión: necesita conectarse una vez.');
  const id_cliente = crypto.randomUUID();
  const item = { id_cliente, hora_dispositivo: new Date().toISOString(), sobre: await cerrarSobre({ pin, tipo, foto: foto ?? null, id_cliente }), error: null };
  await poner(item);
  return { tipo, hora: item.hora_dispositivo };
}

let enviando = null;
/** Envía lo pendiente en orden. Devuelve cuántos quedan por enviar. */
export function enviarPendientes() {
  enviando ??= (async () => {
    try {
      for (const item of await pendientes()) {
        if (item.error) continue;
        try {
          await kiosco.checarSinConexion({
            id_cliente: item.id_cliente, sobre: item.sobre, hora_dispositivo: item.hora_dispositivo, enviado_en: new Date().toISOString(),
          });
          await quitar(item.id_cliente);
        } catch (e) {
          if (DEFINITIVOS.includes(e.status)) { await poner({ ...item, error: e.message }); continue; }
          break; // sin señal o servidor ocupado: se reintenta después, en el mismo orden
        }
      }
    } finally { enviando = null; }
  })();
  return enviando.then(async () => (await pendientes()).filter((x) => !x.error).length);
}
