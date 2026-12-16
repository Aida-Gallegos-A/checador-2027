// Vista «Hoy» de RH: cómo va cada empleado y recordatorios que RH le manda.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento, verificarCadena } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal } from '../src/lib/jornada.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { completarAlta } from './ayuda-identidad.js';

let db, server, base, storage;
const RH = { authorization: '', 'content-type': 'application/json' };
const ZONA = 'America/Mexico_City';
const MIN = 60000;

const api = async (metodo, ruta, headers, body) => {
  const r = await fetch(base + ruta, { method: metodo, headers, body: body ? JSON.stringify(completarAlta(metodo, ruta, body)) : undefined });
  const tipo = r.headers.get('content-type') ?? '';
  return { status: r.status, body: tipo.includes('json') ? await r.json() : await r.text() };
};
const checar = (empleado, tipo, hora) => db.transaction((tx) => agregarEvento(tx, {
  empresa_id: 1, empleado_id: empleado, clase: 'checada', hora, datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] },
}));

before(async () => {
  storage = await mkdtemp(path.join(tmpdir(), 'checador-hoy-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: storage, MODO_DEMO: 'true' });
  delete process.env.SIMULAR_ANIO;
  db = await crearDb({ url: '', dir: 'memory' });
  await db.query(`INSERT INTO empresas (nombre) VALUES ('Prueba')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'Rocío RH', correo: 'rh@prueba.mx', contrasena: 'clave-rh-1', rol: 'admin', debeCambiar: false });
  await db.query(`INSERT INTO empleados (empresa_id, numero, nombre, modalidad, telefono) VALUES
    (1, '1', 'Ana Sin Comer', 'presencial', '+5215500000001'),
    (1, '2', 'Beto En Comida', 'presencial', NULL),
    (1, '3', 'Ceci Ya Salió', 'presencial', NULL),
    (1, '4', 'Dani Sin Llegar', 'presencial', NULL)`);
  await db.query(`UPDATE empleados SET hora_entrada = '00:00' WHERE numero = '4'`);
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const entrada = await api('POST', '/auth/entrar', { 'content-type': 'application/json' }, { correo: 'rh@prueba.mx', contrasena: 'clave-rh-1' });
  RH.authorization = `Bearer ${entrada.body.token}`;

  const ahora = Date.now();
  await checar(1, 'entrada', new Date(ahora - 5 * 60 * MIN));
  await checar(2, 'entrada', new Date(ahora - 3 * 60 * MIN));
  await checar(2, 'salida_comida', new Date(ahora - 10 * MIN));
  await checar(3, 'entrada', new Date(ahora - 3 * 60 * MIN));
  await checar(3, 'salida', new Date(ahora - 60 * MIN));
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(storage, { recursive: true, force: true });
});

test('«Hoy» muestra el estado de cada empleado y avisa quién no ha comido', async () => {
  const r = await api('GET', '/rh/hoy', RH);
  assert.equal(r.status, 200);
  const de = (n) => r.body.empleados.find((f) => f.empleado.numero === n);

  const ana = de('1');
  assert.equal(ana.estado, 'trabajando');
  assert.ok(ana.trabajado_min >= 299 && ana.trabajado_min <= 301, `cuenta el tramo abierto (${ana.trabajado_min})`);
  assert.equal(ana.alertas[0].codigo, 'sin_comida');
  assert.equal(ana.alertas[0].nivel, 'alta');
  assert.equal(ana.alertas[0].recordatorio, 'comida');
  assert.equal(r.body.empleados[0].empleado.numero, '1', 'las alertas altas van primero');

  const beto = de('2');
  assert.equal(beto.estado, 'en_comida');
  assert.ok(beto.comida_min >= 9 && beto.comida_min <= 11);
  assert.equal(beto.alertas.length, 0);

  const ceci = de('3');
  assert.equal(ceci.estado, 'salio');
  assert.equal(ceci.trabajado_min, 120);

  const dani = de('4');
  assert.equal(dani.estado, 'sin_registro');
  // Entra a las 00:00 con 15 min de tolerancia; la alerta solo vale durante su jornada (8 h).
  const minutosDelDia = (Date.now() - inicioDelDiaLocal(fechaLocal(new Date(), ZONA), ZONA).getTime()) / MIN;
  if (minutosDelDia > 20 && minutosDelDia < 470) assert.equal(dani.alertas[0]?.codigo, 'no_ha_llegado');
  if (minutosDelDia > 490) assert.equal(dani.alertas.length, 0, 'pasada su jornada ya no se marca');
});

test('RH manda un recordatorio: queda constancia y no se repite en 15 minutos', async () => {
  assert.equal((await api('POST', '/rh/hoy/1/recordar', RH, { tipo: 'bailar' })).status, 400);
  assert.equal((await api('POST', '/rh/hoy/999/recordar', RH, { tipo: 'comida' })).status, 404);

  const r = await api('POST', '/rh/hoy/1/recordar', RH, { tipo: 'comida' });
  assert.equal(r.status, 200);
  assert.equal(r.body.enviado, false, 'sin notificaciones activas no sale');
  assert.equal(r.body.telefono, '+5215500000001', 'RH ve el teléfono para llamarle');

  assert.equal((await api('POST', '/rh/hoy/1/recordar', RH, { tipo: 'comida' })).status, 429);
  assert.equal((await api('POST', '/rh/hoy/1/recordar', RH, { tipo: 'salida' })).status, 200, 'otro recordatorio sí se puede');

  const { rows } = await db.query(`SELECT datos FROM bitacora WHERE clase = 'nota' AND datos->>'asunto' = 'aviso_enviado' ORDER BY id`);
  assert.equal(rows[0].datos.evento, 'recordatorio_comida');
  assert.equal(rows[0].datos.resultado, 'sin_canal');
  assert.equal(rows[0].datos.registrado_por, 'Rocío RH');

  const hoy = await api('GET', '/rh/hoy', RH);
  const ana = hoy.body.empleados.find((f) => f.empleado.numero === '1');
  assert.deepEqual(ana.avisos_hoy.map((a) => a.evento).sort(), ['recordatorio_comida', 'recordatorio_salida']);
  assert.ok(ana.avisos_hoy.every((a) => a.por_rh && !a.enviado));
  assert.equal((await verificarCadena(db, 1)).integra, true);
});
