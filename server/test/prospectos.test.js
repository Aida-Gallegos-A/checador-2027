// Sitio de venta: el formulario público guarda prospectos y solo la plataforma los ve.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { crearUsuario } from '../src/lib/sesiones.js';

let db, server, base, PLAT, RH;
const J = { 'content-type': 'application/json' };
const CLAVE = 'clave-larga-1';
const enviar = async (body, headers = {}) => {
  const r = await fetch(`${base}/publico/prospecto`, { method: 'POST', headers: { ...J, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json(), headers: r.headers };
};
const entrar = async (correo) => {
  const r = await fetch(`${base}/auth/entrar`, { method: 'POST', headers: J, body: JSON.stringify({ correo, contrasena: CLAVE }) });
  return { ...J, authorization: `Bearer ${(await r.json()).token}` };
};
const BUENO = { nombre: 'Laura Ruiz', empresa: 'Ferretería Sol', empleados: 12, telefono: '55 1234 5678', acepta: true, origen: 'checklist' };

before(async () => {
  process.env.APP_SECRET = 'prueba';
  delete process.env.DATABASE_URL;
  delete process.env.SITIO_ORIGENES;
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await crearUsuario(db, { nombre: 'P', correo: 'p@p.mx', contrasena: CLAVE, rol: 'plataforma', debeCambiar: false });
  await db.query(`INSERT INTO empresas (nombre) VALUES ('Alfa')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'RH', correo: 'rh@a.mx', contrasena: CLAVE, rol: 'admin', debeCambiar: false });
  PLAT = await entrar('p@p.mx');
  RH = await entrar('rh@a.mx');
});

after(async () => {
  server?.close();
  await db?.close();
});

test('el sitio puede enviar desde otro dominio (CORS)', async () => {
  const r = await fetch(`${base}/publico/prospecto`, { method: 'OPTIONS', headers: { origin: 'https://codiwork.mx', 'access-control-request-method': 'POST' } });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});

test('valida lo mínimo y pide aceptar el aviso de privacidad', async () => {
  assert.equal((await enviar({ ...BUENO, nombre: '' })).status, 400);
  assert.equal((await enviar({ ...BUENO, telefono: '', correo: '' })).status, 400);
  assert.equal((await enviar({ ...BUENO, telefono: '123' })).status, 400);
  assert.equal((await enviar({ ...BUENO, telefono: '', correo: 'no-es-correo' })).status, 400);
  assert.equal((await enviar({ ...BUENO, acepta: false })).status, 400);
});

test('guarda el prospecto; el campo trampa lo descarta sin avisar', async () => {
  const r = await enviar(BUENO);
  assert.equal(r.status, 201);
  const robot = await enviar({ ...BUENO, empresa: 'Robot SA', sitio_web: 'http://spam' });
  assert.equal(robot.status, 200);
  const { rows } = await db.query('SELECT * FROM prospectos');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].telefono, '5512345678');
  assert.equal(rows[0].empleados, 12);
});

test('solo la plataforma ve, marca y borra prospectos', async () => {
  assert.equal((await fetch(`${base}/plataforma/prospectos`, { headers: RH })).status, 403);
  const lista = await (await fetch(`${base}/plataforma/prospectos`, { headers: PLAT })).json();
  assert.equal(lista.length, 1);
  const id = lista[0].id;
  const marcado = await (await fetch(`${base}/plataforma/prospectos/${id}/atendido`, { method: 'POST', headers: PLAT })).json();
  assert.ok(marcado.atendido_en);
  const desmarcado = await (await fetch(`${base}/plataforma/prospectos/${id}/atendido`, { method: 'POST', headers: PLAT })).json();
  assert.equal(desmarcado.atendido_en, null);
  assert.equal((await fetch(`${base}/plataforma/prospectos/${id}`, { method: 'DELETE', headers: PLAT })).status, 200);
  assert.equal((await (await fetch(`${base}/plataforma/prospectos`, { headers: PLAT })).json()).length, 0);
});

test('limita los envíos por conexión', async () => {
  let ultimo;
  for (let i = 0; i < 6; i++) ultimo = await enviar({ ...BUENO, empresa: `Empresa ${i}` });
  assert.equal(ultimo.status, 429);
});
