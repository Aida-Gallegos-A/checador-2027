// Notificaciones de Mi checador (Web Push estándar del navegador, con llaves VAPID en variables de entorno).
// Sin VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY el canal simplemente no está disponible y los avisos siguen a la tablet.
import * as webpush from 'web-push';

export const pushConfigurado = () => Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
export const clavePublica = () => process.env.VAPID_PUBLIC_KEY ?? null;

let listo = null;
function preparar() {
  const llave = `${process.env.VAPID_PUBLIC_KEY}|${process.env.VAPID_PRIVATE_KEY}`;
  if (listo === llave) return;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:soporte@pragassi.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  listo = llave;
}

/** Quien manda de verdad. Se puede sustituir en pruebas. */
export const emisor = {
  async mandar(suscripcion, carga) {
    preparar();
    await webpush.sendNotification(suscripcion, JSON.stringify(carga), { TTL: 24 * 3600, urgency: 'normal' });
  },
};

/** Suscripción válida del navegador: endpoint https y llaves p256dh/auth. */
export function suscripcionValida(s) {
  return Boolean(s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint) && s.endpoint.length < 2000
    && typeof s.keys?.p256dh === 'string' && typeof s.keys?.auth === 'string');
}

export async function suscripcionesDe(db, empresaId, empleadoId) {
  const { rows } = await db.query(
    `SELECT id, push_suscripcion FROM dispositivos WHERE empresa_id = $1 AND empleado_id = $2 AND revocado_en IS NULL AND push_suscripcion IS NOT NULL`,
    [empresaId, empleadoId],
  );
  return rows;
}

/** Manda a cada dispositivo suscrito. Las suscripciones que el navegador dio de baja (404/410) se quitan. */
export async function enviarPush(db, { empresaId, empleadoId, titulo, cuerpo, url }) {
  const subs = await suscripcionesDe(db, empresaId, empleadoId);
  let enviados = 0;
  let ultimoError = null;
  for (const s of subs) {
    try {
      await emisor.mandar(s.push_suscripcion, { titulo, cuerpo, url });
      enviados += 1;
    } catch (e) {
      ultimoError = e.message;
      if (e.statusCode === 404 || e.statusCode === 410) await db.query(`UPDATE dispositivos SET push_suscripcion = NULL WHERE id = $1`, [s.id]);
    }
  }
  return { ok: enviados > 0, enviados, error: enviados ? null : ultimoError ?? 'Sin suscripciones' };
}
