// Firma de la semana y del convenio en la tablet: con PIN y foto, sin bloquear el checado, y solo lo de cada quien.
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
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const Z = 'America/Mexico_City';
const FOTO = 'data:image/jpeg;base64,' + Buffer.from('cara').toString('base64');
let db, server, base, dir, RH, RHB, K, KB, juan, ana, pasado;
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: 'clave-larga-1' })).body.token });
const notas = async (id, asunto) => (await db.query(`SELECT datos FROM bitacora WHERE empleado_id = $1 AND datos->>'asunto' = $2 ORDER BY id`, [id, asunto])).rows.map((r) => r.datos);

async function semanaConRegistros(empresaId, empleadoId) {
  const a = (hhmm) => new Date(inicioDelDiaLocal(sumarDias(pasado, 2), Z).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000);
  for (const [tipo, h] of [['entrada', '09:00'], ['salida', '17:00']]) {
    await db.transaction((tx) => agregarEvento(tx, { empresa_id: empresaId, empleado_id: empleadoId, clase: 'checada', hora: a(h), datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] } }));
  }
  return a;
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'tf-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true' });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  pasado = sumarDias(lunesDe(fechaLocal(new Date(), Z)), -7);
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [n]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `RH ${n}`, correo: `${n}@x.mx`, contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  }
  RH = await entrar('A@x.mx');
  RHB = await entrar('B@x.mx');
  K = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RH, { nombre: 'Entrada' })).body.token };
  KB = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RHB, { nombre: 'Puerta B' })).body.token };
  juan = (await api('POST', '/rh/empleados', RH, { numero: '1', nombre: 'Juan', modalidad: 'presencial', pin: '4826', enviar_convenio: false })).body;
  ana = (await api('POST', '/rh/empleados', RHB, { numero: '1', nombre: 'Ana', modalidad: 'presencial', pin: '4826', enviar_convenio: false })).body;
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('convenio en tablet: RH lo deja pendiente sin teléfono, y se firma aceptando cada documento', async () => {
  const c = await api('POST', `/rh/empleados/${juan.id}/convenio-tablet`, RH);
  assert.equal(c.status, 201);
  assert.equal((await api('POST', `/rh/empleados/${juan.id}/convenio-tablet`, RH)).body.nuevo, false, 'no duplica uno pendiente');
  assert.equal((await api('POST', `/rh/empleados/${juan.id}/convenio-tablet`, RHB)).status, 404, 'otra empresa no');

  const pend = await api('POST', '/kiosco/pendientes', K, { pin: '4826' });
  assert.deepEqual(pend.body.pendientes.map((p) => p.tipo), ['convenio']);
  const v = await api('POST', '/kiosco/convenio/ver', K, { pin: '4826', convenio_id: c.body.convenio_id });
  assert.equal(v.body.documentos.length, 3);
  assert.ok(v.body.documentos.every((d) => d.version && d.texto));
  const claves = v.body.documentos.map((d) => d.clave);
  assert.equal((await api('POST', '/kiosco/convenio/firmar', K, { pin: '0000', convenio_id: c.body.convenio_id, aceptados: claves })).status, 404, 'PIN incorrecto');
  assert.equal((await api('POST', '/kiosco/convenio/firmar', K, { pin: '4826', convenio_id: c.body.convenio_id, aceptados: claves.slice(1) })).status, 400, 'falta aceptar uno');
  const f = await api('POST', '/kiosco/convenio/firmar', K, { pin: '4826', convenio_id: c.body.convenio_id, aceptados: claves, foto: FOTO });
  assert.equal(f.status, 201);
  const { rows: [e] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [f.body.evento]);
  assert.equal(e.datos.canal, 'tablet');
  assert.ok(e.datos.evidencia.foto_sha256);
  assert.ok(e.datos.documentos.every((d) => d.version && d.hash && d.aceptado));
  assert.equal((await api('GET', '/rh/convenios', RH)).body.convenios.find((x) => x.empleado.id === juan.id).estado, 'firmado');
  assert.equal((await api('POST', '/kiosco/convenio/firmar', K, { pin: '4826', convenio_id: c.body.convenio_id, aceptados: claves })).status, 409, 'una sola vez');
});

