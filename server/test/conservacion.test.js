// Conservación (lineamientos de la STPS, fase 8): todo se conserva al menos un año desde el cierre de la empresa, o
// desde la baja de cada trabajador si es posterior; mientras tanto, solo lectura y descarga; nada se elimina antes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento } from '../src/lib/cadena.js';
import { fechaLocal } from '../src/lib/jornada.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { conservacionEmpresa, conservarTrabajador, unAnioDespues } from '../src/lib/conservacion.js';
import { eliminarEmpresa } from '../src/respaldos.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const CLAVE = 'clave-larga-1';
let db, server, base, dir, RH, RHB, PLAT, K, juan, pedro, ana;
const hoy = () => fechaLocal(new Date(), 'America/Mexico_City');
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: CLAVE })).body.token });
const empleados = async (h = RH) => (await api('GET', '/rh/empleados', h)).body;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'conservacion-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true' });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [`Empresa ${n}`]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `RH ${n}`, correo: `${n}@x.mx`, contrasena: CLAVE, rol: 'admin', debeCambiar: false });
  }
  await crearUsuario(db, { nombre: 'P', correo: 'p@p.mx', contrasena: CLAVE, rol: 'plataforma', debeCambiar: false });
  RH = await entrar('A@x.mx');
  RHB = await entrar('B@x.mx');
  PLAT = await entrar('p@p.mx');
  K = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RH, { nombre: 'Entrada' })).body.token };
  const alta = (h, numero, nombre, pin) => api('POST', '/rh/empleados', h, { numero, nombre, modalidad: 'presencial', pin, enviar_convenio: false });
  juan = (await alta(RH, '1', 'Juan Sigue', '4826')).body;
  pedro = (await alta(RH, '2', 'Pedro Baja', '7391')).body;
  ana = (await alta(RHB, '1', 'Ana B', '1111')).body;
  await api('POST', '/kiosco/checar', K, { pin: '4826', tipo: 'entrada' });
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('reglas: un año, el 29 de febrero, y la baja manda si es posterior al cierre', async () => {
  assert.equal(unAnioDespues('2026-12-17'), '2027-12-17');
  assert.equal(unAnioDespues('2028-02-29'), '2029-02-28');
  assert.equal(conservarTrabajador('2026-01-10'), '2027-01-10');
  assert.equal(conservarTrabajador('2026-01-10', '2026-06-01'), '2027-06-01', 'si la empresa cierra después, manda el cierre');
  assert.equal(conservarTrabajador('2026-08-10', '2026-06-01'), '2027-08-10');
  const { rows: [e] } = await db.query(`SELECT * FROM empresas WHERE id = 1`);
  assert.deepEqual(await conservacionEmpresa(db, e), { cierre: null, conservar_hasta: null, ultima_baja: null }, 'sin cierre no hay fecha');
});

test('trabajador dado de baja: «se conserva hasta» un año después de su baja; al reactivarlo ya no aplica', async () => {
  assert.equal((await api('PATCH', `/rh/empleados/${pedro.id}`, RH, { activo: false, motivo: 'Renuncia' })).status, 200);
  const p = (await empleados()).find((x) => x.id === pedro.id);
  assert.deepEqual([p.baja_en, p.conservar_hasta], [hoy(), unAnioDespues(hoy())]);
  const j = (await empleados()).find((x) => x.id === juan.id);
  assert.equal(j.conservar_hasta, undefined, 'los activos no llevan fecha');
  // Una baja posterior a un cierre (fecha simulada) manda sobre el cierre.
  const { rows: [e] } = await db.query(`SELECT * FROM empresas WHERE id = 1`);
  const c = await conservacionEmpresa(db, e, '2025-01-01');
  assert.deepEqual(c, { cierre: '2025-01-01', conservar_hasta: unAnioDespues(hoy()), ultima_baja: hoy() });
  assert.equal((await empleados(RHB)).find((x) => x.id === pedro.id), undefined, 'aislamiento');
});

test('cierre con registros: un año de solo lectura y descarga; no se elimina antes, ni saltándose la aplicación', async () => {
  const c = await api('POST', '/plataforma/empresas/1/cierre', PLAT, { dias: 30 });
  assert.equal(c.status, 200);
  assert.deepEqual([c.body.conservar_hasta, c.body.eliminar_desde], [unAnioDespues(hoy()), unAnioDespues(hoy())]);
  const { rows: [nota] } = await db.query(`SELECT datos FROM bitacora WHERE datos->>'asunto' = 'cierre_iniciado' ORDER BY id DESC LIMIT 1`);
  assert.equal(nota.datos.conservar_hasta, unAnioDespues(hoy()));
  const lista = (await api('GET', '/plataforma/empresas', PLAT)).body;
  assert.equal(lista.find((x) => x.id === 1).cuenta.conservar_hasta, unAnioDespues(hoy()), 'la plataforma lo ve');

  // Solo lectura y descarga.
  const cuenta = (await api('GET', '/rh/empresa', RH)).body.cuenta;
  assert.deepEqual([cuenta.estado, cuenta.conservar_hasta], ['cierre', unAnioDespues(hoy())]);
  assert.equal((await api('POST', '/kiosco/identificar', K, { pin: '4826' })).status, 403, 'ya no registra');
  assert.equal((await api('POST', '/rh/empleados', RH, { numero: '9', nombre: 'Nuevo', modalidad: 'presencial' })).status, 403, 'no se edita');
  assert.equal((await api('GET', '/rh/exportacion', RH)).status, 200, 'descarga sus datos');
  assert.equal((await fetch(`${base}/rh/exportar?formato=json&desde=${hoy()}&hasta=${hoy()}`, { headers: RH })).status, 200, 'y su registro');
  assert.equal((await empleados()).find((x) => x.id === pedro.id).conservar_hasta, unAnioDespues(hoy()));

  // No se elimina antes: ni por la aplicación, ni directo en la base.
  await db.query(`UPDATE empresas SET eliminar_desde = $1 WHERE id = 1`, [hoy()]);
  await assert.rejects(eliminarEmpresa(db, 1, { por: 'x' }), /se conservan hasta/);
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('codiwork.baja_empresa', '1', true)`);
    await tx.query(`DELETE FROM bitacora WHERE empresa_id = 1`);
  }), /no se puede/);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM bitacora WHERE empresa_id = 1`)).rows[0].n > 0, true);

  // La empresa B sigue igual.
  assert.equal((await api('GET', '/rh/empresa', RHB)).body.cuenta.estado !== 'cierre', true);
  // Cancelar el cierre quita las fechas.
  await api('POST', '/plataforma/empresas/1/cierre', PLAT, { cancelar: true });
  const { rows: [e] } = await db.query(`SELECT eliminar_desde, cierre_en, conservar_hasta FROM empresas WHERE id = 1`);
  assert.deepEqual([e.eliminar_desde, e.cierre_en, e.conservar_hasta], [null, null, null]);
});

test('sin ningún registro de jornada no hay nada que conservar: se puede cerrar con menos días', async () => {
  assert.equal(ana?.id > 0, true);
  const c = await api('POST', '/plataforma/empresas/2/cierre', PLAT, { dias: 0 });
  assert.equal(c.status, 200);
  assert.deepEqual([c.body.conservar_hasta, c.body.eliminar_desde], [null, hoy()]);
  const r = await eliminarEmpresa(db, 2, { por: 'prueba' });
  assert.equal(r.empleados, 1);
  // La nota de cierre de la empresa A sigue en su cadena.
  assert.ok((await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, clase: 'nota', datos: { asunto: 'prueba' } }))).id);
});
