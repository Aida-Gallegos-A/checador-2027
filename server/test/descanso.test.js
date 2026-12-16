// Días de descanso por empleado: se capturan en Empleados, se respetan en «Hoy» y se avisa si trabajó en descanso.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento } from '../src/lib/cadena.js';
import { alertasSemana, diaDeSemana, esDescanso, fechaLocal, inicioDelDiaLocal, lunesDe, normalizarDescanso, sumarDias } from '../src/lib/jornada.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { completarAlta } from './ayuda-identidad.js';

let db, server, base, storage;
const RH = { authorization: '', 'content-type': 'application/json' };
const ZONA = 'America/Mexico_City';

const api = async (metodo, ruta, headers, body) => {
  const r = await fetch(base + ruta, { method: metodo, headers, body: body ? JSON.stringify(completarAlta(metodo, ruta, body)) : undefined });
  const tipo = r.headers.get('content-type') ?? '';
  return { status: r.status, body: tipo.includes('json') ? await r.json() : await r.text() };
};
const en = (fecha, hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(inicioDelDiaLocal(fecha, ZONA).getTime() + (h * 60 + m) * 60000);
};
const checar = (empleado, tipo, hora) => db.transaction((tx) => agregarEvento(tx, {
  empresa_id: 1, empleado_id: empleado, clase: 'checada', hora, datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] },
}));