test('semana: se ofrece al salir (configurable), sin bloquear el checado, y queda constancia de mostrar y posponer', async () => {
  await semanaConRegistros(1, juan.id);
  const env = await api('POST', '/rh/firmas/enviar', RH, { semana: pasado });
  assert.equal(env.body.enviados.length, 1);

  const entrada = await api('POST', '/kiosco/checar', K, { pin: '4826', tipo: 'entrada', foto: FOTO });
  assert.equal(entrada.status, 201);
  assert.deepEqual(entrada.body.pendientes, [], 'por omisión no se ofrece al entrar');
  const salida = await api('POST', '/kiosco/checar', K, { pin: '4826', tipo: 'salida', foto: FOTO });
  assert.equal(salida.status, 201, 'el registro se guarda primero');
  assert.deepEqual(salida.body.pendientes.map((p) => [p.tipo, p.semana]), [['semana', pasado]]);
  assert.equal((await notas(juan.id, 'aviso_mostrado')).length, 1);
  await api('POST', '/kiosco/posponer', K, { pin: '4826' });
  assert.equal((await notas(juan.id, 'aviso_pospuesto')).at(-1).canal, 'tablet');

  assert.equal((await api('PATCH', '/rh/empresa', RH, { firma_en_tablet: 'ambos' })).status, 200);
  assert.equal((await api('POST', '/kiosco/checar', K, { pin: '4826', tipo: 'entrada', foto: FOTO })).body.pendientes.length, 1);
  assert.equal((await api('PATCH', '/rh/empresa', RH, { firma_en_tablet: 'nunca' })).status, 400);
  await api('POST', '/kiosco/checar', K, { pin: '4826', tipo: 'salida', foto: FOTO });
});

