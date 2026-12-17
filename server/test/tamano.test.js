// Lineamientos de la STPS, fase 2: tamaño de la empresa, fecha de obligatoriedad y trabajadores exentos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento, verificarCadena } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from '../src/lib/jornada.js';
import { hashToken, indicePin } from '../src/lib/seguridad.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { categoriaPorConteo, situacion } from '../src/lib/tamano.js';
import { completarAlta } from './ayuda-identidad.js';

let db, server, base, storage;
const J = { 'content-type': 'application/json' };
const RH = { ...J };
const RHB = { ...J };
const PLAT = { ...J };
const KIOSCO = { ...J, 'x-kiosco-token': 'kiosco-a' };
const ZONA = 'America/Mexico_City';
const api = async (m, p, h, b) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined });
  const t = r.headers.get('content-type') ?? '';
  return { status: r.status, body: t.includes('json') ? await r.json() : await r.text() };
};
const entrar = async (correo, contrasena) => `Bearer ${(await api('POST', '/auth/entrar', J, { correo, contrasena })).body.token}`;
/** n trabajadores de relleno, directo en la base. */
const relleno = async (empresa, n, centro = null, prefijo = 'r') => {
  for (let i = 0; i < n; i++) {
    await db.query(`INSERT INTO empleados (empresa_id, numero, nombre, modalidad, centro_id) VALUES ($1, $2, 'Relleno', 'presencial', $3)`, [empresa, `${prefijo}${i}`, centro]);
  }
};

