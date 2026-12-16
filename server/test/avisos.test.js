// Servicio de avisos: canal elegido, respaldo cuando uno falla, WhatsApp apagado, constancia y aislamiento.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento } from '../src/lib/cadena.js';
import { avisar, canales } from '../src/lib/avisos.js';
import { inicioDelDiaLocal, fechaLocal } from '../src/lib/jornada.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { cifrar } from '../src/lib/whatsapp.js';
import { avisosProgramados } from '../src/programados.js';
import { completarAlta } from './ayuda-identidad.js';

let db, server, base, dir, A, B, juan, ana;
const J = { 'content-type': 'application/json' };
const original = { ...canales };
const llamadas = [];
const falso = (nombre, { disponible = true, ok = true, lanza = false } = {}) => ({
  disponible: async () => disponible,
  enviar: async (_db, ctx) => { llamadas.push([nombre, ctx.evento, ctx.empleado.id]); if (lanza) throw new Error('se cayó'); return ok ? { ok: true, id: `${nombre}-1` } : { ok: false, error: `${nombre} falló` }; },
});
const texto = { titulo: 'Empresa', cuerpo: 'Hola', url: 'https://x/a/f1-123456' };
const mensajes = async (empleado) => (await db.query(`SELECT canal, evento, estado, error, empresa_id FROM mensajes WHERE empleado_id = $1 ORDER BY id`, [empleado])).rows;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'av-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'false' });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const n of ['A', 'B']) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [n]);
  }
  await crearUsuario(db, { empresaId: 1, nombre: 'RH A', correo: 'a@a.mx', contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  await crearUsuario(db, { empresaId: 2, nombre: 'RH B', correo: 'b@b.mx', contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  const entrar = async (c) => ({ ...J, authorization: `Bearer ${(await (await fetch(`${base}/auth/entrar`, { method: 'POST', headers: J, body: JSON.stringify({ correo: c, contrasena: 'clave-larga-1' }) })).json()).token}` });
  A = await entrar('a@a.mx');
  B = await entrar('b@b.mx');
  const alta = async (H, numero, nombre) => (await (await fetch(`${base}/rh/empleados`, { method: 'POST', headers: H, body: JSON.stringify(completarAlta('POST', '/rh/empleados', { numero, nombre, modalidad: 'presencial', telefono: '5511112222', enviar_convenio: false })) })).json());
  juan = await alta(A, '1', 'Juan');
  ana = await alta(B, '1', 'Ana');
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });
beforeEach(() => { Object.assign(canales, original); llamadas.length = 0; });

test('sin canales disponibles: queda pendiente en la tablet y en la bitácora', async () => {
  const r = await avisar(db, { empresaId: 1, empleado: juan, evento: 'semana_por_firmar', referencia: 77, texto });
  assert.deepEqual(r, { canal: 'tablet', enviado: false });
  assert.deepEqual((await mensajes(juan.id)).at(-1), { canal: 'tablet', evento: 'semana_por_firmar', estado: 'pendiente', error: null, empresa_id: 1 });
  const { rows: [n] } = await db.query(`SELECT datos FROM bitacora WHERE empleado_id = $1 AND datos->>'asunto' = 'aviso_enviado' ORDER BY id DESC LIMIT 1`, [juan.id]);
  assert.deepEqual([n.datos.evento, n.datos.canal, n.datos.resultado, n.datos.referencia], ['semana_por_firmar', 'tablet', 'pendiente', 77]);
});

test('orden y respaldo: push primero; si falla o se cae, el siguiente', async () => {
  canales.push = falso('push');
  canales.correo = falso('correo');
  assert.equal((await avisar(db, { empresaId: 1, empleado: juan, evento: 'convenio_por_firmar', texto })).canal, 'push');
  assert.deepEqual(llamadas.map((l) => l[0]), ['push'], 'no sigue si el primero entregó');

  llamadas.length = 0;
  canales.push = falso('push', { ok: false });
  canales.correo = falso('correo', { lanza: true });
  canales.whatsapp_oficial = falso('whatsapp_oficial');
  assert.equal((await avisar(db, { empresaId: 1, empleado: juan, evento: 'convenio_por_firmar', texto })).canal, 'whatsapp_oficial');
  assert.deepEqual(llamadas.map((l) => l[0]), ['push', 'correo', 'whatsapp_oficial']);
  assert.deepEqual((await mensajes(juan.id)).slice(-3).map((m) => [m.canal, m.estado]), [['push', 'fallido'], ['correo', 'fallido'], ['whatsapp_oficial', 'aceptado']]);
  assert.equal((await mensajes(juan.id)).at(-2).error, 'se cayó');

  canales.push = falso('push', { disponible: false });
  canales.correo = falso('correo', { disponible: false });
  canales.whatsapp_oficial = falso('whatsapp_oficial', { disponible: false });
  llamadas.length = 0;
  assert.equal((await avisar(db, { empresaId: 1, empleado: juan, evento: 'jornada_abierta', texto })).canal, null, 'avisos de jornada no van a la tablet');
  assert.equal(llamadas.length, 0, 'un canal no disponible ni se intenta');
  assert.equal((await mensajes(juan.id)).at(-1).estado, 'sin_canal');
  await assert.rejects(avisar(db, { empresaId: 1, empleado: juan, evento: 'inventado', texto }), /desconocido/);
});

test('WhatsApp oficial apagado: nunca se intenta, aunque haya plantilla y configuración', async () => {
  let intentos = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, ...r) => { if (String(url).includes('graph.facebook.com')) intentos += 1; return real(url, ...r); };
  try {
    await db.query(`INSERT INTO config_whatsapp (id, phone_number_id, version_api, token_cifrado, verificacion, activo, actualizado_por)
                    VALUES (1, '123', 'v23.0', $1::jsonb, 'v', false, 'x') ON CONFLICT (id) DO UPDATE SET activo = false`, [JSON.stringify(cifrar('t'.repeat(30)))]);
    const r = await avisar(db, { empresaId: 1, empleado: juan, evento: 'semana_por_firmar', texto, whatsapp: { plantilla: 'codiwork_resumen', variables: [] } });
    assert.equal(r.canal, 'tablet');
    assert.equal(intentos, 0);
  } finally { globalThis.fetch = real; }
});

test('los envíos reales pasan por avisos: convenio, semana, recordatorio y revisión resuelta', async () => {
  canales.push = falso('push');
  await fetch(`${base}/rh/convenios/enviar`, { method: 'POST', headers: A, body: JSON.stringify({ empleado_ids: [juan.id] }) });
  assert.deepEqual(llamadas.at(-1), ['push', 'convenio_por_firmar', juan.id]);
  const { rows: [c] } = await db.query(`SELECT datos FROM bitacora WHERE clase = 'convenio_enviado' AND empleado_id = $1`, [juan.id]);
  assert.equal(c.datos.canal, undefined, 'ya no dice WhatsApp cuando no salió por WhatsApp');

  const hoy = fechaLocal(new Date(), 'America/Mexico_City');
  const hora = new Date(inicioDelDiaLocal(hoy, 'America/Mexico_City').getTime() - 20 * 3600000);
  const ev = await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: juan.id, clase: 'checada', hora, datos: { tipo: 'entrada', evidencia: {}, banderas: [] } }));
  const sol = await (await fetch(`${base}/rh/correcciones`, { method: 'POST', headers: A, body: JSON.stringify({ empleado_id: juan.id, reemplaza: ev.id, tipo: 'entrada', hora: new Date(hora - 600000).toISOString(), motivo: 'x', solicitado_por: 'Juan' }) })).json();
  await fetch(`${base}/rh/correcciones/${sol.id}/decidir`, { method: 'POST', headers: A, body: JSON.stringify({ aprobar: true }) });
  assert.deepEqual(llamadas.at(-1), ['push', 'revision_resuelta', juan.id]);
});

