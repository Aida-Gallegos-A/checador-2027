// Servicio único de avisos al trabajador. El resto del sistema dice QUÉ pasó (evento) y aquí se decide POR DÓNDE sale.
//   Orden: push (Mi checador) → correo → WhatsApp oficial → tablet (queda como pendiente visible al checar).
// Cada intento queda en `mensajes` (canal, evento, resultado). Los avisos de firma también en la bitácora, como nota.
// Ningún aviso falla hacia afuera: un aviso que no sale nunca deshace un registro ni una firma.
import { agregarEvento } from './cadena.js';
import { configuracion, enviarPlantilla } from './whatsapp.js';
import { enviarPush, pushConfigurado, suscripcionesDe } from './push.js';
import { urlApp } from './url.js';

export const EVENTOS = {
  convenio_por_firmar: { titulo: 'Convenio por firmar', bitacora: true, tablet: true },
  semana_por_firmar: { titulo: 'Semana por firmar', bitacora: true, tablet: true },
  recordatorio_firma: { titulo: 'Recordatorio de firma', bitacora: true, tablet: true },
  jornada_abierta: { titulo: 'Jornada abierta', bitacora: false, tablet: false },
  comida_no_registrada: { titulo: 'Comida no registrada', bitacora: false, tablet: false },
  revision_resuelta: { titulo: 'Revisión resuelta', bitacora: false, tablet: false },
  // Los que manda RH desde «Hoy»: quedan en la bitácora como constancia de que se le recordó.
  recordatorio_comida: { titulo: 'Recordatorio de comida', bitacora: true, tablet: false },
  recordatorio_salida: { titulo: 'Recordatorio de salida', bitacora: true, tablet: false },
  recordatorio_entrada: { titulo: 'Recordatorio de entrada', bitacora: true, tablet: false },
};
export const ORDEN = ['push', 'correo', 'whatsapp_oficial'];

const enmascarar = (t) => (t ? `…${String(t).slice(-4)}` : null);

/**
 * Canales que envían. Cada uno: disponible(db, ctx) → bool y enviar(db, ctx) → { ok, id?, error? }.
 * Se exportan para poder sustituirlos en las pruebas.
 */
export const canales = {
  // Notificaciones de Mi checador: solo si hay llaves VAPID y el trabajador aceptó notificaciones en su celular.
  push: {
    async disponible(db, ctx) {
      return pushConfigurado() && (await suscripcionesDe(db, ctx.empresaId, ctx.empleado.id)).length > 0;
    },
    enviar: (db, ctx) => enviarPush(db, { empresaId: ctx.empresaId, empleadoId: ctx.empleado.id, titulo: ctx.texto.titulo, cuerpo: ctx.texto.cuerpo, url: `${urlApp()}/#/mi` }), // siempre abre la app: ahí ve y firma lo pendiente
  },
  // Pospuesto: correo. El espacio queda listo para agregarlo sin tocar el resto.
  correo: { disponible: async () => false, enviar: async () => ({ ok: false, error: 'Sin configurar' }) },
  whatsapp_oficial: {
    async disponible(db, ctx) {
      if (!ctx.whatsapp || !ctx.empleado.telefono) return false;
      return Boolean((await configuracion(db).catch(() => null))?.activo);
    },
    async enviar(db, ctx) {
      const r = await enviarPlantilla(await configuracion(db), { telefono: ctx.empleado.telefono, ...ctx.whatsapp });
      return { ok: Boolean(r.wamid), id: r.wamid, error: r.error };
    },
  },
};

async function anotar(db, ctx, canal, estado, extra = {}) {
  await db.query(
    `INSERT INTO mensajes (empresa_id, empleado_id, telefono, plantilla, referencia, estado, wamid, error, canal, evento)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [ctx.empresaId, ctx.empleado.id, canal === 'whatsapp_oficial' ? enmascarar(ctx.empleado.telefono) : null, ctx.whatsapp?.plantilla ?? ctx.evento,
      ctx.referencia, estado, canal === 'whatsapp_oficial' ? extra.id ?? null : null, extra.error ?? null, canal, ctx.evento],
  ).catch((e) => console.error('Aviso sin anotar:', e.message));
}

/**
 * Avisa al trabajador. `texto` = { titulo, cuerpo, url } para push y correo; `whatsapp` = { plantilla, variables, boton }
 * solo si existe plantilla aprobada. Devuelve { canal, enviado }.
 */
export async function avisar(db, { empresaId, empleado, evento, referencia = null, texto, whatsapp = null, registradoPor = null }) {
  const def = EVENTOS[evento];
  if (!def) throw new Error(`Evento de aviso desconocido: ${evento}`);
  const ctx = { empresaId, empleado, evento, referencia, texto, whatsapp };
  let usado = null;
  for (const nombre of ORDEN) {
    const canal = canales[nombre];
    let libre = false;
    try { libre = await canal.disponible(db, ctx); } catch { libre = false; }
    if (!libre) continue;
    let r;
    try { r = await canal.enviar(db, ctx); } catch (e) { r = { ok: false, error: e.message }; }
    await anotar(db, ctx, nombre, r.ok ? 'aceptado' : 'fallido', { id: r.id, error: r.error?.slice(0, 300) });
    if (r.ok) { usado = nombre; break; }
  }
  if (!usado) {
    usado = def.tablet ? 'tablet' : null;
    await anotar(db, ctx, usado ?? 'ninguno', def.tablet ? 'pendiente' : 'sin_canal');
    // En la demo se ve en el registro del servidor qué habría salido.
    if (process.env.MODO_DEMO === 'true') console.log(`[aviso ${evento} → ${empleado.nombre}] ${texto.cuerpo}${texto.url ? ` ${texto.url}` : ''}`);
  }
  if (def.bitacora) {
    await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: empresaId, empleado_id: empleado.id, clase: 'nota',
      datos: {
        asunto: 'aviso_enviado', evento, referencia, canal: usado,
        resultado: ['tablet', null].includes(usado) ? (def.tablet ? 'pendiente' : 'sin_canal') : 'enviado',
        ...(registradoPor ? { registrado_por: registradoPor } : {}),
      },
    })).catch((e) => console.error('Aviso sin bitácora:', e.message));
  }
  return { canal: usado, enviado: !['tablet', null].includes(usado) };
}
