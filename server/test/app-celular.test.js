// Mi checador como app: vincular con QR (un uso, 10 min, un celular activo), RH desvincula, firmar en la app con NIP
// (canal "app") y notificaciones Web Push con llaves VAPID de las variables de entorno.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as webpush from 'web-push';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from '../src/lib/jornada.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { emisor } from '../src/lib/push.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const Z = 'America/Mexico_City';
let db, server, base, raiz, dir, RH, RHB, luis, juan, ana, pasado;
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h ?? J, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: 'clave-larga-1' })).body.token });
const notas = async (id, asunto) => (await db.query(`SELECT datos FROM bitacora WHERE empleado_id = $1 AND datos->>'asunto' = $2 ORDER BY id`, [id, asunto])).rows.map((r) => r.datos);
const qrDe = (url) => url.split('/v/')[1];
const dispositivo = (token) => ({ ...J, 'x-dispositivo-token': token });

async function vincular(rhh, empleadoId) {
  const q = await api('POST', `/rh/empleados/${empleadoId}/vincular`, rhh);
  return (await api('POST', '/yo/vincular', J, { token: qrDe(q.body.url) })).body.token;
}

async function semana(empleadoId, rhh) {
  const a = (hhmm) => new Date(inicioDelDiaLocal(sumarDias(pasado, 1), Z).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000);
  const { rows: [e] } = await db.query(`SELECT empresa_id FROM empleados WHERE id = $1`, [empleadoId]);
  for (const [tipo, h] of [['entrada', '09:00'], ['salida', '17:00']]) {
    await db.transaction((tx) => agregarEvento(tx, { empresa_id: e.empresa_id, empleado_id: empleadoId, clase: 'checada', hora: a(h), datos: { tipo, evidencia: {}, banderas: [] } }));
  }
  return (await api('POST', '/rh/firmas/enviar', rhh, { semana: pasado, empleado_id: empleadoId })).body.enviados[0].resumen_id;
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'ac-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true', APP_URL: 'https://codiwork.test' });
  delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  raiz = `http://127.0.0.1:${server.address().port}`;
  base = `${raiz}/api`;
  pasado = sumarDias(lunesDe(fechaLocal(new Date(), Z)), -7);
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [`Empresa ${n}`]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `RH ${n}`, correo: `${n}@x.mx`, contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  }
  RH = await entrar('A@x.mx');
  RHB = await entrar('B@x.mx');
  luis = (await api('POST', '/rh/empleados', RH, { numero: '1', nombre: 'Luis Gómez', modalidad: 'home_office', pin: '7391', enviar_convenio: false })).body;
  juan = (await api('POST', '/rh/empleados', RH, { numero: '2', nombre: 'Juan', modalidad: 'presencial', pin: '4826', enviar_convenio: false })).body;
  ana = (await api('POST', '/rh/empleados', RHB, { numero: '1', nombre: 'Ana', modalidad: 'home_office', pin: '4826', enviar_convenio: false })).body;
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('QR: un solo uso, 10 minutos, un celular activo, y RH lo desvincula', async () => {
  assert.equal((await api('POST', `/rh/empleados/${luis.id}/vincular`, RHB)).status, 404, 'otra empresa no');
  const q = await api('POST', `/rh/empleados/${luis.id}/vincular`, RH);
  assert.equal(q.status, 201);
  assert.ok(q.body.url.startsWith('https://codiwork.test/v/'));
  assert.ok(q.body.qr.startsWith('<svg'));
  const min = (new Date(q.body.expira) - Date.now()) / 60000;
  assert.ok(min > 9.9 && min <= 10);
  const redir = await fetch(`${raiz}/v/${qrDe(q.body.url)}`, { redirect: 'manual' });
  assert.equal(redir.headers.get('location'), `/#/mi?vincular=${qrDe(q.body.url)}`);

  const v = await api('POST', '/yo/vincular', J, { token: qrDe(q.body.url) });
  assert.equal(v.status, 201);
  assert.equal(v.body.nombre, 'Luis Gómez');
  assert.equal((await api('POST', '/yo/vincular', J, { token: qrDe(q.body.url) })).status, 403, 'un solo uso');
  assert.equal((await api('GET', '/yo', dispositivo(v.body.token))).status, 200);
  assert.equal((await notas(luis.id, 'dispositivo_vinculado'))[0].metodo, 'qr');

  // Vencido.
  const q2 = await api('POST', `/rh/empleados/${luis.id}/vincular`, RH);
  await db.query(`UPDATE vinculaciones_qr SET expira = now() - interval '1 second' WHERE usado_en IS NULL`);
  assert.equal((await api('POST', '/yo/vincular', J, { token: qrDe(q2.body.url) })).status, 403, 'vencido');

  // Un celular activo: el nuevo desvincula al anterior.
  const otro = await vincular(RH, luis.id);
  assert.equal((await api('GET', '/yo', dispositivo(v.body.token))).status, 401, 'el anterior ya no sirve');
  assert.equal((await api('GET', '/yo', dispositivo(otro))).status, 200);
  assert.equal((await notas(luis.id, 'dispositivo_desvinculado')).at(-1).por, 'nuevo_celular');
  const fila = (await api('GET', '/rh/empleados', RH)).body.find((e) => e.id === luis.id);
  assert.ok(fila.celular?.descripcion);

  assert.equal((await api('POST', `/rh/empleados/${luis.id}/desvincular`, RHB)).status, 404, 'otra empresa no');
  assert.equal((await api('POST', `/rh/empleados/${luis.id}/desvincular`, RH)).body.desvinculados, 1);
  assert.equal((await api('GET', '/yo', dispositivo(otro))).status, 401);
  assert.equal((await notas(luis.id, 'dispositivo_desvinculado')).at(-1).registrado_por, 'RH A');
  assert.equal((await api('GET', '/rh/empleados', RH)).body.find((e) => e.id === luis.id).celular, null);
});

