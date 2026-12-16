// Envío automático de la semana para firmar: el lunes desde mediodía, solo a quien no la tiene, una sola vez.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from '../src/lib/jornada.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { instanteLocal } from '../src/servicios.js';
import { envioSemanalAutomatico } from '../src/firmasSemanales.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const Z = 'America/Mexico_City';
let db, server, base, dir, RH, RHB, K, KB, juan, pedro, ana, lunesActual, pasado;
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: 'clave-larga-1' })).body.token });
const pendientes = async (kiosco, pin) => (await api('POST', '/kiosco/pendientes', kiosco, { pin })).body.pendientes.filter((p) => p.tipo === 'semana');
const enviadosDe = async (empleadoId) => (await db.query(`SELECT datos FROM bitacora WHERE empleado_id = $1 AND clase = 'resumen_enviado' ORDER BY id`, [empleadoId])).rows.map((r) => r.datos);

async function checar(empresaId, empleadoId, fecha, tipo, hhmm) {
  const hora = new Date(inicioDelDiaLocal(fecha, Z).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000);
  await db.transaction((tx) => agregarEvento(tx, { empresa_id: empresaId, empleado_id: empleadoId, clase: 'checada', hora, datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] } }));
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fa-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs') });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  lunesActual = lunesDe(fechaLocal(new Date(), Z));
  pasado = sumarDias(lunesActual, -7);
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [n]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `RH ${n}`, correo: `${n}@x.mx`, contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  }
  RH = await entrar('A@x.mx');
  RHB = await entrar('B@x.mx');
  K = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RH, { nombre: 'Entrada' })).body.token };
  KB = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RHB, { nombre: 'Puerta B' })).body.token };
  juan = (await api('POST', '/rh/empleados', RH, { numero: '1', nombre: 'Juan', modalidad: 'presencial', pin: '4826', enviar_convenio: false })).body;
  pedro = (await api('POST', '/rh/empleados', RH, { numero: '2', nombre: 'Pedro', modalidad: 'presencial', pin: '7391', enviar_convenio: false })).body;
  ana = (await api('POST', '/rh/empleados', RHB, { numero: '1', nombre: 'Ana', modalidad: 'presencial', pin: '4826', enviar_convenio: false })).body;
  for (const [e, id] of [[1, juan.id], [1, pedro.id], [2, ana.id]]) {
    await checar(e, id, sumarDias(pasado, 1), 'entrada', '09:00');
    await checar(e, id, sumarDias(pasado, 1), 'salida', '17:00');
  }
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('antes del lunes a mediodía no se envía nada', async () => {
  assert.equal(await envioSemanalAutomatico(db, instanteLocal(lunesActual, '11:59', Z)), 0);
  assert.deepEqual(await pendientes(K, '4826'), []);
});

test('RH ya la envió a Ana y luego cambiaron sus registros: el envío automático no la toca', async () => {
  const env = await api('POST', '/rh/firmas/enviar', RHB, { semana: pasado });
  assert.equal(env.body.enviados.length, 1);
  await checar(2, ana.id, sumarDias(pasado, 2), 'entrada', '09:00');
  assert.equal((await api('GET', `/rh/firmas?semana=${pasado}`, RHB)).body.firmas[0].estado, 'desactualizada');
});

test('desde el lunes a mediodía la semana pasada llega sola a quien no la tenía, una sola vez', async () => {
  const n = await envioSemanalAutomatico(db, instanteLocal(lunesActual, '12:00', Z));
  assert.equal(n, 2, 'Juan y Pedro; Ana ya tenía uno');
  for (const [pin, id] of [['4826', juan.id], ['7391', pedro.id]]) {
    const p = await pendientes(K, pin);
    assert.equal(p.length, 1);
    assert.equal(p[0].semana, pasado);
    const [d] = await enviadosDe(id);
    assert.equal(d.automatico, true, 'queda constancia de que salió solo');
  }
  assert.equal((await enviadosDe(ana.id)).length, 1, 'a Ana no se le reenvía');
  assert.equal(await envioSemanalAutomatico(db, instanteLocal(lunesActual, '13:00', Z)), 0, 'sin duplicados');
  assert.equal(await envioSemanalAutomatico(db, instanteLocal(sumarDias(lunesActual, 3), '09:00', Z)), 0, 'ni el jueves');
  const firmas = (await api('GET', `/rh/firmas?semana=${pasado}`, RH)).body.firmas;
  assert.deepEqual(firmas.map((f) => f.estado), ['pendiente', 'pendiente']);
});

test('solo la semana inmediata anterior: no manda semanas viejas', async () => {
  const antes = (await db.query(`SELECT count(*)::int AS n FROM bitacora WHERE clase = 'resumen_enviado' AND datos->>'semana' <> $1`, [pasado])).rows[0].n;
  await envioSemanalAutomatico(db, instanteLocal(lunesActual, '12:30', Z));
  const despues = (await db.query(`SELECT count(*)::int AS n FROM bitacora WHERE clase = 'resumen_enviado' AND datos->>'semana' <> $1`, [pasado])).rows[0].n;
  assert.equal(despues, antes);
});
