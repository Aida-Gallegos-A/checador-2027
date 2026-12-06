// Inicio de sesión con correo y contraseña (RH, administradores de cada empresa y la plataforma).
import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import { estadoCuenta } from '../lib/cuenta.js';
import { limitador } from '../lib/limitador.js';
import { igualSeguro } from '../lib/seguridad.js';
import { agregarEvento } from '../lib/cadena.js';
import {
  abrirSesion, cerrarOtrasSesiones, cerrarSesion, compararFantasma, CONTRASENA_MIN, correoValido, crearUsuario,
  hashContrasena, normalizarCorreo, requiereSesion, tokenDe, verificarContrasena,
} from '../lib/sesiones.js';
import { codigoAltaPlataforma, hayUsuarioPlataforma } from './plataforma.js';

const ERROR_ACCESO = 'Correo o contraseña incorrectos';
const RECUPERAR_MS = 15 * 60 * 1000;
const recuperaciones = new Map(); // correo → { usuarioId, hash, expira, intentos }
const sha256 = (t) => createHash('sha256').update(t).digest('hex');
/** 12 letras y números fáciles de copiar (sin 0/o, 1/l/i), en grupos de 4. */
function codigoRecuperacion() {
  const letras = 'abcdefghjkmnpqrstuvwxyz23456789';
  const t = Array.from(randomBytes(12), (b) => letras[b % letras.length]).join('');
  return `${t.slice(0, 4)}-${t.slice(4, 8)}-${t.slice(8, 12)}`;
}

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

  // ---------- Olvidé mi contraseña (solo el usuario de la plataforma) ----------
  // Sin correo: el código se escribe en el registro del servidor, que solo ve quien administra el hosting.
  // Un solo uso, 15 minutos, 5 intentos; vive en memoria (si el servidor se reinicia, se pide otro).
  r.post('/recuperar/solicitar', async (req, res) => {
    const correo = normalizarCorreo(req.body?.correo);
    if (!correoValido(correo)) return res.status(400).json({ error: 'Escribe tu correo' });
    if (!porIp(req.ip) || !porCorreo(correo)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    const { rows: [u] } = await db.query(`SELECT id FROM usuarios WHERE correo = $1 AND rol = 'plataforma' AND activo`, [correo]);
    if (u) {
      const codigo = codigoRecuperacion();
      recuperaciones.set(correo, { usuarioId: u.id, hash: sha256(`recuperar:${codigo.replace(/-/g, '')}`), expira: Date.now() + RECUPERAR_MS, intentos: 0 });
      console.log(`[Recuperación de contraseña] Plataforma, ${correo}: código ${codigo} (vence en 15 minutos, un solo uso)`);
    } else {
      // Pista solo en el registro del servidor (lo ve quien administra el hosting, nunca quien hace la solicitud).
      const { rows } = await db.query(`SELECT correo FROM usuarios WHERE rol = 'plataforma' AND activo ORDER BY id`);
      const pista = rows.map((x) => x.correo.replace(/^(.)[^@]*(@.*)$/, '$1•••$2')).join(', ') || 'ninguno';
      console.log(`[Recuperación de contraseña] Se pidió un código para ${correo}, pero no es el usuario de la plataforma. Usuario de la plataforma: ${pista}`);
    }
    // Misma respuesta exista o no, para no revelar qué correos tienen usuario.
    res.json({ ok: true });
  });

  r.post('/recuperar/confirmar', async (req, res) => {
    const correo = normalizarCorreo(req.body?.correo);
    const codigo = String(req.body?.codigo ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''); // con o sin guiones
    const contrasena = String(req.body?.contrasena ?? '');
    if (!porIp(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    const p = recuperaciones.get(correo);
    if (!p || p.expira < Date.now()) { recuperaciones.delete(correo); return res.status(400).json({ error: 'El código venció o no existe. Pide otro.' }); }
    if (!igualSeguro(sha256(`recuperar:${codigo}`), p.hash)) {
      p.intentos += 1;
      if (p.intentos >= 5) { recuperaciones.delete(correo); return res.status(400).json({ error: 'Demasiados intentos con ese código. Pide otro.' }); }
      return res.status(403).json({ error: 'Código incorrecto' });
    }
    if (contrasena.length < CONTRASENA_MIN) return res.status(400).json({ error: `La contraseña debe tener al menos ${CONTRASENA_MIN} caracteres` });
    recuperaciones.delete(correo);
    await db.query(`UPDATE usuarios SET contrasena_hash = $1, debe_cambiar = false WHERE id = $2`, [await hashContrasena(contrasena), p.usuarioId]);
    await db.query(`UPDATE sesiones SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL`, [p.usuarioId]);
    console.log(`[Recuperación de contraseña] Plataforma, ${correo}: contraseña cambiada; se cerraron sus sesiones abiertas.`);
    res.json({ ok: true });
  });

  r.use(requiereSesion(db, ['plataforma', 'admin', 'rh']));

  r.get('/yo', (req, res) => res.json({ usuario: publico({ ...req.usuario, empresa: req.empresa?.nombre }), cuenta: req.cuenta ?? null }));

  r.post('/salir', async (req, res) => {
    await cerrarSesion(db, tokenDe(req));
    res.json({ ok: true });
  });

  // Cambiar mi correo (con la contraseña actual). En usuarios de una empresa queda en su bitácora.
  r.post('/correo', async (req, res) => {
    const correo = normalizarCorreo(req.body?.correo);
    const contrasena = String(req.body?.contrasena ?? '');
    if (!correoValido(correo)) return res.status(400).json({ error: 'Correo inválido' });
    if (!porIp(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    const { rows: [u] } = await db.query(`SELECT correo, contrasena_hash, empresa_id FROM usuarios WHERE id = $1`, [req.usuario.id]);
    if (!(await verificarContrasena(contrasena, u.contrasena_hash))) return res.status(403).json({ error: 'La contraseña no es correcta' });
    if (correo === u.correo) return res.status(400).json({ error: 'Ese ya es tu correo' });
    try {
      await db.transaction(async (tx) => {
        await tx.query(`UPDATE usuarios SET correo = $1 WHERE id = $2`, [correo, req.usuario.id]);
        if (u.empresa_id) {
          await agregarEvento(tx, { empresa_id: u.empresa_id, clase: 'nota', datos: { asunto: 'usuario_correo_cambiado', usuario_id: req.usuario.id, antes: u.correo, despues: correo } });
        }
      });
    } catch (e) {
      if (e.code === '23505' || /unique|duplicate/i.test(String(e.message))) return res.status(409).json({ error: 'Ese correo ya tiene un usuario' });
      throw e;
    }
    if (!u.empresa_id) console.log(`[Cuenta] Usuario de la plataforma cambió su correo de ${u.correo} a ${correo}`);
    res.json({ ok: true, correo });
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
