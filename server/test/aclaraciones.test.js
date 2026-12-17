// Aclaraciones (lineamientos de la STPS): plazo de al menos 15 días configurable solo hacia arriba, «Mis registros»
// en la tablet con PIN y NIP (y bloqueo por NIP incorrectos), y antigüedad de las aclaraciones pendientes para RH.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, sumarDias } from '../src/lib/jornada.js';
import { diasHabilesEntre } from '../src/lib/incidencias.js';
import { conAntiguedad, diasAclaracion, errorDiasAclaracion } from '../src/cumplimiento.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const Z = 'America/Mexico_City';
const NIP = '204857';
let db, server, base, dir, RH, RHB, K, KB, juan, ana, pedro, registro;
const hoy = () => fechaLocal(new Date(), Z);
const hace = (n) => sumarDias(hoy(), -n);
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: 'clave-larga-1' })).body.token });
const checada = async (empresaId, empleadoId, fecha, hhmm, tipo = 'entrada') => (await db.transaction((tx) => agregarEvento(tx, {
  empresa_id: empresaId, empleado_id: empleadoId, clase: 'checada',
  hora: new Date(inicioDelDiaLocal(fecha, Z).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000),
  datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] },
}))).id;
const notas = async (empleadoId, asunto) => (await db.query(`SELECT datos FROM bitacora WHERE empleado_id = $1 AND datos->>'asunto' = $2 ORDER BY id`, [empleadoId, asunto])).rows.map((r) => r.datos);

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'aclaraciones-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true' });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [n]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `RH ${n}`, correo: `${n}@x.mx`, contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  }
  RH = await entrar('A@x.mx');
  RHB = await entrar('B@x.mx');
  K = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RH, { nombre: 'Entrada' })).body.token };
  KB = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RHB, { nombre: 'Puerta B' })).body.token };
  const alta = (h, numero, nombre, pin) => api('POST', '/rh/empleados', h, { numero, nombre, modalidad: 'presencial', pin, enviar_convenio: false });
  juan = (await alta(RH, '1', 'Juan Aclara', '4826')).body;
  pedro = (await alta(RH, '2', 'Pedro Otro', '7391')).body;
  ana = (await alta(RHB, '1', 'Ana B', '4826')).body; // mismo PIN en otra empresa
  assert.equal((await api('POST', '/kiosco/nip', K, { pin: '4826', nip: NIP })).status, 201);
  registro = {
    hace3: await checada(1, juan.id, hace(3), '09:00'),
    hace12: await checada(1, juan.id, hace(12), '09:10'),
    hace20: await checada(1, juan.id, hace(20), '09:20'),
    dePedro: await checada(1, pedro.id, hace(2), '08:00'),
  };
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('reglas: plazo de 15 a 60 días y días hábiles sin fines de semana ni festivos', () => {
  assert.equal(diasAclaracion({}), 15);
  assert.equal(diasAclaracion({ dias_aclaracion: 7 }), 15, 'nunca menos de 15');
  assert.equal(diasAclaracion({ dias_aclaracion: 30 }), 30);
  assert.equal(errorDiasAclaracion(15), null);
  assert.ok(errorDiasAclaracion(14));
  assert.ok(errorDiasAclaracion(61));
  assert.ok(errorDiasAclaracion(20.5));
  assert.equal(diasHabilesEntre('2026-12-11', '2026-12-18'), 5, 'de viernes a viernes');
  assert.equal(diasHabilesEntre('2026-12-24', '2026-12-28'), 1, 'el 25 es festivo y el 26 y 27 fin de semana');
  assert.equal(diasHabilesEntre('2026-12-16', '2026-12-16'), 0);
  const vieja = conAntiguedad({ estado: 'pendiente', solicitada_en: '2026-12-01T18:00:00Z' }, Z, '2026-12-10');
  assert.deepEqual([vieja.dias_habiles, vieja.atrasada], [7, true]);
  const reciente = conAntiguedad({ estado: 'pendiente', solicitada_en: '2026-12-07T18:00:00Z' }, Z, '2026-12-10');
  assert.deepEqual([reciente.dias_habiles, reciente.atrasada], [3, false]);
  assert.equal(conAntiguedad({ estado: 'aprobada', solicitada_en: '2026-12-01T18:00:00Z' }, Z, '2026-12-10').dias_habiles, undefined);
});

test('la empresa puede ampliar el plazo, nunca dejarlo en menos de 15; queda en la bitácora', async () => {
  assert.equal((await api('GET', '/rh/empresa', RH)).body.dias_aclaracion, 15);
  assert.equal((await api('PATCH', '/rh/empresa', RH, { dias_aclaracion: 10 })).status, 400);
  assert.equal((await api('PATCH', '/rh/empresa', RH, { dias_aclaracion: 61 })).status, 400);
  assert.equal((await api('PATCH', '/rh/empresa', RH, { dias_aclaracion: 30 })).status, 200);
  assert.equal((await api('GET', '/rh/empresa', RH)).body.dias_aclaracion, 30);
  assert.equal((await api('GET', '/rh/empresa', RHB)).body.dias_aclaracion, 15, 'la otra empresa no cambia');
  const { rows: [c] } = await db.query(`SELECT datos FROM bitacora WHERE empresa_id = 1 AND datos->>'asunto' = 'cambio_empresa' ORDER BY id DESC LIMIT 1`);
  assert.deepEqual(c.datos.cambios.dias_aclaracion, { antes: 15, despues: 30 });
  assert.equal((await api('PATCH', '/rh/empresa', RH, { dias_aclaracion: 15 })).status, 200);
});

