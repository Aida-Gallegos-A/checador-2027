// Rutas públicas del sitio de venta (otro dominio): sin sesión, con CORS y límite de envíos.
import { Router } from 'express';
import { limitador } from '../lib/limitador.js';
import { correoValido, normalizarCorreo } from '../lib/sesiones.js';

const ORIGENES = ['checklist', 'demo'];
const texto = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null);

/** Orígenes permitidos: SITIO_ORIGENES (separados por coma). Sin configurar, cualquiera (el formulario es público). */
function origenPermitido(origen) {
  const lista = (process.env.SITIO_ORIGENES ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  if (!lista.length) return '*';
  return origen && lista.includes(origen) ? origen : null;
}

export function rutasPublico(db) {
  const r = Router();
  const porIp = limitador(5, 60 * 60 * 1000);

  r.use((req, res, next) => {
    const permitido = origenPermitido(req.get('origin'));
    if (permitido) {
      res.set('Access-Control-Allow-Origin', permitido);
      res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'content-type');
      res.set('Access-Control-Max-Age', '86400');
      if (permitido !== '*') res.set('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(permitido ? 204 : 403);
    next();
  });

  r.post('/prospecto', async (req, res) => {
    const b = req.body ?? {};
    // Campo trampa: invisible para personas; si viene lleno es un robot. Se responde "ok" sin guardar.
    if (texto(b.sitio_web, 200)) return res.json({ ok: true });
    const nombre = texto(b.nombre, 120);
    const empresa = texto(b.empresa, 160);
    const telefono = texto(b.telefono, 30)?.replace(/[^\d+]/g, '') || null;
    const correo = texto(b.correo, 160) ? normalizarCorreo(b.correo) : null;
    const empleados = Number.isInteger(Number(b.empleados)) && Number(b.empleados) > 0 ? Math.min(Number(b.empleados), 100000) : null;
    const origen = ORIGENES.includes(b.origen) ? b.origen : 'checklist';

    if (!nombre || !empresa) return res.status(400).json({ error: 'Escribe tu nombre y el de tu empresa.' });
    if (!telefono && !correo) return res.status(400).json({ error: 'Déjanos un WhatsApp o un correo para contactarte.' });
    if (telefono && !/^\+?\d{10,15}$/.test(telefono)) return res.status(400).json({ error: 'Revisa el número de WhatsApp: deben ser 10 dígitos.' });
    if (correo && !correoValido(correo)) return res.status(400).json({ error: 'Revisa el correo.' });
    if (b.acepta !== true) return res.status(400).json({ error: 'Para continuar, acepta el aviso de privacidad.' });
    if (!porIp(req.ip)) return res.status(429).json({ error: 'Recibimos varios envíos desde tu conexión. Intenta más tarde o escríbenos por WhatsApp.' });

    await db.query(
      'INSERT INTO prospectos (nombre, empresa, empleados, telefono, correo, origen) VALUES ($1, $2, $3, $4, $5, $6)',
      [nombre, empresa, empleados, telefono, correo, origen],
    );
    console.log(`Sitio: nuevo prospecto (${origen}) de ${empresa}`);
    res.status(201).json({ ok: true });
  });

  return r;
}
