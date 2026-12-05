// Webhook de Meta: confirma la conexión y recibe el estado de cada mensaje (enviado, entregado, leído, falló).
import { Router } from 'express';
import { configuracion, descifrar, firmaValida, ORDEN_ESTADO } from '../lib/whatsapp.js';
import { igualSeguro } from '../lib/seguridad.js';

const ESTADO = { sent: 'enviado', delivered: 'entregado', read: 'leido', failed: 'fallido' };

export function rutasWhatsapp(db) {
  const r = Router();

  r.get('/webhook', async (req, res) => {
    const cfg = await configuracion(db);
    if (cfg && req.query['hub.mode'] === 'subscribe' && igualSeguro(String(req.query['hub.verify_token'] ?? ''), cfg.verificacion)) {
      return res.type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
    }
    res.sendStatus(403);
  });

  r.post('/webhook', async (req, res) => {
    const cfg = await configuracion(db);
    if (!cfg?.secreto_app_cifrado || !firmaValida(req.cuerpoCrudo, req.get('x-hub-signature-256'), descifrar(cfg.secreto_app_cifrado))) return res.sendStatus(401);
    for (const entrada of req.body?.entry ?? []) {
      for (const cambio of entrada.changes ?? []) {
        for (const s of cambio.value?.statuses ?? []) {
          if (!ESTADO[s.status] || typeof s.id !== 'string') continue;
          // Llegan en desorden: solo se avanza (enviado → entregado → leído); un fallo siempre se anota.
          await db.query(
            `UPDATE mensajes SET estado = $2, actualizado_en = now(), error = COALESCE($3, error)
              WHERE wamid = $1 AND ($4 = 5 OR COALESCE((SELECT x FROM (VALUES ('aceptado',1),('enviado',2),('entregado',3),('leido',4),('fallido',5)) v(e, x) WHERE e = estado), 0) < $4)`,
            [s.id, ESTADO[s.status], s.errors?.[0] ? `${s.errors[0].code}: ${s.errors[0].title ?? ''}`.slice(0, 300) : null, ORDEN_ESTADO[s.status]],
          );
        }
        if (cambio.value?.messages?.length) await db.query(`UPDATE config_whatsapp SET respuestas_recibidas = respuestas_recibidas + $1 WHERE id = 1`, [cambio.value.messages.length]);
      }
    }
    res.sendStatus(200);
  });

  return r;
}
