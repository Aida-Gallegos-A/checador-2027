// Copia externa: entrega, ya cifrado, lo necesario para levantar Codiwork en otro servidor.
// El token de conexión solo sirve para bajar sobres cerrados; quien lo robe no puede leer nada.
import { createHash, createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { limitador } from '../lib/limitador.js';
import { dirRespaldos } from '../lib/rutas.js';
import { cerrar } from '../lib/sobre.js';
import { hashToken } from '../lib/seguridad.js';

const VARIABLES = ['APP_SECRET', 'PGLITE_DIR', 'STORAGE_DIR', 'RESPALDOS_DIR', 'APP_URL', 'NODE_ENV', 'MODO_DEMO', 'SEMBRAR_DEMO', 'SIMULAR_ANIO', 'DATABASE_URL'];
const DATOS = /^datos-\d{8}-\d{9}\.json\.gz$/;
const FOTO = /^[0-9a-f]{64}\.(jpg|png|webp|pdf)$/; // pdf: escaneo de la bitácora en papel

export const llaveActual = async (db) => (await db.query(`SELECT * FROM copia_externa WHERE activa ORDER BY id DESC LIMIT 1`)).rows[0] ?? null;

async function configuracion(db) {
  const { rows: usuarios } = await db.query(`SELECT to_jsonb(u) AS f FROM usuarios u WHERE rol = 'plataforma' ORDER BY id`);
  return Buffer.from(JSON.stringify({
    formato: 'codiwork-configuracion', version: 1,
    variables: Object.fromEntries(VARIABLES.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])),
    usuarios_plataforma: usuarios.map((u) => u.f),
  }));
}
// Para saber si cambió, sin revelar el contenido.
const version = (b) => createHmac('sha256', process.env.APP_SECRET ?? 'secreto-de-desarrollo').update('copia:').update(b).digest('hex');

async function inventario(db) {
  const cfg = await configuracion(db);
  // Los accesos cambian a cada rato; lo que importa es que cambien las variables o quién opera la plataforma.
  const estable = JSON.parse(cfg);
  for (const u of estable.usuarios_plataforma) delete u.ultimo_acceso;
  const lista = [{ ruta: 'configuracion.json', version: version(JSON.stringify(estable)) }];
  const { rows } = await db.query(`SELECT id FROM empresas ORDER BY id`);
  for (const { id } of rows) {
    const base = path.join(dirRespaldos(), `empresa-${id}`);
    const datos = (await readdir(base).catch(() => [])).filter((x) => DATOS.test(x)).sort().at(-1);
    if (!datos) continue;
    lista.push({ ruta: `empresa-${id}/${datos}` });
    for (const f of (await readdir(path.join(base, 'fotos')).catch(() => [])).filter((x) => FOTO.test(x))) lista.push({ ruta: `empresa-${id}/fotos/${f}` });
  }
  return lista;
}

export function rutasExterna(db) {
  const r = Router();
  const fallos = limitador(30, 15 * 60 * 1000);

  r.use(async (req, res, next) => {
    const token = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    const ll = token && (await db.query(`SELECT * FROM copia_externa WHERE activa AND token_hash = $1`, [hashToken(`externa:${token}`)])).rows[0];
    if (!ll) return fallos(req.ip) ? res.status(401).json({ error: 'Conexión no válida. Crea una nueva en la plataforma.' }) : res.status(429).json({ error: 'Demasiados intentos' });
    req.llave = ll;
    next();
  });

  r.get('/inventario', async (req, res) => {
    const { rows: bajas } = await db.query(`SELECT empresa_id FROM bajas_empresa ORDER BY empresa_id`);
    res.json({ llave: { id: req.llave.llave_id, privada_cifrada: req.llave.privada_cifrada }, archivos: await inventario(db), bajas: bajas.map((b) => b.empresa_id) });
  });

  r.get('/archivo', async (req, res) => {
    const ruta = String(req.query.ruta ?? '');
    let contenido;
    if (ruta === 'configuracion.json') contenido = await configuracion(db);
    else {
      const m = /^empresa-(\d+)\/(fotos\/)?([^/]+)$/.exec(ruta);
      if (!m || !(m[2] ? FOTO : DATOS).test(m[3])) return res.status(400).json({ error: 'Ruta inválida' });
      if (!(await db.query(`SELECT 1 FROM empresas WHERE id = $1`, [Number(m[1])])).rows.length) return res.status(404).json({ error: 'No existe' });
      contenido = await readFile(path.join(dirRespaldos(), ...ruta.split('/'))).catch(() => null);
      if (!contenido) return res.status(404).json({ error: 'No existe' });
      if (m[2] && createHash('sha256').update(contenido).digest('hex') !== m[3].slice(0, 64)) return res.status(409).json({ error: 'La foto no coincide con su huella' });
    }
    const sobre = cerrar(req.llave.publica, req.llave.llave_id, ruta, contenido);
    res.type('application/octet-stream').set({ 'Cache-Control': 'no-store', 'x-sha256': createHash('sha256').update(sobre).digest('hex') }).send(sobre);
  });

  // La computadora avisa cómo le fue, para verlo en la plataforma.
  r.post('/resultado', async (req, res) => {
    const n = (v) => (Number.isInteger(v) && v >= 0 && v < 1e9 ? v : 0);
    const b = req.body ?? {};
    await db.query(`UPDATE copia_externa SET ultimo_intento = now(), archivos = $2, errores = $3, ultima_copia = CASE WHEN $3 = 0 THEN now() ELSE ultima_copia END WHERE id = $1`, [req.llave.id, n(b.archivos), n(b.errores)]);
    res.json({ ok: true });
  });

  return r;
}
