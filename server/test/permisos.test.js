// Retardo con permiso: RH lo justifica sin cambiar la hora real de la checada.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento, verificarCadena } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from '../src/lib/jornada.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { completarAlta } from './ayuda-identidad.js';

let db, server, base, storage;
const RH = { authorization: '', 'content-type': 'application/json' };
const JSON_ = { 'content-type': 'application/json' };
const ZONA = 'America/Mexico_City';

const api = async (metodo, ruta, headers, body) => {
  const r = await fetch(base + ruta, { method: metodo, headers, body: body ? JSON.stringify(completarAlta(metodo, ruta, body)) : undefined });
  const tipo = r.headers.get('content-type') ?? '';
  return { status: r.status, body: tipo.includes('json') ? await r.json() : await r.text() };
};

// Días pasados de la misma semana no siempre existen (lunes); se usan días de la semana anterior.
const hoy = fechaLocal(new Date(), ZONA);
const lunes = sumarDias(lunesDe(hoy), -7);
const martes = sumarDias(lunes, 1);
const miercoles = sumarDias(lunes, 2);
const en = (fecha, hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(inicioDelDiaLocal(fecha, ZONA).getTime() + (h * 60 + m) * 60000);
};
const checar = (empleado, tipo, hora) => db.transaction((tx) => agregarEvento(tx, {
  empresa_id: 1, empleado_id: empleado, clase: 'checada', hora, datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] },
}));

before(async () => {
  storage = await mkdtemp(path.join(tmpdir(), 'checador-permisos-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: storage, MODO_DEMO: 'true' });
  delete process.env.SIMULAR_ANIO;
  db = await crearDb({ url: '', dir: 'memory' });
  await db.query(`INSERT INTO empresas (nombre) VALUES ('Prueba')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'Rocío RH', correo: 'rh@prueba.mx', contrasena: 'clave-rh-1', rol: 'admin', debeCambiar: false });
  await db.query(`INSERT INTO empleados (empresa_id, numero, nombre, modalidad, hora_entrada) VALUES (1, '1', 'Juan Pérez', 'presencial', '10:00')`);
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const entrada = await api('POST', '/auth/entrar', JSON_, { correo: 'rh@prueba.mx', contrasena: 'clave-rh-1' });
  RH.authorization = `Bearer ${entrada.body.token}`;
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(storage, { recursive: true, force: true });
});

const semana = async () => (await api('GET', `/rh/empleados/1/semana?semana=${lunes}`, RH)).body;

test('justificar un retardo desde el detalle: la hora real se conserva y no cuenta como incidencia', async () => {
  await checar(1, 'entrada', en(martes, '10:59'));
  await checar(1, 'salida', en(martes, '18:00'));

  let s = await semana();
  assert.equal(s.semana.retardos, 1);
  assert.equal(s.jornadas[0].retardo_min, 59);

  const sinMotivo = await api('POST', '/rh/justificaciones', RH, { empleado_id: 1, fecha: martes, motivo: '  ' });
  assert.equal(sinMotivo.status, 400);
  const futuro = await api('POST', '/rh/justificaciones', RH, { empleado_id: 1, fecha: sumarDias(hoy, 1), motivo: 'Permiso' });
  assert.equal(futuro.status, 400);

  const ok = await api('POST', '/rh/justificaciones', RH, { empleado_id: 1, fecha: martes, motivo: 'Cita médica', autorizado_por: 'Gerente' });
  assert.equal(ok.status, 201);
  assert.equal((await api('POST', '/rh/justificaciones', RH, { empleado_id: 1, fecha: martes, motivo: 'Otra vez' })).status, 409);

  s = await semana();
  const j = s.jornadas[0];
  assert.equal(s.semana.retardos, 0, 'ya no cuenta como incidencia');
  assert.equal(s.semana.retardosJustificados, 1);
  assert.equal(j.retardo_min, 59, 'el retardo se sigue viendo');
  assert.equal(j.justificacion.motivo, 'Cita médica');
  assert.equal(j.justificacion.autorizado_por, 'Gerente');
  assert.equal(j.justificacion.registrado_por, 'Rocío RH');
  assert.equal(new Date(j.entrada).getTime(), en(martes, '10:59').getTime(), 'la hora real no cambia');
  assert.equal(j.minutosTrabajados, 7 * 60 + 1, 'cuenta solo lo trabajado');
  assert.equal((await verificarCadena(db, 1)).integra, true);
});

test('al decidir una revisión: justificar conserva la hora y deja el comentario', async () => {
  const ent = await checar(1, 'entrada', en(miercoles, '10:59'));
  await checar(1, 'salida', en(miercoles, '18:00'));
  const sol = await api('POST', '/rh/correcciones', RH, {
    empleado_id: 1, reemplaza: ent.id, tipo: 'entrada', hora: en(miercoles, '09:59').toISOString(), motivo: 'Tenía permiso para llegar tarde', solicitado_por: 'Juan',
  });
  assert.equal(sol.status, 201);

  const ambos = await api('POST', `/rh/correcciones/${sol.body.id}/decidir`, RH, { aprobar: true, justificar: true, comentario: 'x' });
  assert.equal(ambos.status, 400);
  const sinComentario = await api('POST', `/rh/correcciones/${sol.body.id}/decidir`, RH, { aprobar: false, justificar: true });
  assert.equal(sinComentario.status, 400);

  const ok = await api('POST', `/rh/correcciones/${sol.body.id}/decidir`, RH, { aprobar: false, justificar: true, comentario: 'Permiso autorizado por la gerente' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.justificada, true);

  const s = await semana();
  const j = s.jornadas.find((x) => x.fecha === miercoles);
  assert.equal(new Date(j.entrada).getTime(), en(miercoles, '10:59').getTime(), 'no se aplicó la hora propuesta');
  assert.equal(j.justificacion.motivo, 'Permiso autorizado por la gerente');
  assert.equal(s.semana.retardos, 0);

  const c = (await api('GET', '/rh/correcciones', RH)).body.find((x) => x.id === sol.body.id);
  assert.equal(c.estado, 'rechazada');
  assert.equal(c.decision.justificada, true);
  assert.equal(c.decision.comentario, 'Permiso autorizado por la gerente');
});

test('el comentario también se guarda al aprobar o rechazar normal', async () => {
  const ent = await checar(1, 'entrada', en(sumarDias(lunes, 3), '10:20'));
  const sol = await api('POST', '/rh/correcciones', RH, {
    empleado_id: 1, reemplaza: ent.id, tipo: 'entrada', hora: en(sumarDias(lunes, 3), '09:55').toISOString(), motivo: 'Había fila para checar', solicitado_por: 'Juan',
  });
  const ok = await api('POST', `/rh/correcciones/${sol.body.id}/decidir`, RH, { aprobar: true, comentario: '  Se vio en cámara  ' });
  assert.equal(ok.status, 200);
  const c = (await api('GET', '/rh/correcciones', RH)).body.find((x) => x.id === sol.body.id);
  assert.equal(c.decision.comentario, 'Se vio en cámara');
  assert.equal(c.decision.justificada, false);
});