test('Mis registros en la tablet: PIN y NIP, solo lo propio y solo los días del plazo', async () => {
  assert.equal((await api('POST', '/kiosco/mis-registros', K, { pin: '4826' })).status, 403, 'sin NIP no');
  assert.equal((await api('POST', '/kiosco/mis-registros', K, { pin: '0000', nip: NIP })).status, 404, 'PIN equivocado');
  const r = await api('POST', '/kiosco/mis-registros', K, { pin: '4826', nip: NIP });
  assert.equal(r.status, 200);
  assert.equal(r.body.empleado.nombre, 'Juan Aclara');
  assert.equal(r.body.dias, 15);
  const ids = r.body.registros.map((x) => x.id);
  assert.ok(ids.includes(registro.hace3) && ids.includes(registro.hace12));
  assert.ok(!ids.includes(registro.hace20), 'fuera del plazo');
  assert.ok(!ids.includes(registro.dePedro), 'nada de otros trabajadores');
  assert.equal((await notas(juan.id, 'registros_consultados')).length, 1, 'queda constancia de la consulta');
  // El mismo PIN en la tablet de otra empresa es otra persona: ahí no hay NIP ni datos de Juan.
  const otra = await api('POST', '/kiosco/mis-registros', KB, { pin: '4826', nip: NIP });
  assert.equal(otra.status, 409);
  assert.equal(otra.body.sin_nip, true);
});

test('aclaración desde la tablet: dentro del plazo, de lo propio, con su categoría; RH la ve con su antigüedad', async () => {
  const pedir = (b) => api('POST', '/kiosco/mis-registros/aclaracion', K, { pin: '4826', nip: NIP, hora_local: '09:00', motivo: 'Llegué antes', ...b });
  const corr = await pedir({ reemplaza: registro.hace12 });
  assert.equal(corr.status, 201);
  const falta = await pedir({ tipo: 'salida', fecha: hace(14), hora_local: '18:00', motivo: 'Olvidé checar' });
  assert.equal(falta.status, 201);
  assert.equal((await pedir({ tipo: 'salida', fecha: hace(16), hora_local: '18:00' })).status, 400, 'fuera de los 15 días');
  assert.equal((await pedir({ reemplaza: registro.hace20 })).status, 400, 'registro fuera del plazo');
  assert.equal((await pedir({ reemplaza: registro.dePedro })).status, 404, 'no puede tocar lo de otro');
  assert.equal((await api('POST', '/kiosco/mis-registros/aclaracion', K, { pin: '4826', nip: '999999', reemplaza: registro.hace3, hora_local: '09:00', motivo: 'x' })).status, 403);

  const lista = (await api('GET', '/rh/correcciones?estado=pendiente', RH)).body;
  const c1 = lista.find((c) => c.id === corr.body.id);
  const c2 = lista.find((c) => c.id === falta.body.id);
  assert.deepEqual([c1.categoria, c1.origen, c1.dias_habiles, c1.atrasada], ['correccion', 'kiosco', 0, false]);
  assert.match(c1.solicitado_por, /Mis registros en la tablet Entrada/);
  assert.equal(c2.categoria, 'olvido');
  assert.ok(!(await api('GET', '/rh/correcciones', RHB)).body.some((c) => c.id === corr.body.id), 'otra empresa no la ve');

  // Con el plazo ampliado a 30 días, el registro de hace 20 ya se puede aclarar.
  await api('PATCH', '/rh/empresa', RH, { dias_aclaracion: 30 });
  assert.equal((await pedir({ reemplaza: registro.hace20 })).status, 201);
  assert.ok((await api('POST', '/kiosco/mis-registros', K, { pin: '4826', nip: NIP })).body.registros.some((x) => x.id === registro.hace20));
  await api('PATCH', '/rh/empresa', RH, { dias_aclaracion: 15 });
});

test('5 NIP incorrectos en la tablet bloquean 15 minutos y queda en la bitácora', async () => {
  for (let i = 0; i < 4; i++) {
    const r = await api('POST', '/kiosco/mis-registros', K, { pin: '4826', nip: '111222' });
    assert.equal(r.status, 403);
    assert.equal(r.body.intentos_restantes, 4 - i);
  }
  assert.equal((await api('POST', '/kiosco/mis-registros', K, { pin: '4826', nip: '111222' })).status, 429);
  assert.equal((await api('POST', '/kiosco/mis-registros', K, { pin: '4826', nip: NIP })).status, 429, 'bloqueado aunque ahora acierte');
  const [b] = await notas(juan.id, 'nip_bloqueado');
  assert.deepEqual([b.canal, b.minutos, b.centro], ['tablet', 15, 'Entrada']);
  // Checar sigue funcionando: el bloqueo es solo de «Mis registros».
  assert.equal((await api('POST', '/kiosco/identificar', K, { pin: '4826' })).status, 200);
  await db.query(`UPDATE empleados SET nip_bloqueado_tablet_hasta = NULL WHERE id = $1`, [juan.id]);
  assert.equal((await api('POST', '/kiosco/mis-registros', K, { pin: '4826', nip: NIP })).status, 200);
});