before(async () => {
  storage = await mkdtemp(path.join(tmpdir(), 'checador-tamano-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: storage });
  db = await crearDb({ url: '', dir: 'memory' });
  await db.query(`INSERT INTO empresas (nombre, rfc, limite_empleados) VALUES ('Empresa A', 'AAA200101AB1', 1000), ('Empresa B', 'BBB200101AB1', 1000)`);
  await db.query(`INSERT INTO centros (empresa_id, nombre, token_kiosco_hash) VALUES (1, 'Planta norte', $1), (1, 'Planta sur', NULL), (2, 'Planta B', NULL)`, [hashToken('kiosco-a')]);
  await crearUsuario(db, { empresaId: 1, nombre: 'Rocío RH', correo: 'rh@a.mx', contrasena: 'clave-rh-1', rol: 'admin', debeCambiar: false });
  await crearUsuario(db, { empresaId: 2, nombre: 'Beto RH', correo: 'rh@b.mx', contrasena: 'clave-rh-2', rol: 'admin', debeCambiar: false });
  await crearUsuario(db, { nombre: 'Plataforma', correo: 'p@p.mx', contrasena: 'clave-plat-1', rol: 'plataforma', debeCambiar: false });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  RH.authorization = await entrar('rh@a.mx', 'clave-rh-1');
  RHB.authorization = await entrar('rh@b.mx', 'clave-rh-2');
  PLAT.authorization = await entrar('p@p.mx', 'clave-plat-1');
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(storage, { recursive: true, force: true });
});

test('categorías por número de trabajadores y su fecha de obligatoriedad', () => {
  assert.deepEqual([0, 1, 10, 11, 50, 51, 250, 251, 5000].map(categoriaPorConteo),
    ['micro', 'micro', 'micro', 'pequena', 'pequena', 'mediana', 'mediana', 'grande', 'grande']);
  const g = situacion(300, '2027-04-30');
  assert.equal(g.desde, '2027-05-01');
  assert.equal(g.dias_restantes, 1);
  assert.equal(g.obligatoria_hoy, false);
  assert.equal(situacion(300, '2027-05-01').obligatoria_hoy, true);
  assert.equal(situacion(300, '2027-05-01').dias_restantes, 0);
  assert.equal(situacion(100, '2026-12-16').desde, '2029-01-01');
  assert.equal(situacion(20, '2026-12-16').desde, '2030-01-01');
  const m = situacion(5, '2026-12-16');
  assert.equal(m.voluntaria, true, 'micro: adopción voluntaria');
  assert.equal(m.desde, null);
  assert.equal(m.dias_restantes, null);
  assert.equal(situacion(5, '2026-12-16', 'grande').categoria, 'grande', 'la categoría manual manda');
  assert.equal(situacion(5, '2026-12-16', 'grande').manual, true);
});

test('el conteo cambia con altas y bajas, y cada empresa ve solo lo suyo', async () => {
  await relleno(1, 10, 1);
  let t = (await api('GET', '/rh/tamano', RH)).body;
  assert.equal(t.activos, 10);
  assert.equal(t.empresa.categoria, 'micro');
  assert.equal(t.empresa.voluntaria, true);

  const once = await api('POST', '/rh/empleados', RH, { numero: '11', nombre: 'La número once', modalidad: 'presencial', enviar_convenio: false, centro_id: 2 });
  assert.equal(once.status, 201);
  t = (await api('GET', '/rh/tamano', RH)).body;
  assert.equal(t.activos, 11);
  assert.equal(t.empresa.categoria, 'pequena');
  assert.equal(t.empresa.desde, '2030-01-01');
  assert.ok(t.empresa.dias_restantes > 0);

  await api('PATCH', `/rh/empleados/${once.body.id}`, RH, { activo: false, motivo: 'Renuncia' });
  t = (await api('GET', '/rh/tamano', RH)).body;
  assert.equal(t.activos, 10, 'las bajas no cuentan');
  assert.equal(t.empresa.categoria, 'micro');

  const tb = (await api('GET', '/rh/tamano', RHB)).body;
  assert.equal(tb.activos, 0, 'la empresa B no ve a los de A');
  assert.deepEqual(tb.centros.map((c) => c.nombre), ['Planta B']);
  assert.equal((await api('GET', '/plataforma/empresas/1/tamano', RH)).status, 403, 'RH no entra a la plataforma');
});

test('plataforma: plantilla declarada, criterio por centro y categoría manual, con nota y en la bitácora', async () => {
  // Plantilla declarada mayor que los registrados: manda.
  const sinNota = await api('PATCH', '/plataforma/empresas/1/tamano', PLAT, { plantilla_declarada: 300 });
  assert.equal(sinNota.status, 400);
  assert.match(sinNota.body.error, /nota/);
  let t = (await api('PATCH', '/plataforma/empresas/1/tamano', PLAT, { plantilla_declarada: 300, nota: 'Declaró 300 en su alta del IMSS' })).body;
  assert.equal(t.empresa.categoria, 'grande');
  assert.equal(t.empresa.conteo, 300);
  assert.equal(t.activos, 10);
  assert.equal(t.vigente.desde, '2027-05-01');
  assert.equal((await api('GET', '/rh/tamano', RH)).body.empresa.categoria, 'grande', 'RH lo ve');

  // Por centro de trabajo: cuenta cada centro con sus asignados; la fecha es la del centro más grande.
  await relleno(1, 45, 2, 's');
  t = (await api('PATCH', '/plataforma/empresas/1/tamano', PLAT, { criterio_tamano: 'centro', plantilla_declarada: null, nota: 'Criterio por centro: dos plantas con registro patronal propio' })).body;
  assert.equal(t.criterio, 'centro');
  const porNombre = Object.fromEntries(t.centros.map((c) => [c.nombre, c]));
  assert.equal(porNombre['Planta norte'].activos, 10);
  assert.equal(porNombre['Planta norte'].categoria, 'micro');
  assert.equal(porNombre['Planta sur'].activos, 45);
  assert.equal(porNombre['Planta sur'].categoria, 'pequena');
  assert.equal(t.empresa.categoria, 'mediana', 'por empresa serían 55');
  assert.equal(t.vigente.categoria, 'pequena', 'por centro manda la planta sur');
  assert.equal(t.vigente.centro, 'Planta sur');

  // Corrección manual.
  t = (await api('PATCH', '/plataforma/empresas/1/tamano', PLAT, { categoria_manual: 'mediana', nota: 'Revisado con su abogado' })).body;
  assert.equal(t.vigente.categoria, 'mediana');
  assert.equal(t.vigente.manual, true);
  assert.equal(t.nota, 'Revisado con su abogado');
  assert.equal((await api('PATCH', '/plataforma/empresas/1/tamano', PLAT, { categoria_manual: 'gigante', nota: 'x' })).status, 400);
  assert.equal((await api('PATCH', '/plataforma/empresas/1/tamano', PLAT, { criterio_tamano: 'municipio', nota: 'x' })).status, 400);

  const { rows } = await db.query(`SELECT datos FROM bitacora WHERE empresa_id = 1 AND datos->>'asunto' = 'cambio_tamano' ORDER BY id`);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0].datos.cambios.plantilla_declarada, { antes: null, despues: 300 });
  assert.deepEqual(rows[2].datos.cambios.categoria_manual, { antes: null, despues: 'mediana' });
  assert.equal(rows[2].datos.registrado_por, 'p@p.mx');
  assert.equal((await verificarCadena(db, 1)).integra, true);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM bitacora WHERE empresa_id = 2 AND datos->>'asunto' = 'cambio_tamano'`)).rows[0].n, 0);
});

test('exentos: motivo obligatorio, registro voluntario marcado en la checada y en nómina; sin registro no checan', async () => {
  const sinMotivo = await api('POST', '/rh/empleados', RH, { numero: 'x1', nombre: 'Gerente', modalidad: 'presencial', exento: true, enviar_convenio: false });
  assert.equal(sinMotivo.status, 400);
  assert.match(sinMotivo.body.error, /motivo/);
  const otroSinDetalle = await api('POST', '/rh/empleados', RH, { numero: 'x1', nombre: 'Gerente', modalidad: 'presencial', exento: true, motivo_exencion: 'otro', enviar_convenio: false });
  assert.match(otroSinDetalle.body.error, /Describe/);
  assert.equal((await api('POST', '/rh/empleados', RH, { numero: 'x1', nombre: 'G', modalidad: 'presencial', exento: true, motivo_exencion: 'pirata', enviar_convenio: false })).status, 400);

  const gerente = await api('POST', '/rh/empleados', RH, {
    numero: 'x1', nombre: 'Gerente Voluntaria', modalidad: 'presencial', exento: true, motivo_exencion: 'confianza', pin: '4826', enviar_convenio: false,
  });
  assert.equal(gerente.status, 201);
  assert.equal(gerente.body.exento, true);
  assert.equal(gerente.body.registro_voluntario, true, 'por omisión sigue registrando');

  // Checa en la tablet: igual que todos, con la marca de voluntario.
  const ch = await api('POST', '/kiosco/checar', KIOSCO, { pin: '4826', tipo: 'entrada' });
  assert.equal(ch.status, 201);
  const { rows: [ev] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [ch.body.id]);
  assert.equal(ev.datos.voluntario, true);

  // Sus horas siguen contando para topes y horas extra.
  const hoy = fechaLocal(new Date(), ZONA);
  const lunes = sumarDias(lunesDe(hoy), -7);
  const en = (fecha, h) => new Date(inicioDelDiaLocal(fecha, ZONA).getTime() + h * 3600000);
  for (const [tipo, h] of [['entrada', 8], ['salida', 18]]) {
    await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: gerente.body.id, clase: 'checada', hora: en(lunes, h), datos: { tipo, origen: 'prueba', voluntario: true, evidencia: {}, banderas: [] } }));
  }
  const sem = (await api('GET', `/rh/empleados/${gerente.body.id}/semana?semana=${lunes}`, RH)).body;
  assert.ok(sem.semana.ordinarias + sem.semana.extraDobles >= 9, 'las 10 h cuentan');

  const csv = (await api('GET', `/rh/nomina.csv?semana=${lunes}`, RH)).body;
  const [encabezado, ...filas] = csv.replace(/^﻿/, '').split('\r\n');
  const col = encabezado.split(',').indexOf('"registro"');
  assert.ok(col > 0);
  const registro = (f) => f.split(',')[col];
  assert.equal(registro(filas.find((f) => f.includes('Gerente Voluntaria'))), '"voluntario"');
  assert.ok(filas.filter((f) => f.includes('Relleno')).every((f) => registro(f) === '"obligatorio"'));

  // La empresa decide que ya no registre: la tablet lo avisa y no guarda nada.
  const cambio = await api('PATCH', `/rh/empleados/${gerente.body.id}`, RH, { registro_voluntario: false });
  assert.equal(cambio.status, 200);
  const id = await api('POST', '/kiosco/identificar', KIOSCO, { pin: '4826' });
  assert.match(id.body.no_registra, /exento/);
  const antes = (await db.query(`SELECT count(*)::int AS n FROM bitacora WHERE empleado_id = $1 AND clase = 'checada'`, [gerente.body.id])).rows[0].n;
  const bloqueada = await api('POST', '/kiosco/checar', KIOSCO, { pin: '4826', tipo: 'salida' });
  assert.equal(bloqueada.status, 422);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM bitacora WHERE empleado_id = $1 AND clase = 'checada'`, [gerente.body.id])).rows[0].n, antes);

  // Vuelve a ser obligado: se limpian motivo y registro voluntario. Todo en la bitácora.
  const obligado = (await api('PATCH', `/rh/empleados/${gerente.body.id}`, RH, { exento: false })).body;
  assert.equal(obligado.exento, false);
  assert.equal(obligado.motivo_exencion, null);
  assert.equal(obligado.registro_voluntario, true);
  const { rows: cambios } = await db.query(`SELECT datos FROM bitacora WHERE empleado_id = $1 AND datos->>'asunto' = 'cambio_empleado' ORDER BY id`, [gerente.body.id]);
  assert.deepEqual(cambios[0].datos.cambios.registro_voluntario, { antes: true, despues: false });
  assert.deepEqual(cambios[1].datos.cambios.exento, { antes: true, despues: false });
  assert.equal((await api('POST', '/kiosco/checar', KIOSCO, { pin: '4826', tipo: 'salida' })).status, 201);

  const t = (await api('GET', '/rh/tamano', RH)).body;
  assert.equal(t.exentos, 0);

  // Otra empresa no puede reclasificar a sus trabajadores.
  assert.equal((await api('PATCH', `/rh/empleados/${gerente.body.id}`, RHB, { exento: true, motivo_exencion: 'confianza' })).status, 404);
});

test('los exentos cuentan en el tamaño y se reportan aparte', async () => {
  await db.query(`INSERT INTO empleados (empresa_id, numero, nombre, modalidad, exento, motivo_exencion, registro_voluntario, pin_indice) VALUES (2, 'v1', 'Vendedor', 'campo', true, 'ventas_fuera', false, $1)`, [indicePin(2, '1111')]);
  const t = (await api('GET', '/rh/tamano', RHB)).body;
  assert.equal(t.activos, 1);
  assert.equal(t.exentos, 1);
  assert.equal(t.voluntarios, 0);
  assert.equal(t.obligados, 0);
});