test('aislamiento: cada aviso queda con su empresa y RH solo ve los suyos', async () => {
  canales.push = falso('push');
  await avisar(db, { empresaId: 2, empleado: ana, evento: 'semana_por_firmar', referencia: 9999, texto });
  assert.ok((await mensajes(ana.id)).every((m) => m.empresa_id === 2));
  assert.ok((await mensajes(juan.id)).every((m) => m.empresa_id === 1));
  const firmasA = await (await fetch(`${base}/rh/firmas`, { headers: A })).json();
  assert.ok(!JSON.stringify(firmasA).includes('9999'));
  const { rows } = await db.query(`SELECT DISTINCT empresa_id FROM bitacora WHERE empleado_id = $1`, [ana.id]);
  assert.deepEqual(rows.map((r) => r.empresa_id), [2]);
});

test('programados: jornada abierta y comida, una sola vez por día', async () => {
  canales.push = falso('push');
  const hace = (h) => new Date(Date.now() - h * 3600000);
  await db.query(`DELETE FROM mensajes WHERE empleado_id = $1`, [ana.id]);
  await db.transaction((tx) => agregarEvento(tx, { empresa_id: 2, empleado_id: ana.id, clase: 'checada', hora: hace(11), datos: { tipo: 'entrada', evidencia: {}, banderas: [] } }));
  await avisosProgramados(db);
  await avisosProgramados(db);
  const ev = llamadas.filter((l) => l[2] === ana.id).map((l) => l[1]).sort();
  assert.deepEqual(ev, ['comida_no_registrada', 'jornada_abierta']);
});