test('firmar en la app: ver con el celular, firmar con el NIP (canal app), bloqueo por NIP y solo lo propio', async () => {
  const tok = await vincular(RH, luis.id);
  const D = dispositivo(tok);
  const resumenId = await semana(luis.id, RH);
  const f = await api('GET', '/yo/firmas', D);
  assert.deepEqual(f.body.pendientes.map((p) => p.tipo), ['semana']);
  assert.equal(f.body.tiene_nip, false);
  const v = await api('POST', '/yo/firmas/semana', D, { resumen_id: resumenId });
  assert.equal(v.body.vigente, true);
  const sinNip = await api('POST', '/yo/firmas/semana/confirmar', D, { resumen_id: resumenId, acepto: true, nip: '583920' });
  assert.equal(sinNip.status, 409);
  assert.equal(sinNip.body.sin_nip, true);

  assert.equal((await api('POST', '/yo/nip', D, { nip: '222222' })).status, 400, 'obvio');
  assert.equal((await api('POST', '/yo/nip', D, { nip: '583920' })).status, 201);
  assert.equal((await api('POST', '/yo/nip', D, { actual: '000000', nip: '640271' })).status, 403, 'cambiarlo pide el actual');
  assert.equal((await notas(luis.id, 'nip_creado'))[0].canal, 'app');

  for (let i = 0; i < 3; i++) assert.equal((await api('POST', '/yo/firmas/semana/confirmar', D, { resumen_id: resumenId, acepto: true, nip: '000001' })).status, 403);
  assert.equal((await api('POST', '/yo/firmas/semana/confirmar', D, { resumen_id: resumenId, acepto: true, nip: '000001' })).status, 429, 'quinto fallo seguido (con el del cambio): bloqueo');
  assert.equal((await notas(luis.id, 'nip_bloqueado')).length, 1);
  assert.equal((await api('GET', `/rh/resumen?semana=${pasado}`, RH)).body.alertas.filter((a) => a.codigo === 'enlace_nip').length, 1);
  await db.query(`UPDATE dispositivos SET nip_bloqueado_hasta = now() - interval '1 minute'`);

  // Ana (otra empresa) no ve ni firma lo de Luis.
  const A = dispositivo(await vincular(RHB, ana.id));
  assert.equal((await api('POST', '/yo/firmas/semana', A, { resumen_id: resumenId })).status, 404);

  const ok = await api('POST', '/yo/firmas/semana/confirmar', D, { resumen_id: resumenId, acepto: true, nip: '583920' });
  assert.equal(ok.status, 201);
  const { rows: [ev] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [ok.body.evento]);
  assert.deepEqual([ev.datos.canal, ev.datos.metodo, ev.datos.version_resumen], ['app', 'nip', 2]);
  assert.ok(ev.datos.dispositivo_id && ev.datos.hash_resumen);
  assert.deepEqual((await api('GET', '/yo/firmas', D)).body.pendientes, []);

  // RH ve dónde respondió; la otra empresa no ve a Luis.
  const fa = (await api('GET', `/rh/firmas?semana=${pasado}`, RH)).body.firmas.find((x) => x.empleado.id === luis.id);
  assert.deepEqual([fa.estado, fa.canal], ['firmada', 'app']);
  assert.ok(!(await api('GET', `/rh/firmas?semana=${pasado}`, RHB)).body.firmas.some((x) => x.empleado.id === luis.id), 'aislamiento');
  // El expediente se genera con la firma en la app, la vinculación y el NIP; otra empresa no lo puede pedir.
  const hoy = fechaLocal(new Date(), Z);
  const pdf = await fetch(`${base}/rh/expediente.pdf?empleado_id=${luis.id}&desde=${pasado}&hasta=${hoy}`, { headers: RH });
  assert.equal(pdf.status, 200);
  if (process.env.GUARDAR_PDF) (await import('node:fs')).writeFileSync(process.env.GUARDAR_PDF, Buffer.from(await pdf.arrayBuffer()));
  assert.equal((await fetch(`${base}/rh/expediente.pdf?empleado_id=${luis.id}&desde=${pasado}&hasta=${hoy}`, { headers: RHB })).status, 404);

  // Convenio en la app.
  const c = (await api('POST', `/rh/empleados/${luis.id}/convenio-tablet`, RH)).body.convenio_id;
  const docs = (await api('POST', '/yo/firmas/convenio', D, { convenio_id: c })).body.documentos;
  assert.ok(docs.every((d) => d.version));
  const fc = await api('POST', '/yo/firmas/convenio/firmar', D, { convenio_id: c, nip: '583920', aceptados: docs.map((d) => d.clave) });
  assert.equal(fc.status, 201);

  // Presencial con celular: firma en la app, pero no checa desde ahí.
  const JD = dispositivo(await vincular(RH, juan.id));
  assert.equal((await api('POST', '/yo/checar', JD, { tipo: 'entrada' })).status, 403);
  assert.equal((await api('GET', '/yo/firmas', JD)).status, 200);
});

