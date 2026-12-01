// Panel de RH · Respaldo y datos: copias de seguridad y descarga de todo lo de la empresa (solo administradores).
// Se monta dentro de rutasRh y funciona aunque el panel esté limitado por pago o por cierre.
import { Router } from 'express';
import { agregarEvento } from '../lib/cadena.js';
import { limitador } from '../lib/limitador.js';
import { exportarEmpresa, respaldarEmpresa } from '../respaldos.js';

export function rutasDatos(db) {
  const r = Router();
  const cupo = limitador(5, 60 * 60 * 1000);
  const soloAdmin = (req, res, next) => (req.usuario.rol === 'admin' ? next() : res.status(403).json({ error: 'Solo un administrador de la empresa puede hacer esto' }));

  r.get('/respaldos', soloAdmin, async (req, res) => {
    const { rows } = await db.query(
      `SELECT id, bytes, eventos, fotos, fotos_faltantes, integro, tipo, creado_por, creado_en FROM respaldos WHERE empresa_id = $1 ORDER BY id DESC LIMIT 30`, [req.empresa.id],
    );
    res.json(rows);
  });

  r.post('/respaldos', soloAdmin, async (req, res) => {
    if (!cupo(`r${req.empresa.id}`)) return res.status(429).json({ error: 'Ya hiciste varios respaldos en la última hora. Espera un poco.' });
    const x = await respaldarEmpresa(db, req.empresa.id, { tipo: 'manual', por: req.usuario.nombre });
    const { archivo, ...publico } = x;
    res.status(201).json(publico);
  });

  r.get('/exportacion', soloAdmin, async (req, res) => {
    if (!cupo(`e${req.empresa.id}`)) return res.status(429).json({ error: 'Ya descargaste varias veces en la última hora. Espera un poco.' });
    try {
      const x = await exportarEmpresa(db, req.empresa.id, async () => {
        res.type('application/zip').set('Cache-Control', 'private, no-store').attachment(`codiwork-datos-${new Date().toISOString().slice(0, 10)}.zip`);
        return res;
      });
      await db.transaction((tx) => agregarEvento(tx, {
        empresa_id: req.empresa.id, clase: 'nota', datos: { asunto: 'exportacion_datos', eventos: x.eventos, fotos: x.fotos, registrado_por: req.usuario.nombre },
      }));
    } catch (e) {
      if (!res.headersSent) return res.status(e.status ?? 500).json({ error: e.status ? e.message : 'No se pudo generar la copia' });
      console.error('Exportación:', e.message);
      res.destroy(); // una descarga cortada no debe parecer completa
    }
  });

  return r;
}
