// Cambiar mi correo de acceso (plataforma y usuarios de empresa).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { crearUsuario } from '../src/lib/sesiones.js';

const J = { 'content-type': 'application/json' };
let db, server, base;
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h ?? J, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = (correo, contrasena) => api('POST', '/auth/entrar', J, { correo, contrasena });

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

test('cambiar mi correo: pide la contraseña, no repite correos y queda en la bitácora de la empresa', async () => {
  const t = (await entrar('rh@a.mx', 'clave-larga-1')).body.token;
  const H = { ...J, authorization: `Bearer ${t}` };
  assert.equal((await api('POST', '/auth/correo', H, { correo: 'nuevo@a.mx', contrasena: 'mala-clave-1' })).status, 403);
  assert.equal((await api('POST', '/auth/correo', H, { correo: 'yo@codiwork.mx', contrasena: 'clave-larga-1' })).status, 409, 'ya es de otro usuario');
  assert.equal((await api('POST', '/auth/correo', J, { correo: 'nuevo@a.mx', contrasena: 'clave-larga-1' })).status, 401, 'sin sesión no');
  const ok = await api('POST', '/auth/correo', H, { correo: ' Nuevo@A.mx ', contrasena: 'clave-larga-1' });
  assert.deepEqual(ok.body, { ok: true, correo: 'nuevo@a.mx' });
  const { rows: [n] } = await db.query(`SELECT empresa_id, datos FROM bitacora WHERE datos->>'asunto' = 'usuario_correo_cambiado'`);
  assert.deepEqual([n.empresa_id, n.datos.antes, n.datos.despues], [1, 'rh@a.mx', 'nuevo@a.mx']);
  assert.equal((await entrar('nuevo@a.mx', 'clave-larga-1')).status, 200);
});