test('notificaciones: sin llaves VAPID no hay push; con llaves y suscripción, el aviso sale por push y abre la app', async () => {
  const D = dispositivo(await vincular(RH, juan.id));
  assert.equal((await api('GET', '/yo/push', D)).body.disponible, false);
  const sus = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'BPx', auth: 'xyz' } };
  assert.equal((await api('POST', '/yo/push', D, { suscripcion: sus })).status, 503);

  const k = webpush.generateVAPIDKeys();
  Object.assign(process.env, { VAPID_PUBLIC_KEY: k.publicKey, VAPID_PRIVATE_KEY: k.privateKey });
  try {
    const info = (await api('GET', '/yo/push', D)).body;
    assert.deepEqual([info.disponible, info.clave, info.activas], [true, k.publicKey, false]);
    assert.equal((await api('POST', '/yo/push', D, { suscripcion: { endpoint: 'http://inseguro' } })).status, 400);
    assert.equal((await api('POST', '/yo/push', D, { suscripcion: sus })).status, 201);
    assert.equal((await api('GET', '/rh/empleados', RH)).body.find((e) => e.id === juan.id).celular.notificaciones, true);

    const enviados = [];
    const original = emisor.mandar;
    emisor.mandar = async (s, carga) => { enviados.push({ s, carga }); };
    const resumenId = await semana(juan.id, RH);
    assert.equal(enviados.length, 1);
    assert.equal(enviados[0].s.endpoint, sus.endpoint);
    assert.equal(enviados[0].carga.url, 'https://codiwork.test/#/mi');
    const { rows: [m] } = await db.query(`SELECT canal, estado FROM mensajes WHERE referencia = $1 ORDER BY id DESC LIMIT 1`, [resumenId]);
    assert.deepEqual([m.canal, m.estado], ['push', 'aceptado']);

    // El navegador dio de baja la suscripción: se quita y el aviso queda pendiente en la tablet.
    emisor.mandar = async () => { throw Object.assign(new Error('Gone'), { statusCode: 410 }); };
    const r2 = (await api('POST', `/rh/firmas/${resumenId}/recordar`, RH)).body;
    assert.ok(r2.numero);
    const { rows: [m2] } = await db.query(`SELECT canal, estado FROM mensajes WHERE referencia = $1 ORDER BY id DESC LIMIT 1`, [resumenId]);
    assert.deepEqual([m2.canal, m2.estado], ['tablet', 'pendiente']);
    assert.equal((await api('GET', '/yo/push', D)).body.activas, false);
    emisor.mandar = original;
  } finally {
    delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
  }
});
