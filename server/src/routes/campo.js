// Panel de RH · Campo: sitios, asignaciones, puntos de rondín y lo que pasó cada día.
// Se monta dentro de rutasRh: la sesión ya está validada y req.empresa es la del usuario.
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { agregarEvento } from '../lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, sumarDias } from '../lib/jornada.js';
import { dirAlmacen } from '../lib/rutas.js';
import { empleadosActivos, tieneConvenioFirmado } from '../servicios.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const limpio = (v, n = 120) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

function validarSitio(s) {
  if (!s.nombre) return 'Escribe el nombre del sitio';
  if (!Number.isFinite(s.lat) || Math.abs(s.lat) > 90 || !Number.isFinite(s.lng) || Math.abs(s.lng) > 180) return 'Ubicación inválida';
  if (!Number.isInteger(s.radio_m) || s.radio_m < 30 || s.radio_m > 5000) return 'El radio debe ser de 30 a 5,000 metros';
  return null;
}
const numero = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

export function rutasCampo(db) {
  const r = Router();
  const constancia = (tx, req, datos) => agregarEvento(tx, { empresa_id: req.empresa.id, clase: 'nota', datos: { ...datos, registrado_por: req.usuario.nombre } });
  const sitioDe = async (c, req, id) => (await c.query(`SELECT * FROM sitios WHERE id = $1 AND empresa_id = $2`, [Number(id) || 0, req.empresa.id])).rows[0];

  // ---------- Sitios ----------
  r.get('/sitios', async (req, res) => {
    const { rows: sitios } = await db.query(`SELECT id, nombre, lat, lng, radio_m, activo FROM sitios WHERE empresa_id = $1 ORDER BY activo DESC, nombre`, [req.empresa.id]);
    const { rows: asig } = await db.query(
      `SELECT es.sitio_id, es.empleado_id FROM empleado_sitios es JOIN sitios s ON s.id = es.sitio_id WHERE s.empresa_id = $1`, [req.empresa.id],
    );
    const { rows: puntos } = await db.query(`SELECT id, sitio_id, nombre, codigo, activo FROM puntos_ronda WHERE empresa_id = $1 ORDER BY id`, [req.empresa.id]);
    res.json(sitios.map((s) => ({
      ...s, empleado_ids: asig.filter((a) => a.sitio_id === s.id).map((a) => a.empleado_id), puntos: puntos.filter((p) => p.sitio_id === s.id),
    })));
  });

  r.post('/sitios', async (req, res) => {
    const b = req.body ?? {};
    const s = { nombre: limpio(b.nombre), lat: numero(b.lat), lng: numero(b.lng), radio_m: b.radio_m === undefined ? 150 : numero(b.radio_m) };
    const error = validarSitio(s);
    if (error) return res.status(400).json({ error });
    const sitio = await db.transaction(async (tx) => {
      const { rows: [x] } = await tx.query(
        `INSERT INTO sitios (empresa_id, nombre, lat, lng, radio_m) VALUES ($1, $2, $3, $4, $5) RETURNING id, nombre, lat, lng, radio_m, activo`,
        [req.empresa.id, s.nombre, s.lat, s.lng, s.radio_m],
      );
      await constancia(tx, req, { asunto: 'sitio_alta', sitio_id: x.id, ...s });
      return x;
    });
    res.status(201).json({ ...sitio, empleado_ids: [], puntos: [] });
  });

  r.patch('/sitios/:id', async (req, res) => {
    const b = req.body ?? {};
    const resultado = await db.transaction(async (tx) => {
      const antes = await sitioDe(tx, req, req.params.id);
      if (!antes) return { status: 404, error: 'Sitio no encontrado' };
      const s = {
        nombre: b.nombre !== undefined ? limpio(b.nombre) : antes.nombre,
        lat: b.lat !== undefined ? numero(b.lat) : antes.lat,
        lng: b.lng !== undefined ? numero(b.lng) : antes.lng,
        radio_m: b.radio_m !== undefined ? numero(b.radio_m) : antes.radio_m,
        activo: typeof b.activo === 'boolean' ? b.activo : antes.activo,
      };
      const error = validarSitio(s);
      if (error) return { status: 400, error };
      const cambios = Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== antes[k]).map(([k, v]) => [k, { antes: antes[k], despues: v }]));
      if (Object.keys(cambios).length) {
        await tx.query(`UPDATE sitios SET nombre = $2, lat = $3, lng = $4, radio_m = $5, activo = $6 WHERE id = $1`, [antes.id, s.nombre, s.lat, s.lng, s.radio_m, s.activo]);
        await constancia(tx, req, { asunto: 'sitio_cambio', sitio_id: antes.id, cambios });
      }
      return { sitio: { id: antes.id, ...s } };
    });
    if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });
    res.json(resultado.sitio);
  });

  // Quién trabaja en el sitio. Solo personal de campo de la misma empresa.
  r.put('/sitios/:id/empleados', async (req, res) => {
    const pedidos = Array.isArray(req.body?.empleado_ids) ? [...new Set(req.body.empleado_ids.map(Number))].filter(Number.isInteger) : null;
    if (!pedidos) return res.status(400).json({ error: 'Lista de empleados inválida' });
    const resultado = await db.transaction(async (tx) => {
      const sitio = await sitioDe(tx, req, req.params.id);
      if (!sitio) return { status: 404, error: 'Sitio no encontrado' };
      const { rows } = await tx.query(
        `SELECT id FROM empleados WHERE empresa_id = $1 AND modalidad = 'campo' AND id = ANY($2::int[])`, [req.empresa.id, pedidos],
      );
      if (rows.length !== pedidos.length) return { status: 400, error: 'Solo se puede asignar personal de campo de tu empresa' };
      await tx.query(`DELETE FROM empleado_sitios WHERE sitio_id = $1`, [sitio.id]);
      for (const id of pedidos) await tx.query(`INSERT INTO empleado_sitios (empleado_id, sitio_id) VALUES ($1, $2)`, [id, sitio.id]);
      await constancia(tx, req, { asunto: 'sitio_asignacion', sitio_id: sitio.id, empleado_ids: pedidos });
      return { empleado_ids: pedidos };
    });
    if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });
    res.json(resultado);
  });

  // ---------- Puntos de rondín ----------
  r.post('/sitios/:id/puntos', async (req, res) => {
    const nombre = limpio(req.body?.nombre);
    if (!nombre) return res.status(400).json({ error: 'Escribe el nombre del punto (por ejemplo: Bodega norte)' });
    const punto = await db.transaction(async (tx) => {
      const sitio = await sitioDe(tx, req, req.params.id);
      if (!sitio) return null;
      const { rows: [p] } = await tx.query(
        `INSERT INTO puntos_ronda (empresa_id, sitio_id, nombre, codigo) VALUES ($1, $2, $3, $4) RETURNING id, sitio_id, nombre, codigo, activo`,
        [req.empresa.id, sitio.id, nombre, randomBytes(12).toString('base64url')],
      );
      await constancia(tx, req, { asunto: 'punto_ronda_alta', punto_id: p.id, sitio_id: sitio.id, nombre });
      return p;
    });
    if (!punto) return res.status(404).json({ error: 'Sitio no encontrado' });
    res.status(201).json(punto);
  });

  r.patch('/puntos/:id', async (req, res) => {
    if (typeof req.body?.activo !== 'boolean') return res.status(400).json({ error: 'Falta activo' });
    const punto = await db.transaction(async (tx) => {
      const { rows: [p] } = await tx.query(
        `UPDATE puntos_ronda SET activo = $3 WHERE id = $1 AND empresa_id = $2 RETURNING id, sitio_id, nombre, codigo, activo`,
        [Number(req.params.id) || 0, req.empresa.id, req.body.activo],
      );
      if (p) await constancia(tx, req, { asunto: 'punto_ronda_cambio', punto_id: p.id, activo: p.activo });
      return p;
    });
    if (!punto) return res.status(404).json({ error: 'Punto no encontrado' });
    res.json(punto);
  });

  // ---------- El día en campo ----------
  r.get('/campo', async (req, res) => {
    const z = req.empresa.zona_horaria;
    const fecha = typeof req.query.fecha === 'string' && FECHA.test(req.query.fecha) ? req.query.fecha : fechaLocal(new Date(), z);
    const { rows } = await db.query(
      `SELECT b.id, b.clase, b.hora, b.datos, b.empleado_id, e.nombre AS empleado, c.nombre AS centro
         FROM bitacora b JOIN empleados e ON e.id = b.empleado_id
         LEFT JOIN centros c ON c.id = (b.datos->>'centro_id')::int AND c.empresa_id = b.empresa_id
        WHERE b.empresa_id = $1 AND b.hora >= $2 AND b.hora < $3
          AND (b.clase = 'visita' OR (b.clase = 'checada' AND (e.modalidad = 'campo' OR b.datos->>'lugar' = 'campo')))
        ORDER BY b.hora DESC, b.id DESC`,
      [req.empresa.id, inicioDelDiaLocal(fecha, z), inicioDelDiaLocal(sumarDias(fecha, 1), z)],
    );
    const registros = rows.map((e) => ({
      id: e.id, clase: e.clase, hora: e.hora, empleado: e.empleado, tipo: e.datos.tipo ?? e.datos.accion,
      lugar: e.datos.lugar_nombre ?? (e.centro ? `Tablet ${e.centro}` : null), punto: e.datos.punto_nombre ?? null, nota: e.datos.nota ?? null,
      gps: e.datos.evidencia?.gps ?? null, sitio: e.datos.evidencia?.sitio ?? null, tiene_foto: Boolean(e.datos.evidencia?.foto_archivo),
      banderas: e.datos.banderas ?? [], sin_conexion: e.datos.sin_conexion === true, recibido_en: e.datos.recibido_en ?? null,
    }));
    // Rondines: cuántas veces se registró cada punto activo ese día.
    const { rows: puntos } = await db.query(
      `SELECT p.id, p.nombre, s.nombre AS sitio FROM puntos_ronda p JOIN sitios s ON s.id = p.sitio_id
        WHERE p.empresa_id = $1 AND p.activo AND s.activo ORDER BY s.nombre, p.id`, [req.empresa.id],
    );
    const rondas = puntos.map((p) => {
      const pases = rows.filter((e) => e.clase === 'visita' && e.datos.punto_id === p.id);
      return { ...p, pases: pases.length, ultimo: pases[0]?.hora ?? null };
    });
    const sinConvenio = [];
    for (const e of (await empleadosActivos(db, req.empresa.id)).filter((x) => x.modalidad === 'campo' && !x.sin_evidencia)) {
      if (!(await tieneConvenioFirmado(db, req.empresa.id, e.id))) sinConvenio.push({ id: e.id, nombre: e.nombre, telefono: Boolean(e.telefono) });
    }
    res.json({ fecha, registros, rondas, sin_convenio: sinConvenio });
  });

  // Foto de evidencia de un registro de la empresa, verificada contra su huella.
  r.get('/fotos/:eventoId', async (req, res) => {
    const { rows: [e] } = await db.query(
      `SELECT datos FROM bitacora WHERE id = $1 AND empresa_id = $2 AND clase = 'checada'`, [Number(req.params.eventoId) || 0, req.empresa.id],
    );
    const ev = e?.datos.evidencia;
    if (!ev?.foto_archivo) return res.status(404).json({ error: 'Sin foto' });
    let bytes;
    try { bytes = await readFile(path.join(dirAlmacen(), 'fotos', path.basename(ev.foto_archivo))); } catch { return res.status(404).json({ error: 'No se encontró el archivo de la foto' }); }
    if (createHash('sha256').update(bytes).digest('hex') !== ev.foto_sha256) return res.status(409).json({ error: 'La foto no coincide con su huella: fue alterada' });
    res.type(path.extname(ev.foto_archivo)).set('Cache-Control', 'private, no-store').send(bytes);
  });

  return r;
}
