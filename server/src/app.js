import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { rutasKiosco } from './routes/kiosco.js';
import { rutasRh } from './routes/rh.js';
import { rutasFirmas } from './routes/firmas.js';
import { rutasConvenios } from './routes/convenios.js';
import { rutasYo } from './routes/yo.js';
import { rutasEnlace } from './routes/enlace.js';
import { rutasAuth } from './routes/auth.js';
import { rutasPlataforma } from './routes/plataforma.js';
import { rutasExterna } from './routes/externa.js';
import { rutasWhatsapp } from './routes/whatsapp.js';
import { rutasPublico } from './routes/publico.js';
import { pushConfigurado } from './lib/push.js';

// Pantallas ya compiladas (npm run build). En producción las sirve este mismo servidor.
const WEB_DIST = fileURLToPath(new URL('../../web/dist/', import.meta.url));

export function crearApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // Se guarda el cuerpo exacto: el webhook de Meta firma esos bytes.
  app.use(express.json({ limit: '4mb', verify: (req, _res, buf) => { if (req.url.startsWith('/api/whatsapp/')) req.cuerpoCrudo = buf; } })); // las fotos llegan en base64

  app.get('/api/salud', (_req, res) => res.json({ ok: true, hora_servidor: new Date(), notificaciones: pushConfigurado() }));
  app.use('/api/publico', rutasPublico(db));
  app.use('/api/auth', rutasAuth(db));
  app.use('/api/plataforma', rutasPlataforma(db));
  app.use('/api/externa', rutasExterna(db));
  app.use('/api/whatsapp', rutasWhatsapp(db));
  app.get('/a/:s', (req, res) => {
    const m = /^([fc])(\d+)-(\d{6})$/.exec(req.params.s);
    res.set('Cache-Control', 'no-store').redirect(m ? `/#/${m[1] === 'f' ? 'firma' : 'convenio'}/${m[2]}?c=${m[3]}` : '/');
  });
  // Enlace de firma con NIP: el token va en el fragmento (#) para que no quede en registros de servidores intermedios.
  app.get('/e/:t', (req, res) => {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
    res.redirect(/^[A-Za-z0-9_-]{20,40}$/.test(req.params.t) ? `/#/e/${req.params.t}` : '/');
  });
  // QR de vinculación de Mi checador.
  app.get('/v/:t', (req, res) => {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
    res.redirect(/^[A-Za-z0-9_-]{20,40}$/.test(req.params.t) ? `/#/mi?vincular=${req.params.t}` : '/#/mi');
  });
  app.use('/api/kiosco', rutasKiosco(db));
  app.use('/api/rh', rutasRh(db));
  app.use('/api/firmas', rutasFirmas(db));
  app.use('/api/convenios', rutasConvenios(db));
  app.use('/api/yo', rutasYo(db));
  app.use('/api/enlace', rutasEnlace(db));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

  if (existsSync(WEB_DIST)) {
    app.use(express.static(WEB_DIST, {
      index: 'index.html',
      setHeaders: (res, ruta) => {
        // Los archivos con huella en el nombre (assets/) se cachean; index.html nunca, para ver siempre la última versión.
        res.set('Cache-Control', /[\\/]assets[\\/]/.test(ruta) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.set('Cache-Control', 'no-cache').sendFile('index.html', { root: WEB_DIST }));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'La foto es demasiado grande' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
    console.error(err);
    res.status(500).json({ error: 'Error interno' });
  });
  return app;
}