before(async () => {
  storage = await mkdtemp(path.join(tmpdir(), 'checador-descanso-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: storage, MODO_DEMO: 'true' });
  delete process.env.SIMULAR_ANIO;
  db = await crearDb({ url: '', dir: 'memory' });
  await db.query(`INSERT INTO empresas (nombre) VALUES ('Prueba')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'Rocío RH', correo: 'rh@prueba.mx', contrasena: 'clave-rh-1', rol: 'admin', debeCambiar: false });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const entrada = await api('POST', '/auth/entrar', { 'content-type': 'application/json' }, { correo: 'rh@prueba.mx', contrasena: 'clave-rh-1' });
  RH.authorization = `Bearer ${entrada.body.token}`;
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(storage, { recursive: true, force: true });
});

test('normalizar y reconocer días de descanso', () => {
  assert.equal(normalizarDescanso([6, 0, 0]), '0,6');
  assert.equal(normalizarDescanso('0, 6'), '0,6');
  assert.equal(normalizarDescanso([]), null);
  assert.equal(normalizarDescanso(null), null);
  assert.equal(normalizarDescanso([7]), undefined);
  assert.equal(normalizarDescanso(['lunes']), undefined);
  assert.equal(diaDeSemana('2026-12-06'), 0, 'el 6 de diciembre de 2026 es domingo');
  assert.equal(esDescanso('2026-12-06', '0'), true);
  assert.equal(esDescanso('2026-12-07', '0'), false);
  assert.equal(esDescanso('2026-12-06', null), false, 'sin días fijos no se da por hecho nada');
});

test('alta y edición guardan los días de descanso y dejan constancia del cambio', async () => {
  const alta = await api('POST', '/rh/empleados', RH, { numero: '10', nombre: 'Eva Descansa', modalidad: 'presencial', dias_descanso: [0], enviar_convenio: false });
  assert.equal(alta.status, 201);
  assert.equal(alta.body.dias_descanso, '0');

  assert.equal((await api('PATCH', `/rh/empleados/${alta.body.id}`, RH, { dias_descanso: [9] })).status, 400);
  const cambio = await api('PATCH', `/rh/empleados/${alta.body.id}`, RH, { dias_descanso: [6, 0] });
  assert.equal(cambio.status, 200);
  assert.equal(cambio.body.dias_descanso, '0,6');
  const { rows: [nota] } = await db.query(`SELECT datos FROM bitacora WHERE datos->>'asunto' = 'cambio_empleado' ORDER BY id DESC LIMIT 1`);
  assert.deepEqual(nota.datos.cambios.dias_descanso, { antes: '0', despues: '0,6' });

  const rotativo = await api('PATCH', `/rh/empleados/${alta.body.id}`, RH, { dias_descanso: [] });
  assert.equal(rotativo.body.dias_descanso, null, 'sin días marcados = sin días fijos');
});

test('trabajar en su día de descanso se avisa en la semana y en nómina', async () => {
  const hoy = fechaLocal(new Date(), ZONA);
  const lunes = sumarDias(lunesDe(hoy), -7);
  const domingo = sumarDias(lunes, 6);
  const alta = await api('POST', '/rh/empleados', RH, { numero: '11', nombre: 'Fer Domingo', modalidad: 'presencial', dias_descanso: [0], enviar_convenio: false });
  const id = alta.body.id;
  await checar(id, 'entrada', en(domingo, '09:00'));
  await checar(id, 'salida', en(domingo, '13:00'));

  const s = (await api('GET', `/rh/empleados/${id}/semana?semana=${lunes}`, RH)).body;
  assert.equal(s.jornadas[0].dia_descanso, true);
  assert.equal(s.semana.diasDescansoTrabajados, 1);
  assert.ok(s.alertas.some((a) => a.codigo === 'trabajo_en_descanso'));

  const csv = (await api('GET', `/rh/nomina.csv?semana=${lunes}`, RH)).body;
  const [cabecera, ...filas] = csv.trim().split(/\r?\n/);
  const col = cabecera.replaceAll('"', '').split(',').indexOf('descansos_trabajados');
  assert.ok(col > 0);
  const fila = filas.find((f) => f.includes('Fer Domingo')).replaceAll('"', '').split(',');
  assert.equal(fila[col], '1');
});

test('7 días seguidos sin descanso: alerta aunque no tenga días fijos', () => {
  const alertas = alertasSemana({ regla: { extraMaxSemanal: 12, topeSemanal: 48 }, extraDobles: 0, extraTriples: 0, total: 40, incompletas: 0, dias: 7, diasDistintos: 7, diasDescansoTrabajados: 0 }, 'Gil');
  assert.ok(alertas.some((a) => a.codigo === 'sin_descanso'));
  const dosTurnos = alertasSemana({ regla: { extraMaxSemanal: 12, topeSemanal: 48 }, extraDobles: 0, extraTriples: 0, total: 40, incompletas: 0, dias: 7, diasDistintos: 6, diasDescansoTrabajados: 0 }, 'Gil');
  assert.ok(!dosTurnos.some((a) => a.codigo === 'sin_descanso'), 'dos jornadas el mismo día no son 7 días');
});

test('«Hoy»: en su día de descanso sale como «Descanso» y sin alerta de entrada', async () => {
  const hoy = fechaLocal(new Date(), ZONA);
  const manana = (diaDeSemana(hoy) + 1) % 7;
  await api('POST', '/rh/empleados', RH, { numero: '12', nombre: 'Hugo Hoy Descansa', modalidad: 'presencial', hora_entrada: '00:00', dias_descanso: [diaDeSemana(hoy)], enviar_convenio: false });
  await api('POST', '/rh/empleados', RH, { numero: '13', nombre: 'Iris Hoy Trabaja', modalidad: 'presencial', hora_entrada: '00:00', dias_descanso: [manana], enviar_convenio: false });
  const r = (await api('GET', '/rh/hoy', RH)).body;
  const hugo = r.empleados.find((f) => f.empleado.numero === '12');
  assert.equal(hugo.estado, 'descanso');
  assert.equal(hugo.alertas.length, 0);
  const iris = r.empleados.find((f) => f.empleado.numero === '13');
  // Entra a las 00:00: pasada la tolerancia se avisa; a las 2 h sin registro es falta por validar (presencial).
  const minutosDelDia = (Date.now() - inicioDelDiaLocal(hoy, ZONA).getTime()) / 60000;
  if (minutosDelDia > 125) {
    assert.equal(iris.estado, 'falta_por_validar');
    assert.equal(iris.alertas[0]?.codigo, 'falta_por_validar');
  } else if (minutosDelDia > 20 && minutosDelDia < 115) {
    assert.equal(iris.estado, 'sin_registro');
    assert.equal(iris.alertas[0]?.codigo, 'no_ha_llegado');
  }
});
