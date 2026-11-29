// Registros de campo guardados en el teléfono hasta que el servidor confirma que los recibió.
// Primero se guarda, luego se envía: si se corta la señal o se cierra la app, no se pierde nada.
import { yo } from './api.js';

const EN_LINEA_MS = 60_000; // pasado este tiempo, ya no se puede usar la hora del servidor
const DEFINITIVOS = [400, 404, 409, 413, 422]; // reintentar no cambiaría la respuesta

let bd;
function abrir() {
  bd ??= new Promise((ok, mal) => {
    const p = indexedDB.open('checador-campo', 1);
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
    t.onabort = () => mal(t.error ?? new Error('No se pudo guardar en el teléfono'));
  });
}

const poner = (item) => operar('readwrite', (s) => s.put(item));
export const descartar = (id) => operar('readwrite', (s) => s.delete(id));
export const listar = async (empleadoId) => (await operar('readonly', (s) => s.getAll()))
  .filter((x) => x.empleado_id === empleadoId).sort((a, b) => a.hora_dispositivo.localeCompare(b.hora_dispositivo));

/** Guarda un registro en el teléfono. Si esto falla, el registro NO quedó y hay que avisar. */
export async function encolar(empleadoId, ruta, cuerpo) {
  const item = {
    id_cliente: crypto.randomUUID(), empleado_id: empleadoId, ruta, cuerpo,
    hora_dispositivo: new Date().toISOString(), sin_conexion: false, error: null,
  };
  await poner(item);
  return item;
}

let enviando = null;
/**
 * Envía lo pendiente en orden. Devuelve { respuestas: Map(id_cliente → respuesta), sinSesion }.
 * Solo se borra del teléfono lo que el servidor confirmó.
 */
export function enviarPendientes(empleadoId) {
  // Si ya hay un envío en curso se espera y se repite, para incluir lo que se acaba de guardar.
  const previo = enviando ?? Promise.resolve();
  const turno = previo.catch(() => {}).then(() => enviar(empleadoId));
  enviando = turno;
  return turno;
}

async function enviar(empleadoId) {
  const respuestas = new Map();
  for (const item of await listar(empleadoId)) {
    if (item.error) continue;
    const tarde = item.sin_conexion || Date.now() - Date.parse(item.hora_dispositivo) > EN_LINEA_MS;
    try {
      const r = await yo.campo(item.ruta, {
        ...item.cuerpo, id_cliente: item.id_cliente, hora_dispositivo: item.hora_dispositivo,
        sin_conexion: tarde, enviado_en: new Date().toISOString(),
      });
      await descartar(item.id_cliente);
      respuestas.set(item.id_cliente, r);
    } catch (e) {
      if (e.status === 401) return { respuestas, sinSesion: true };
      if (DEFINITIVOS.includes(e.status)) { await poner({ ...item, error: e.message }); continue; }
      await poner({ ...item, sin_conexion: true });
      break; // sin señal o servidor ocupado: se reintenta después, en el mismo orden
    }
  }
  return { respuestas, sinSesion: false };
}

/** Ubicación en este momento, o null si no se pudo. Nunca se consulta de forma continua. */
export function ubicacionAhora() {
  if (!navigator.geolocation) return Promise.resolve(null);
  return new Promise((ok) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords: c }) => ok({ lat: c.latitude, lng: c.longitude, precision_m: c.accuracy }),
      () => ok(null),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}
