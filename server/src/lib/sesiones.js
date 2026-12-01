// Usuarios con correo y contraseña, y sesiones con token (solo se guarda su hash).
import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { sha256 } from './cadena.js';
import { estadoCuenta } from './cuenta.js';

const scryptAsync = promisify(scrypt);
const N = 16384;
const LARGO = 64;
export const VIDA_SESION_MS = 14 * 24 * 3600 * 1000;
export const CONTRASENA_MIN = 8;

/** Formato: scrypt$N$sal$hash (todo en hex salvo N). */
export async function hashContrasena(contrasena) {
  const sal = randomBytes(16).toString('hex');
  const h = await scryptAsync(String(contrasena), sal, LARGO, { N });
  return `scrypt$${N}$${sal}$${h.toString('hex')}`;
}

export async function verificarContrasena(contrasena, guardado) {
  const [alg, n, sal, hash] = String(guardado ?? '').split('$');
  if (alg !== 'scrypt' || !sal || !hash) return false;
  const h = await scryptAsync(String(contrasena), sal, LARGO, { N: Number(n) });
  const esperado = Buffer.from(hash, 'hex');
  return esperado.length === h.length && timingSafeEqual(esperado, h);
}

// Hash de una contraseña que nadie tiene: se compara contra él cuando el correo no existe,
// para que la respuesta tarde lo mismo y no revele qué correos están registrados.
let hashFantasma;
export async function compararFantasma(contrasena) {
  hashFantasma ??= await hashContrasena(randomBytes(16).toString('hex'));
  await verificarContrasena(contrasena, hashFantasma);
  return false;
}

/** Contraseña temporal legible (sin 0/O ni 1/l): se muestra una sola vez y se cambia al entrar. */
export function contrasenaTemporal() {
  const letras = 'abcdefghjkmnpqrstuvwxyz';
  const digitos = '23456789';
  const bloque = () => Array.from({ length: 4 }, () => letras[randomInt(letras.length)]).join('');
  return `${bloque()}-${bloque()}-${Array.from({ length: 2 }, () => digitos[randomInt(digitos.length)]).join('')}`;
}

export const normalizarCorreo = (c) => (typeof c === 'string' ? c.trim().toLowerCase() : '');
export const correoValido = (c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c) && c.length <= 200;

const hashSesion = (t) => sha256(`sesion:${t}`);

export async function abrirSesion(db, usuarioId, ip) {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO sesiones (usuario_id, token_hash, ip, expira) VALUES ($1, $2, $3, $4)`,
    [usuarioId, hashSesion(token), ip ?? null, new Date(Date.now() + VIDA_SESION_MS)],
  );
  await db.query(`UPDATE usuarios SET ultimo_acceso = now() WHERE id = $1`, [usuarioId]);
  return token;
}

export const tokenDe = (req) => (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();

export async function cerrarSesion(db, token) {
  if (!token) return;
  await db.query(`UPDATE sesiones SET revocada_en = now() WHERE token_hash = $1 AND revocada_en IS NULL`, [hashSesion(token)]);
}

/** Cierra todas las sesiones de un usuario, salvo (opcionalmente) la actual. */
export async function cerrarOtrasSesiones(db, usuarioId, tokenActual) {
  await db.query(
    `UPDATE sesiones SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL AND token_hash <> $2`,
    [usuarioId, tokenActual ? hashSesion(tokenActual) : ''],
  );
}

/**
 * Middleware: exige una sesión válida de alguno de los roles dados.
 * Deja en req.usuario el usuario y, si pertenece a una empresa, en req.empresa la empresa completa.
 */
export function requiereSesion(db, roles) {
  return async (req, res, next) => {
    const token = tokenDe(req);
    if (!token) return res.status(401).json({ error: 'Inicia sesión' });
    const { rows: [u] } = await db.query(
      `SELECT u.id, u.empresa_id, u.nombre, u.correo, u.rol, u.debe_cambiar
         FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
        WHERE s.token_hash = $1 AND s.revocada_en IS NULL AND s.expira > now() AND u.activo`,
      [hashSesion(token)],
    );
    if (!u) return res.status(401).json({ error: 'Tu sesión terminó. Vuelve a entrar.' });
    if (!roles.includes(u.rol)) return res.status(403).json({ error: 'Tu usuario no tiene acceso a esta sección' });
    if (u.empresa_id) {
      const { rows: [empresa] } = await db.query(`SELECT * FROM empresas WHERE id = $1`, [u.empresa_id]);
      const cuenta = empresa && estadoCuenta(empresa);
      if (!cuenta || cuenta.panel === 'no') return res.status(403).json({ error: 'La cuenta de tu empresa está suspendida. Escríbenos para reactivarla.' });
      req.empresa = empresa;
      req.cuenta = cuenta;
    }
    req.usuario = u;
    next();
  };
}

/** Crea un usuario. Devuelve la fila (sin el hash). Lanza error 23505 si el correo ya existe. */
export async function crearUsuario(db, { empresaId = null, nombre, correo, contrasena, rol, debeCambiar = true }) {
  const { rows: [u] } = await db.query(
    `INSERT INTO usuarios (empresa_id, nombre, correo, contrasena_hash, rol, debe_cambiar)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, empresa_id, nombre, correo, rol, activo, debe_cambiar, creado_en`,
    [empresaId, nombre, normalizarCorreo(correo), await hashContrasena(contrasena), rol, debeCambiar],
  );
  return u;
}
