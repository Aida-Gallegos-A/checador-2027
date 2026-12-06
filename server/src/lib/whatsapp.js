// Canal de WhatsApp oficial (API de Meta) con una sola línea de Codiwork, siempre con plantillas aprobadas.
// Apagado mientras el portafolio de Meta no se reactive: los avisos pasan por lib/avisos.js.
// Sin configuración activa los mensajes solo se escriben en la consola (modo demo) y quedan anotados como "no enviados".
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { urlApp } from './url.js';

export const VERSION_API = 'v23.0';
const IDIOMA = 'es_MX';

/** Textos para dar de alta en Meta (WhatsApp Manager → Plantillas). {{n}} son las variables, en orden. */
export const PLANTILLAS = {
  codiwork_codigo: { categoria: 'AUTHENTICATION', texto: '*{{1}}* es tu código de verificación. (Meta fija este texto; agrega el botón "Copiar código" y el aviso de seguridad.)' },
  codiwork_convenio: { categoria: 'UTILITY', texto: 'Hola {{1}}. {{2}} te envía tu convenio de registro de jornada, el aviso de privacidad y la política de jornada. Revísalos y fírmalos con el botón.', boton: 'Revisar y firmar' },
  codiwork_resumen: { categoria: 'UTILITY', texto: 'Hola {{1}}. {{2}}: tu registro de jornada del {{3}} al {{4}} está listo ({{5}} h ordinarias, {{6}} h extra). Revisa el detalle por día y confírmalo o indica qué no cuadra.', boton: 'Revisar mi semana' },
  codiwork_recordatorio: { categoria: 'UTILITY', texto: 'Hola {{1}}. Recordatorio de {{2}}: tienes pendiente revisar {{3}}.', boton: 'Revisar' },
};
/** Enlace corto de los botones: /a/{{1}}. f = firma semanal, c = convenio. */
export const enlace = (tipo, id, codigo) => `${tipo}${id}-${codigo}`;

const llave = () => Buffer.from(hkdfSync('sha256', process.env.APP_SECRET ?? 'secreto-de-desarrollo', 'codiwork', 'whatsapp-token', 32));
export function cifrar(texto) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', llave(), iv);
  const d = Buffer.concat([c.update(texto), c.final()]);
  return { iv: iv.toString('base64'), datos: d.toString('base64'), sello: c.getAuthTag().toString('base64') };
}
export function descifrar(x) {
  const d = createDecipheriv('aes-256-gcm', llave(), Buffer.from(x.iv, 'base64'));
  d.setAuthTag(Buffer.from(x.sello, 'base64'));
  return Buffer.concat([d.update(Buffer.from(x.datos, 'base64')), d.final()]).toString();
}

export async function configuracion(db) {
  return (await db.query(`SELECT * FROM config_whatsapp WHERE id = 1`)).rows[0] ?? null;
}

const enmascarar = (t) => (t ? `…${String(t).slice(-4)}` : null);

/**
 * Envía una plantilla (o la escribe en consola si WhatsApp no está activo) y deja constancia en `mensajes`.
 * Nunca lanza error: un mensaje que falla no debe deshacer un registro.
 */
export async function notificar(db, { empresaId = null, empleadoId = null, telefono, plantilla, variables = [], boton = null, referencia = null, consola, idioma = IDIOMA }) {
  const cfg = await configuracion(db).catch(() => null);
  const base = [empresaId, empleadoId, enmascarar(telefono), plantilla, referencia];
  if (!telefono) {
    await db.query(`INSERT INTO mensajes (empresa_id, empleado_id, telefono, plantilla, referencia, estado, error, canal) VALUES ($1, $2, $3, $4, $5, 'fallido', 'Sin teléfono', 'whatsapp_oficial')`, base).catch(() => {});
    return { enviado: false };
  }
  if (!cfg?.activo) {
    if (process.env.MODO_DEMO === 'true') console.log(`[whatsapp → ${telefono}] ${consola}`);
    await db.query(`INSERT INTO mensajes (empresa_id, empleado_id, telefono, plantilla, referencia, estado, canal) VALUES ($1, $2, $3, $4, $5, 'no_enviado', 'whatsapp_oficial')`, base).catch(() => {});
    return { enviado: false };
  }
  const { wamid, error } = await enviarPlantilla(cfg, { telefono, plantilla, variables, boton, idioma });
  await db.query(
    `INSERT INTO mensajes (empresa_id, empleado_id, telefono, plantilla, referencia, estado, wamid, error, canal) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'whatsapp_oficial')`,
    [...base, wamid ? 'aceptado' : 'fallido', wamid, error],
  ).catch(() => {});
  return { enviado: Boolean(wamid), error };
}

/** Envía una plantilla por la API de Meta. Devuelve { wamid } o { error }; no anota nada. */
export async function enviarPlantilla(cfg, { telefono, plantilla, variables = [], boton = null, idioma = IDIOMA }) {
  const componentes = [{ type: 'body', parameters: variables.map((v) => ({ type: 'text', text: String(v) })) }];
  if (plantilla === 'codiwork_codigo') componentes.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: String(variables[0]) }] });
  else if (boton) componentes.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: boton }] });
  let wamid = null;
  let error = null;
  try {
    const r = await fetch(`${process.env.WHATSAPP_API_URL ?? 'https://graph.facebook.com'}/${cfg.version_api}/${cfg.phone_number_id}/messages`, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${descifrar(cfg.token_cifrado)}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: String(telefono).replace(/\D/g, ''), type: 'template',
        template: { name: plantilla, language: { code: idioma }, ...(variables.length || boton ? { components: componentes } : {}) },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) wamid = j.messages?.[0]?.id ?? null;
    else error = `${j.error?.code ?? r.status}: ${j.error?.message ?? 'error'}`.slice(0, 300);
  } catch (e) { error = e.name === 'TimeoutError' ? 'Sin respuesta de Meta' : e.message.slice(0, 300); }
  return { wamid, error };
}

/** Firma de Meta en el webhook: HMAC-SHA256 del cuerpo exacto con el secreto de la app. */
export function firmaValida(cuerpo, encabezado, secretoApp) {
  const esperado = Buffer.from(`sha256=${createHmac('sha256', secretoApp).update(cuerpo ?? '').digest('hex')}`);
  const dado = Buffer.from(String(encabezado ?? ''));
  return esperado.length === dado.length && timingSafeEqual(esperado, dado);
}

export const ORDEN_ESTADO = { aceptado: 1, sent: 2, delivered: 3, read: 4, failed: 5 };
export const urlBoton = () => `${urlApp()}/a/`;
