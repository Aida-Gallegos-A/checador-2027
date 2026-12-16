// WhatsApp: configuración cifrada, envío por plantilla a un Meta simulado y confirmaciones de entrega firmadas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const CLAVE = 'clave-larga-1';
const TOKEN = 'EAAG' + 'x'.repeat(60);
const SECRETO = 'a'.repeat(32);
let db, server, meta, base, dir, PLAT, RH, recibidos = [], respuesta = { status: 200, body: { messages: [{ id: 'wamid.1' }] } };
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: CLAVE })).body.token });

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'wa-'));
  meta = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => { recibidos.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b) }); res.writeHead(respuesta.status, J); res.end(JSON.stringify(respuesta.body)); });
  }).listen(0);
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true', WHATSAPP_API_URL: `http://127.0.0.1:${meta.address().port}`, APP_URL: 'https://codiwork.mx' });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await crearUsuario(db, { nombre: 'P', correo: 'p@p.mx', contrasena: CLAVE, rol: 'plataforma', debeCambiar: false });
  await db.query(`INSERT INTO empresas (nombre) VALUES ('Taller Ruiz')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'A', correo: 'a@a.mx', contrasena: CLAVE, rol: 'admin', debeCambiar: false });
  PLAT = await entrar('p@p.mx');
  RH = await entrar('a@a.mx');
});
after(async () => { server?.close(); meta?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); delete process.env.WHATSAPP_API_URL; });

test('configuración: solo la plataforma, con contraseña; el token se guarda cifrado y no se devuelve', async () => {
  const datos = { phone_number_id: '1234567890', waba_id: '99887766', version_api: 'v23.0', token: TOKEN, secreto_app: SECRETO, activo: true };
  assert.equal((await api('PUT', '/plataforma/whatsapp', RH, { ...datos, contrasena: CLAVE })).status, 403);
  assert.equal((await api('PUT', '/plataforma/whatsapp', PLAT, { ...datos, contrasena: 'mala' })).status, 403);
  assert.equal((await api('PUT', '/plataforma/whatsapp', PLAT, { ...datos, token: 'x y', contrasena: CLAVE })).status, 400);
  const r = await api('PUT', '/plataforma/whatsapp', PLAT, { ...datos, contrasena: CLAVE });
  assert.equal(r.status, 200);
  const todo = JSON.stringify((await api('GET', '/plataforma/whatsapp', PLAT)).body) + JSON.stringify((await db.query('SELECT * FROM config_whatsapp')).rows);
  assert.ok(!todo.includes(TOKEN) && !todo.includes(SECRETO), 'nunca en claro');
  const g = (await api('GET', '/plataforma/whatsapp', PLAT)).body;
  assert.equal(g.webhook_url, 'https://codiwork.mx/api/whatsapp/webhook');
  assert.equal(g.config.con_secreto, true);
  assert.ok(g.plantillas.codiwork_resumen);
  // Cambiar sin repetir el token lo conserva.
  assert.equal((await api('PUT', '/plataforma/whatsapp', PLAT, { ...datos, token: '', secreto_app: '', contrasena: CLAVE })).status, 200);
  assert.equal((await api('GET', '/plataforma/whatsapp', PLAT)).body.config.con_secreto, true);
});

test('envío: plantilla con variables y botón; el fallo de Meta no rompe el alta', async () => {
  recibidos = [];
  const e = await api('POST', '/rh/empleados', RH, { numero: '1', nombre: 'Juan Pérez', modalidad: 'presencial', telefono: '5512345678' });
  assert.equal(e.status, 201);
  const [m] = recibidos;
  assert.equal(m.url, '/v23.0/1234567890/messages');
  assert.equal(m.auth, `Bearer ${TOKEN}`);
  assert.equal(m.body.to, '525512345678');
  assert.equal(m.body.template.name, 'codiwork_convenio');
  assert.equal(m.body.template.language.code, 'es_MX');
  assert.deepEqual(m.body.template.components[0].parameters.map((p) => p.text), ['Juan', 'Taller Ruiz']);
  assert.match(m.body.template.components[1].parameters[0].text, /^c\d+-\d{6}$/);
  const { rows: [r] } = await db.query(`SELECT estado, wamid, telefono FROM mensajes WHERE canal = 'whatsapp_oficial' ORDER BY id DESC LIMIT 1`);
  assert.deepEqual([r.estado, r.wamid, r.telefono], ['aceptado', 'wamid.1', '…5678']);

  respuesta = { status: 400, body: { error: { code: 132001, message: 'Template name does not exist' } } };
  const e2 = await api('POST', '/rh/empleados', RH, { numero: '2', nombre: 'Ana', modalidad: 'presencial', telefono: '5587654321' });
  assert.equal(e2.status, 201, 'el alta no depende de WhatsApp');
  const { rows: [f] } = await db.query(`SELECT estado, error FROM mensajes WHERE canal = 'whatsapp_oficial' ORDER BY id DESC LIMIT 1`);
  assert.equal(f.estado, 'fallido');
  assert.match(f.error, /132001/);
  respuesta = { status: 200, body: { messages: [{ id: 'wamid.2' }] } };

  const p = await api('POST', '/plataforma/whatsapp/prueba', PLAT, { telefono: '5512345678' });
  assert.equal(p.body.enviado, true);
  assert.equal(recibidos.at(-1).body.template.name, 'hello_world');
  assert.equal(recibidos.at(-1).body.template.language.code, 'en_US');
});

test('webhook: verificación de Meta y estados solo con firma válida, sin retroceder', async () => {
  const { verificacion } = (await api('GET', '/plataforma/whatsapp', PLAT)).body.config;
  const v = await fetch(`${base}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${verificacion}&hub.challenge=abc123`);
  assert.equal(await v.text(), 'abc123');
  assert.equal((await fetch(`${base}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=x`)).status, 403);
  const enviar = (estado, firma) => {
    const cuerpo = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: estado }] } }] }] });
    return fetch(`${base}/whatsapp/webhook`, { method: 'POST', headers: { ...J, 'x-hub-signature-256': firma ?? `sha256=${createHmac('sha256', SECRETO).update(cuerpo).digest('hex')}` }, body: cuerpo });
  };
  assert.equal((await enviar('read', 'sha256=' + '0'.repeat(64))).status, 401);
  const estado = async () => (await db.query(`SELECT estado FROM mensajes WHERE wamid = 'wamid.1'`)).rows[0].estado;
  assert.equal(await estado(), 'aceptado', 'una firma falsa no cambia nada');
  assert.equal((await enviar('read')).status, 200);
  await enviar('delivered');
  assert.equal(await estado(), 'leido', 'no retrocede');
  await enviar('failed');
  assert.equal(await estado(), 'fallido');
});
