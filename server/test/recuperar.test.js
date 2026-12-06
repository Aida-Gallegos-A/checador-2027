// Olvidé mi contraseña: solo para el usuario de la plataforma, con un código que aparece en el registro del servidor.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { crearUsuario } from '../src/lib/sesiones.js';

const J = { 'content-type': 'application/json' };
let db, server, base;
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h ?? J, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = (correo, contrasena) => api('POST', '/auth/entrar', J, { correo, contrasena });

/** Pide el código y lo toma del registro del servidor (console.log), como lo haría quien administra el hosting. */
async function pedirCodigo(correo) {
  const lineas = [];
  const original = console.log;
  console.log = (...a) => { lineas.push(a.join(' ')); };
  try { assert.equal((await api('POST', '/auth/recuperar/solicitar', J, { correo })).status, 200); } finally { console.log = original; }
  return lineas.join('\n').match(/código ([a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})/)?.[1] ?? null;
}

before(async () => {
  process.env.APP_SECRET = 'prueba';
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await crearUsuario(db, { nombre: 'Yo', correo: 'yo@codiwork.mx', contrasena: 'olvidada-123', rol: 'plataforma', debeCambiar: false });
  await db.query(`INSERT INTO empresas (nombre) VALUES ('Empresa A')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'RH', correo: 'rh@a.mx', contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
});
after(async () => { server?.close(); await db?.close(); });

test('plataforma: código en el registro, un solo uso, cambia la contraseña y cierra las sesiones', async () => {
  const sesion = (await entrar('yo@codiwork.mx', 'olvidada-123')).body.token;
  const codigo = await pedirCodigo('Yo@Codiwork.mx');
  assert.ok(codigo, 'el código aparece en el registro del servidor');

  assert.equal((await api('POST', '/auth/recuperar/confirmar', J, { correo: 'yo@codiwork.mx', codigo: 'aaaa-bbbb-cccc', contrasena: 'nueva-clave-9' })).status, 403);
  assert.equal((await api('POST', '/auth/recuperar/confirmar', J, { correo: 'yo@codiwork.mx', codigo, contrasena: 'corta' })).status, 400);
  // Sin guiones y en mayúsculas también sirve.
  const ok = await api('POST', '/auth/recuperar/confirmar', J, { correo: 'yo@codiwork.mx', codigo: codigo.replace(/-/g, '').toUpperCase(), contrasena: 'nueva-clave-9' });
  assert.equal(ok.status, 200);

  assert.equal((await entrar('yo@codiwork.mx', 'olvidada-123')).status, 401, 'la anterior ya no sirve');
  assert.equal((await entrar('yo@codiwork.mx', 'nueva-clave-9')).status, 200);
  assert.equal((await api('GET', '/auth/yo', { ...J, authorization: `Bearer ${sesion}` })).status, 401, 'la sesión vieja se cerró');
  assert.equal((await api('POST', '/auth/recuperar/confirmar', J, { correo: 'yo@codiwork.mx', codigo, contrasena: 'otra-clave-99' })).status, 400, 'un solo uso');
});

test('5 códigos incorrectos invalidan el código; uno vencido no sirve', async () => {
  const codigo = await pedirCodigo('yo@codiwork.mx');
  for (let i = 0; i < 4; i++) assert.equal((await api('POST', '/auth/recuperar/confirmar', J, { correo: 'yo@codiwork.mx', codigo: 'zzzz-zzzz-zzzz', contrasena: 'otra-clave-99' })).status, 403);
  assert.equal((await api('POST', '/auth/recuperar/confirmar', J, { correo: 'yo@codiwork.mx', codigo: 'zzzz-zzzz-zzzz', contrasena: 'otra-clave-99' })).status, 400);
  assert.equal((await api('POST', '/auth/recuperar/confirmar', J, { correo: 'yo@codiwork.mx', codigo, contrasena: 'otra-clave-99' })).status, 400, 'ya no sirve ni el correcto');
  assert.equal((await entrar('yo@codiwork.mx', 'nueva-clave-9')).status, 200);
});

test('usuarios de empresa y correos que no existen: misma respuesta y ningún código', async () => {
  assert.equal(await pedirCodigo('rh@a.mx'), null, 'RH de una empresa no se recupera así (lo hace su administrador)');
  const lineas = []; const original = console.log; console.log = (...a) => lineas.push(a.join(' '));
  let r;
  try { r = await api('POST', '/auth/recuperar/solicitar', J, { correo: 'nadie@x.mx' }); } finally { console.log = original; }
  assert.deepEqual(r.body, { ok: true }, 'la respuesta no dice nada');
  assert.doesNotMatch(lineas.join(' '), /código [a-z0-9]{4}-/);
  assert.match(lineas.join(' '), /no es el usuario de la plataforma\. Usuario de la plataforma: y•••@codiwork\.mx/, 'pista solo en el registro');
  assert.equal((await api('POST', '/auth/recuperar/confirmar', J, { correo: 'rh@a.mx', codigo: 'aaaa-bbbb-cccc', contrasena: 'nueva-clave-9' })).status, 400);
  assert.equal((await entrar('rh@a.mx', 'clave-larga-1')).status, 200, 'su contraseña no cambió');
});