test('semana: ver, confirmar con PIN y foto; resumen viejo no; otra empresa no ve ni firma', async () => {
  const [p] = (await api('POST', '/kiosco/pendientes', K, { pin: '4826' })).body.pendientes;
  assert.equal((await api('POST', '/kiosco/semana/ver', KB, { pin: '4826', resumen_id: p.id })).status, 404, 'mismo PIN en otra empresa: no');
  const v = await api('POST', '/kiosco/semana/ver', K, { pin: '4826', resumen_id: p.id });
  assert.equal(v.body.vigente, true);
  assert.equal(v.body.resumen.detalle[0].entrada, '09:00');
  assert.equal((await api('POST', '/kiosco/semana/confirmar', K, { pin: '4826', resumen_id: p.id })).status, 400, 'sin casilla');
  assert.equal((await api('POST', '/kiosco/semana/confirmar', K, { pin: '1111', resumen_id: p.id, acepto: true })).status, 404, 'PIN incorrecto');
  assert.equal((await api('POST', '/kiosco/semana/confirmar', KB, { pin: '4826', resumen_id: p.id, acepto: true })).status, 404);

  // Si sus registros cambian antes de firmar, ya no se ofrece ni se puede firmar.
  const a = (hhmm) => new Date(inicioDelDiaLocal(sumarDias(pasado, 3), Z).getTime() + Number(hhmm) * 3600000);
  const extra = await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: juan.id, clase: 'checada', hora: a(10), datos: { tipo: 'entrada', evidencia: {}, banderas: [] } }));
  await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: juan.id, clase: 'checada', hora: a(12), datos: { tipo: 'salida', evidencia: {}, banderas: [] } }));
  assert.equal((await api('POST', '/kiosco/semana/confirmar', K, { pin: '4826', resumen_id: p.id, acepto: true })).status, 409);
  assert.deepEqual((await api('POST', '/kiosco/pendientes', K, { pin: '4826' })).body.pendientes, []);
  assert.ok(extra.id);

  const env = await api('POST', '/rh/firmas/enviar', RH, { semana: pasado });
  const nuevo = env.body.enviados[0].resumen_id;
  const f = await api('POST', '/kiosco/semana/confirmar', K, { pin: '4826', resumen_id: nuevo, acepto: true, foto: FOTO });
  assert.equal(f.status, 201);
  const { rows: [e] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [f.body.evento]);
  assert.deepEqual([e.datos.canal, e.datos.metodo, e.datos.centro, e.datos.version_resumen], ['tablet', 'pin_tablet', 'Entrada', 2]);
  assert.ok(e.datos.evidencia.foto_sha256 && e.datos.hash_resumen);
  assert.equal((await api('GET', `/rh/firmas?semana=${pasado}`, RH)).body.firmas.find((x) => x.empleado.id === juan.id).estado, 'firmada');
  assert.equal((await api('POST', '/kiosco/semana/confirmar', K, { pin: '4826', resumen_id: nuevo, acepto: true })).status, 409, 'una sola vez');

  // Firmada en tablet y luego cambia un registro: la firma se conserva, queda "con cambios" y se ofrece el nuevo resumen.
  await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: juan.id, clase: 'checada', hora: a(13), datos: { tipo: 'entrada', evidencia: {}, banderas: [] } }));
  await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: juan.id, clase: 'checada', hora: a(14), datos: { tipo: 'salida', evidencia: {}, banderas: [] } }));
  assert.equal((await api('GET', `/rh/firmas?semana=${pasado}`, RH)).body.firmas.find((x) => x.empleado.id === juan.id).estado, 'firmada_con_cambios');
  const { rows: [sigue] } = await db.query(`SELECT count(*)::int AS n FROM bitacora WHERE id = $1 AND clase = 'firma'`, [f.body.evento]);
  assert.equal(sigue.n, 1, 'la firma anterior no se borra');
  const otro = (await api('POST', '/rh/firmas/enviar', RH, { semana: pasado, empleado_id: juan.id })).body.enviados[0].resumen_id;
  assert.deepEqual((await api('POST', '/kiosco/pendientes', K, { pin: '4826' })).body.pendientes.map((x) => x.id), [otro]);
});

test('objetar en la tablet y foto según consentimiento', async () => {
  await semanaConRegistros(2, ana.id);
  const [r] = (await api('POST', '/rh/firmas/enviar', RHB, { semana: pasado })).body.enviados;
  assert.equal((await api('POST', '/kiosco/semana/objetar', KB, { pin: '4826', resumen_id: r.resumen_id, motivo: '' })).status, 400);
  const o = await api('POST', '/kiosco/semana/objetar', KB, { pin: '4826', resumen_id: r.resumen_id, motivo: 'Faltan horas extra: el jueves salí 7 p. m.' });
  assert.equal(o.status, 201);
  assert.equal((await api('GET', `/rh/firmas?semana=${pasado}`, RHB)).body.firmas[0].estado, 'objetada');

  await api('PATCH', `/rh/empleados/${ana.id}`, RHB, { sin_evidencia: true });
  assert.equal((await api('POST', '/kiosco/pendientes', KB, { pin: '4826' })).body.empleado.foto, false);
  const [r2] = (await api('POST', '/rh/firmas/enviar', RHB, { semana: pasado, empleado_id: ana.id })).body.enviados;
  const f = await api('POST', '/kiosco/semana/confirmar', KB, { pin: '4826', resumen_id: r2.resumen_id, acepto: true, foto: FOTO });
  assert.equal(f.status, 201);
  const { rows: [e] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [f.body.evento]);
  assert.deepEqual([e.datos.evidencia, e.datos.banderas], [{}, []], 'retiró el consentimiento: sin foto y sin marca');
});
