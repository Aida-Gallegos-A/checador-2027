// Prenómina para el contador: días a pagar, incidencias, días especiales trabajados y lo que falta revisar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from '../src/lib/jornada.js';
import { festivo } from '../src/lib/incidencias.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { completarAlta } from './ayuda-identidad.js';

let db, server, base, storage, id;
const RH = { authorization: '', 'content-type': 'application/json' };
const ZONA = 'America/Mexico_City';
const hoy = fechaLocal(new Date(), ZONA);
const lunes = sumarDias(lunesDe(hoy), -7); // semana pasada completa
const dia = (n) => sumarDias(lunes, n); // 0 = lunes … 6 = domingo
const hayFestivo = [0, 1, 2, 3, 4, 5, 6].map(dia).some(festivo);

const api = async (metodo, ruta, body) => {
  const r = await fetch(base + ruta, { method: metodo, headers: RH, body: body ? JSON.stringify(completarAlta(metodo, ruta, body)) : undefined });
  return { status: r.status, body: await r.json() };
};
const en = (fecha, hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(inicioDelDiaLocal(fecha, ZONA).getTime() + (h * 60 + m) * 60000);
};
const checar = (tipo, hora) => db.transaction((tx) => agregarEvento(tx, {
  empresa_id: 1, empleado_id: id, clase: 'checada', hora, datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] },
}));

before(async () => {
  storage = await mkdtemp(path.join(tmpdir(), 'checador-prenomina-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: storage, MODO_DEMO: 'true' });
  delete process.env.SIMULAR_ANIO;
  db = await crearDb({ url: '', dir: 'memory' });
  await db.query(`INSERT INTO empresas (nombre) VALUES ('Prueba')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'Rocío RH', correo: 'rh@prueba.mx', contrasena: 'clave-rh-1', rol: 'admin', debeCambiar: false });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const entrada = await fetch(`${base}/auth/entrar`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ correo: 'rh@prueba.mx', contrasena: 'clave-rh-1' }),
  });
  RH.authorization = `Bearer ${(await entrada.json()).token}`;
  const alta = await api('POST', '/rh/empleados', {
    numero: '7', nombre: 'Beto Almacén', modalidad: 'presencial', hora_entrada: '09:00', dias_descanso: [0],
    fecha_ingreso: sumarDias(hoy, -400), enviar_convenio: false,
  });
  id = alta.body.id;
  await db.query(`UPDATE empleados SET creado_en = now() - interval '30 days' WHERE id = $1`, [id]);
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(storage, { recursive: true, force: true });
});

test('periodo inválido → 400', async () => {
  assert.equal((await api('GET', '/rh/prenomina')).status, 400);
  assert.equal((await api('GET', `/rh/prenomina?desde=${dia(6)}&hasta=${dia(0)}`)).status, 400, 'al revés');
  assert.equal((await api('GET', `/rh/prenomina?desde=2026-02-30&hasta=2026-03-02`)).status, 400, 'fecha que no existe');
  assert.equal((await api('GET', `/rh/prenomina?desde=2026-01-01&hasta=2026-04-01`)).status, 400, 'más de 62 días');
});

test('semana con trabajo, incidencias y domingo trabajado', async () => {
  await checar('entrada', en(dia(0), '09:20')); // lunes con retardo
  await checar('salida', en(dia(0), '17:00'));
  await checar('entrada', en(dia(6), '09:00')); // domingo: su descanso
  await checar('salida', en(dia(6), '13:00'));
  assert.equal((await api('POST', '/rh/incidencias', { empleado_id: id, tipo: 'vacaciones', desde: dia(1), hasta: dia(1), motivo: 'Trámite' })).status, 201);
  assert.equal((await api('POST', '/rh/incidencias', { empleado_id: id, tipo: 'falta_injustificada', desde: dia(2) })).status, 201);
  assert.equal((await api('POST', '/rh/incidencias', { empleado_id: id, tipo: 'permiso_sin_goce', desde: dia(3) })).status, 201);

  const r = await api('GET', `/rh/prenomina?desde=${dia(0)}&hasta=${dia(6)}`);
  assert.equal(r.status, 200);
  const p = r.body;
  assert.equal(p.dias, 7);
  assert.deepEqual(p.semanas_horas_extra, [{ desde: dia(0), hasta: dia(6) }]);
  const e = p.empleados.find((x) => x.numero === '7');
  assert.equal(e.dias_periodo, 7);
  assert.equal(e.dias_trabajados, 2);
  assert.equal(e.horas_trabajadas, 11.67, 'lunes 9:20 a 17:00 (7 h 40) + domingo 4 h');
  assert.equal(e.domingos_trabajados, 1);
  assert.equal(e.descansos_trabajados, 1);
  assert.equal(e.retardos, 1);
  assert.equal(e.minutos_retardo, 20);
  if (!hayFestivo) {
    assert.equal(e.vacaciones, 1);
    assert.equal(e.faltas_injustificadas, 1);
    assert.equal(e.permisos_sin_goce, 1);
    assert.equal(e.dias_a_pagar, 5, '7 días menos la falta y el permiso sin goce');
    assert.equal(e.faltas_por_validar, 2, 'viernes y sábado sin registro');
    assert.equal(p.por_revisar.filter((x) => x.asunto.startsWith('Día sin registro')).length, 2);
  }
  assert.ok(p.por_revisar.some((x) => x.asunto.startsWith('Semana sin firma')), 'la semana terminó y no se firmó');

  const tipos = p.movimientos.map((m) => m.tipo);
  assert.ok(tipos.includes('Domingo trabajado'));
  assert.ok(tipos.includes('Trabajó en su día de descanso'));
  assert.ok(tipos.includes('Retardo'));
  if (!hayFestivo) {
    const vac = p.movimientos.find((m) => m.tipo === 'Vacaciones');
    assert.equal(vac.goce, 'Sí');
    assert.equal(vac.detalle, 'Trámite');
    assert.equal(p.movimientos.find((m) => m.tipo === 'Falta injustificada').goce, 'No');
  }
  const fechas = p.movimientos.filter((m) => m.numero === '7').map((m) => m.fecha);
  assert.deepEqual(fechas, [...fechas].sort(), 'en orden de fecha');
});

test('quincena que corta una semana: días exactos, horas extra solo de semanas que cierran dentro', async () => {
  // Del miércoles al domingo siguiente: la semana pasada cierra dentro; la actual quizá no.
  const r = await api('GET', `/rh/prenomina?desde=${dia(2)}&hasta=${dia(6)}`);
  const e = r.body.empleados.find((x) => x.numero === '7');
  assert.equal(e.dias_periodo, 5);
  assert.equal(e.dias_trabajados, 1, 'solo el domingo cae en el periodo');
  assert.equal(e.retardos, 0, 'el retardo del lunes queda fuera');
  assert.equal(r.body.semanas_horas_extra.length, 1);
});

test('ingreso a mitad del periodo: solo cuenta desde su ingreso', async () => {
  await api('PATCH', `/rh/empleados/${id}`, { fecha_ingreso: dia(3) });
  const e = (await api('GET', `/rh/prenomina?desde=${dia(0)}&hasta=${dia(6)}`)).body.empleados.find((x) => x.numero === '7');
  assert.equal(e.dias_periodo, 4);
});
