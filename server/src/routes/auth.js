// Inicio de sesión con correo y contraseña (RH, administradores de cada empresa y la plataforma).
import { Router } from 'express';
import { estadoCuenta } from '../lib/cuenta.js';
import { limitador } from '../lib/limitador.js';
import { igualSeguro } from '../lib/seguridad.js';
import {
  abrirSesion, cerrarOtrasSesiones, cerrarSesion, compararFantasma, CONTRASENA_MIN, correoValido, crearUsuario,
  hashContrasena, normalizarCorreo, requiereSesion, tokenDe, verificarContrasena,
} from '../lib/sesiones.js';
import { codigoAltaPlataforma, hayUsuarioPlataforma } from './plataforma.js';

const ERROR_ACCESO = 'Correo o contraseña incorrectos';

export function rutasAuth(db) {
  const r = Router();
  const porIp = limitador(20, 15 * 60 * 1000);
  const porCorreo = limitador(8, 15 * 60 * 1000);

  r.post('/entrar', async (req, res) => {
    const correo = normalizarCorreo(req.body?.correo);
    const contrasena = String(req.body?.contrasena ?? '');
    if (!correo || !contrasena) return res.status(400).json({ error: 'Escribe tu correo y tu contraseña' });
    if (!porIp(req.ip) || !porCorreo(correo)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });

    const { rows: [u] } = await db.query(
      `SELECT u.id, u.nombre, u.correo, u.rol, u.activo, u.debe_cambiar, u.contrasena_hash, u.empresa_id,
              e.nombre AS empresa
         FROM usuarios u LEFT JOIN empresas e ON e.id = u.empresa_id
        WHERE u.correo = $1`,
      [correo],
    );
    const ok = u ? await verificarContrasena(contrasena, u.contrasena_hash) : await compararFantasma(contrasena);
    if (!ok || !u.activo) return res.status(401).json({ error: ERROR_ACCESO });
    const { rows: [empresa] } = u.empresa_id ? await db.query(`SELECT * FROM empresas WHERE id = $1`, [u.empresa_id]) : { rows: [] };
    if (u.empresa_id && estadoCuenta(empresa).panel === 'no') return res.status(403).json({ error: 'La cuenta de tu empresa está suspendida. Escríbenos para reactivarla.' });

    const token = await abrirSesion(db, u.id, req.ip);
    res.json({ token, usuario: publico(u), cuenta: empresa ? estadoCuenta(empresa) : null });
  });

  // ---------- Alta inicial de la plataforma (una sola vez, con el código del registro del servidor) ----------
  r.get('/estado', async (_req, res) => res.json({ plataforma_lista: await hayUsuarioPlataforma(db) }));

  r.post('/plataforma-inicial', async (req, res) => {
    if (!porIp(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    if (await hayUsuarioPlataforma(db)) return res.status(409).json({ error: 'La plataforma ya tiene usuario. Entra con tu correo.' });
    const nombre = typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '';
    const correo = normalizarCorreo(req.body?.correo);
    const contrasena = String(req.body?.contrasena ?? '');
    if (!igualSeguro(String(req.body?.codigo ?? '').trim().toLowerCase(), codigoAltaPlataforma())) {
      return res.status(403).json({ error: 'Código de alta incorrecto' });
    }
    if (!nombre) return res.status(400).json({ error: 'Escribe tu nombre' });
    if (!correoValido(correo)) return res.status(400).json({ error: 'Correo inválido' });
    if (contrasena.length < CONTRASENA_MIN) return res.status(400).json({ error: `La contraseña debe tener al menos ${CONTRASENA_MIN} caracteres` });
    let u;
    try {
      u = await crearUsuario(db, { nombre, correo, contrasena, rol: 'plataforma', debeCambiar: false });
    } catch (e) {
      if (e.code === '23505' || /unique|duplicate/i.test(String(e.message))) return res.status(409).json({ error: 'Ese correo ya tiene un usuario' });
      throw e;
    }
    const token = await abrirSesion(db, u.id, req.ip);
    res.status(201).json({ token, usuario: publico(u) });
  });

  r.use(requiereSesion(db, ['plataforma', 'admin', 'rh']));

  r.get('/yo', (req, res) => res.json({ usuario: publico({ ...req.usuario, empresa: req.empresa?.nombre }), cuenta: req.cuenta ?? null }));

  r.post('/salir', async (req, res) => {
    await cerrarSesion(db, tokenDe(req));
    res.json({ ok: true });
  });

  r.post('/contrasena', async (req, res) => {
    const actual = String(req.body?.actual ?? '');
    const nueva = String(req.body?.nueva ?? '');
    if (nueva.length < CONTRASENA_MIN) return res.status(400).json({ error: `La nueva contraseña debe tener al menos ${CONTRASENA_MIN} caracteres` });
    if (nueva === actual) return res.status(400).json({ error: 'La nueva contraseña debe ser distinta de la actual' });
    if (!porIp(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    const { rows: [u] } = await db.query(`SELECT contrasena_hash FROM usuarios WHERE id = $1`, [req.usuario.id]);
    if (!(await verificarContrasena(actual, u.contrasena_hash))) return res.status(403).json({ error: 'La contraseña actual no es correcta' });
    await db.query(`UPDATE usuarios SET contrasena_hash = $2, debe_cambiar = false WHERE id = $1`, [req.usuario.id, await hashContrasena(nueva)]);
    await cerrarOtrasSesiones(db, req.usuario.id, tokenDe(req));
    res.json({ ok: true });
  });

  return r;
}

const publico = (u) => ({
  id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol, debe_cambiar: u.debe_cambiar, empresa: u.empresa ?? null,
});
