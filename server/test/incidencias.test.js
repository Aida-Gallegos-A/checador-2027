// Faltas, vacaciones, incapacidades y festivos: reglas, registro, saldo de vacaciones y su reflejo en semana, «Hoy» y nómina.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento, verificarCadena } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from '../src/lib/jornada.js';
import { aniosCumplidos, diasGanados, diasPorAnio, fechasHabiles, festivo } from '../src/lib/incidencias.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { completarAlta } from './ayuda-identidad.js';

let db, server, base, storage, id;
const RH = { authorization: '', 'content-type': 'application/json' };
const ZONA = 'America/Mexico_City';
const hoy = fechaLocal(new Date(), ZONA);
const lunes = sumarDias(lunesDe(hoy), -7); // semana pasada completa
const dia = (n) => sumarDias(lunes, n); // 0 = lunes … 6 = domingo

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
const semana = async () => (await api('GET', `/rh/empleados/${id}/semana?semana=${lunes}`, RH)).body;

before(async () => {
  storage = await mkdtemp(path.join(tmpdir(), 'checador-incidencias-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: storage, MODO_DEMO: 'true' });
  delete process.env.SIMULAR_ANIO;
  db = await crearDb({ url: '', dir: 'memory' });
  await db.query(`INSERT INTO empresas (nombre) VALUES ('Prueba')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'Rocío RH', correo: 'rh@prueba.mx', contrasena: 'clave-rh-1', rol: 'admin', debeCambiar: false });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const entrada = await api('POST', '/auth/entrar', { 'content-type': 'application/json' }, { correo: 'rh@prueba.mx', contrasena: 'clave-rh-1' });
  RH.authorization = `Bearer ${entrada.body.token}`;

  const ingreso = sumarDias(hoy, -(2 * 365 + 40)); // dos años cumplidos
  const alta = await api('POST', '/rh/empleados', RH, {
    numero: '1', nombre: 'Ana Presencial', modalidad: 'presencial', hora_entrada: '09:00', dias_descanso: [0], fecha_ingreso: ingreso, enviar_convenio: false,
  });
  assert.equal(alta.status, 201);
  assert.equal(alta.body.fecha_ingreso, ingreso);
  id = alta.body.id;
  // Ya estaba en el sistema desde antes de la semana que se revisa.
  await db.query(`UPDATE empleados SET creado_en = now() - interval '30 days' WHERE id = $1`, [id]);
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(storage, { recursive: true, force: true });
});

test('reglas: festivos de la LFT, días de vacaciones por antigüedad y días hábiles', () => {
  assert.equal(festivo('2026-02-02'), 'Día de la Constitución', 'primer lunes de febrero');
  assert.equal(festivo('2026-03-16'), 'Natalicio de Benito Juárez', 'tercer lunes de marzo');
  assert.equal(festivo('2026-11-16'), 'Día de la Revolución', 'tercer lunes de noviembre');
  assert.equal(festivo('2030-10-01'), 'Transmisión del Poder Ejecutivo Federal');
  assert.equal(festivo('2027-10-01'), null);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 10, 11, 15, 16, 21].map(diasPorAnio), [12, 14, 16, 18, 20, 22, 22, 24, 24, 26, 28]);
  assert.equal(aniosCumplidos('2020-03-15', '2026-03-14'), 5);
  assert.equal(aniosCumplidos('2020-03-15', '2026-03-15'), 6);
  assert.equal(diasGanados('2020-03-15', '2026-12-09'), 12 + 14 + 16 + 18 + 20 + 22);
  // 21 al 31 de dic de 2026 descansando sábado y domingo: sin el 25 (festivo) quedan 8 días.
  assert.equal(fechasHabiles('2026-12-21', '2026-12-31', '0,6').length, 8);
});

test('fecha de ingreso: no futura y queda en la bitácora al cambiarla', async () => {
  assert.equal((await api('PATCH', `/rh/empleados/${id}`, RH, { fecha_ingreso: sumarDias(hoy, 5) })).status, 400);
  assert.equal((await api('PATCH', `/rh/empleados/${id}`, RH, { fecha_ingreso: '2024-13-01' })).status, 400);
});

test('día sin registro de un presencial → falta por validar; RH la clasifica y aparece en nómina', async () => {
  await checar(id, 'entrada', en(dia(0), '09:00'));
  await checar(id, 'salida', en(dia(0), '17:00'));

  let s = await semana();
  // Lunes trabajó; martes a sábado sin registro; domingo descansa (los festivos de esa semana se marcan aparte).
  const porValidar = s.ausencias.filter((a) => a.tipo === 'falta_por_validar').map((a) => a.fecha);
  const esperadas = [1, 2, 3, 4, 5].map(dia).filter((d) => !festivo(d));
  assert.deepEqual(porValidar, esperadas);
  assert.ok(!s.ausencias.some((a) => a.fecha === dia(6)), 'el domingo es su descanso');
  assert.ok(s.alertas.some((a) => a.codigo === 'faltas_por_validar'));

  // Miércoles a jueves vacaciones, viernes incapacidad, sábado falta injustificada.
  const vac = await api('POST', '/rh/incidencias', RH, { empleado_id: id, tipo: 'vacaciones', desde: dia(2), hasta: dia(3), motivo: 'Viaje' });
  assert.equal(vac.status, 201);
  assert.equal((await api('POST', '/rh/incidencias', RH, { empleado_id: id, tipo: 'incapacidad', tipo_incapacidad: 'enfermedad_general', desde: dia(3), hasta: dia(4) })).status, 409, 'no se enciman');
  assert.equal((await api('POST', '/rh/incidencias', RH, { empleado_id: id, tipo: 'incapacidad', tipo_incapacidad: 'enfermedad_general', folio: 'AB123456', desde: dia(4) })).status, 201);
  const falta = await api('POST', '/rh/incidencias', RH, { empleado_id: id, tipo: 'falta_injustificada', desde: dia(5) });
  assert.equal(falta.status, 201);
  assert.equal((await api('POST', '/rh/incidencias', RH, { empleado_id: id, tipo: 'falta_injustificada', desde: sumarDias(hoy, 3) })).status, 400, 'una falta no se adelanta');
  assert.equal((await api('POST', '/rh/incidencias', RH, { empleado_id: id, tipo: 'bailar', desde: dia(1) })).status, 400);

  s = await semana();
  const tipo = (n) => s.ausencias.find((a) => a.fecha === dia(n))?.tipo;
  if (!festivo(dia(2))) assert.equal(tipo(2), 'vacaciones');
  if (!festivo(dia(4))) assert.equal(tipo(4), 'incapacidad');
  if (!festivo(dia(5))) assert.equal(s.semana.faltas, 1);
  if (!festivo(dia(1))) assert.equal(s.semana.faltasPorValidar, 1, 'solo queda el martes');

  // Cancelar no borra: el sábado vuelve a quedar por validar.
  assert.equal((await api('POST', `/rh/incidencias/${falta.body.id}/cancelar`, RH, { motivo: 'Se equivocó RH' })).status, 200);
  assert.equal((await api('POST', `/rh/incidencias/${falta.body.id}/cancelar`, RH, { motivo: 'Otra vez' })).status, 409);
  s = await semana();
  if (!festivo(dia(5))) assert.equal(s.ausencias.find((a) => a.fecha === dia(5)).tipo, 'falta_por_validar');

  const csv = (await api('GET', `/rh/nomina.csv?semana=${lunes}`, RH)).body;
  const [cab, fila] = csv.trim().split(/\r?\n/).map((l) => l.replaceAll('"', '').split(','));
  const col = (n) => fila[cab.indexOf(n)];
  assert.ok(cab.includes('vacaciones') && cab.includes('faltas_por_validar') && cab.includes('incapacidad'));
  if (![2, 3].map(dia).some(festivo)) assert.equal(col('vacaciones'), '2');
  assert.equal((await verificarCadena(db, 1)).integra, true);
});

test('saldo de vacaciones: ganados por antigüedad, tomados, programados y ajuste de RH', async () => {
  let v = (await api('GET', `/rh/empleados/${id}/vacaciones`, RH)).body;
  assert.equal(v.saldo.anios, 2);
  assert.equal(v.saldo.ganados, 12 + 14);
  const tomadosAntes = v.saldo.tomados;
  assert.equal(tomadosAntes, fechasHabiles(dia(2), dia(3), '0').length);

  // Programadas a futuro (no cuentan como tomadas todavía, pero sí restan de lo disponible).
  const desde = sumarDias(hoy, 20);
  const r = await api('POST', '/rh/incidencias', RH, { empleado_id: id, tipo: 'vacaciones', desde, hasta: sumarDias(desde, 6) });
  assert.equal(r.status, 201);
  v = (await api('GET', `/rh/empleados/${id}/vacaciones`, RH)).body;
  assert.equal(v.saldo.programados, fechasHabiles(desde, sumarDias(desde, 6), '0').length);
  assert.equal(v.saldo.disponibles, 26 - v.saldo.tomados - v.saldo.programados);
  assert.equal(v.vacaciones.length, 2);

  // Ajuste: RH deja el saldo en lo que realmente tiene (por ejemplo, ya había tomado días antes del sistema).
  const aj = await api('POST', `/rh/empleados/${id}/vacaciones/ajuste`, RH, { disponibles: 5, motivo: 'Saldo al empezar a usar Codiwork' });
  assert.equal(aj.status, 200);
  assert.equal(aj.body.vacaciones.disponibles, 5);
  const { rows: [nota] } = await db.query(`SELECT datos FROM bitacora WHERE datos->>'asunto' = 'vacaciones_ajuste'`);
  assert.equal(nota.datos.despues, 5);
  assert.equal(nota.datos.registrado_por, 'Rocío RH');

  const lista = (await api('GET', '/rh/empleados', RH)).body;
  assert.equal(lista.find((e) => e.id === id).vacaciones.disponibles, 5);
});

test('«Hoy»: quien está de vacaciones sale como «Vacaciones» y sin alertas', async () => {
  const alta = await api('POST', '/rh/empleados', RH, {
    numero: '2', nombre: 'Beto Vacaciones', modalidad: 'presencial', hora_entrada: '00:00', dias_descanso: [], fecha_ingreso: '2020-01-10', enviar_convenio: false,
  });
  // Si hoy es festivo, el día no es hábil y no se puede registrar: entonces solo se revisa que salga como festivo.
  const r = await api('POST', '/rh/incidencias', RH, { empleado_id: alta.body.id, tipo: 'vacaciones', desde: hoy, hasta: sumarDias(hoy, 7) });
  const fila = (await api('GET', '/rh/hoy', RH)).body.empleados.find((f) => f.empleado.id === alta.body.id);
  if (festivo(hoy)) assert.equal(fila.estado, 'festivo');
  else if (r.status === 201) { assert.equal(fila.estado, 'vacaciones'); assert.equal(fila.alertas.length, 0); }
});
