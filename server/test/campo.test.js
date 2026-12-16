// Trabajo en campo: GPS y sitios, sin conexión, visitas y rondines, consentimiento y aislamiento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { verificarCadena } from '../src/lib/cadena.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { distanciaM, evaluarUbicacion, horaDeEnvio, normalizarGps } from '../src/lib/campo.js';
import { completarAlta } from './ayuda-identidad.js';

let db, server, base, storage, RH, RHB, YO, pedro, sitio, sitio2, sitioB;
const J = { 'content-type': 'application/json' };
const FOTO = 'data:image/jpeg;base64,' + Buffer.from('selfie').toString('base64');
const EN_SITIO = { lat: 19.4326, lng: -99.1332, precision_m: 10 };
const LEJOS = { lat: 19.36, lng: -99.18, precision_m: 10 };

const api = async (metodo, ruta, headers, body) => {
  const r = await fetch(base + ruta, { method: metodo, headers, body: body ? JSON.stringify(completarAlta(metodo, ruta, body)) : undefined });
  const tipo = r.headers.get('content-type') ?? '';
  return { status: r.status, body: tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const entrar = async (correo) => ({ ...J, authorization: `Bearer ${(await api('POST', '/auth/entrar', J, { correo, contrasena: 'clave-larga-1' })).body.token}` });
const reg = (extra) => ({ id_cliente: randomUUID(), hora_dispositivo: new Date().toISOString(), ...extra });

before(async () => {
  storage = await mkdtemp(path.join(tmpdir(), 'campo-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: storage, MODO_DEMO: 'true' });
  db = await crearDb({ url: '', dir: 'memory' });
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [n]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `RH ${n}`, correo: `rh@${n}.mx`, contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  }
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  RH = await entrar('rh@a.mx');
  RHB = await entrar('rh@b.mx');
  pedro = (await api('POST', '/rh/empleados', RH, { numero: '1', nombre: 'Pedro Ruiz', modalidad: 'campo', telefono: '5511110000' })).body;
  const sol = await api('POST', '/yo/activar/solicitar', J, { telefono: '5511110000' });
  const act = await api('POST', '/yo/activar/confirmar', J, { telefono: '5511110000', codigo: sol.body.codigo_demo });
  YO = { ...J, 'x-dispositivo-token': act.body.token };
});

after(async () => { server?.close(); await db?.close(); await rm(storage, { recursive: true, force: true }); });

test('ubicación: rangos, distancia, radio y precisión', () => {
  assert.equal(normalizarGps({ lat: 91, lng: 0, precision_m: 1 }), null);
  assert.equal(normalizarGps({ lat: '19', lng: 0, precision_m: 1 }), null);
  assert.ok(Math.abs(distanciaM({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }) - 111195) < 5);
  const s = [{ id: 1, nombre: 'S', lat: 19.4326, lng: -99.1332, radio_m: 150 }];
  assert.deepEqual(evaluarUbicacion(EN_SITIO, s, true).banderas, []);
  assert.deepEqual(evaluarUbicacion(LEJOS, s, true).banderas, ['fuera_de_zona']);
  assert.deepEqual(evaluarUbicacion(LEJOS, s, false).banderas, [], 'sin sitio asignado no se marca');
  assert.deepEqual(evaluarUbicacion(null, s, true).banderas, ['sin_ubicacion']);
  assert.deepEqual(evaluarUbicacion({ ...EN_SITIO, precision_m: 500 }, s, true).banderas, ['gps_impreciso']);
});

test('hora sin conexión: corrige el desfase y rechaza futuras, incoherentes o viejas', () => {
  const ahora = new Date('2027-01-05T18:00:00Z');
  const r = horaDeEnvio({ sin_conexion: true, hora_dispositivo: '2027-01-05T17:00:00Z', enviado_en: '2027-01-05T19:00:00Z' }, ahora);
  assert.equal(r.hora.toISOString(), '2027-01-05T16:00:00.000Z', 'el reloj iba 1 h adelantado');
  assert.deepEqual(r.banderas, ['sin_conexion', 'hora_dispositivo_no_cuadra']);
  assert.ok(horaDeEnvio({ sin_conexion: true, hora_dispositivo: '2027-01-05T19:00:00Z', enviado_en: '2027-01-05T18:00:00Z' }, ahora).error);
  assert.ok(horaDeEnvio({ sin_conexion: true, hora_dispositivo: '2026-12-20T10:00:00Z', enviado_en: '2027-01-05T18:00:00Z' }, ahora).error);
  assert.equal(horaDeEnvio({ hora_dispositivo: '2020-01-01T00:00:00Z' }, ahora).hora, undefined, 'en línea manda el servidor');
});

test('sitios: alta, asignación y aislamiento entre empresas', async () => {
  assert.equal((await api('POST', '/rh/sitios', RH, { nombre: 'X', lat: '', lng: 2 })).status, 400);
  assert.equal((await api('POST', '/rh/sitios', RH, { nombre: 'X', lat: 1, lng: 2, radio_m: 5 })).status, 400);
  sitio = (await api('POST', '/rh/sitios', RH, { nombre: 'Bodega', lat: EN_SITIO.lat, lng: EN_SITIO.lng })).body;
  sitio2 = (await api('POST', '/rh/sitios', RH, { nombre: 'Cliente Sur', lat: LEJOS.lat, lng: LEJOS.lng })).body;
  sitioB = (await api('POST', '/rh/sitios', RHB, { nombre: 'De B', lat: 1, lng: 1 })).body;
  assert.equal((await api('PUT', `/rh/sitios/${sitio.id}/empleados`, RH, { empleado_ids: [pedro.id] })).status, 200);
  assert.equal((await api('PUT', `/rh/sitios/${sitioB.id}/empleados`, RHB, { empleado_ids: [pedro.id] })).status, 400, 'no puede asignar gente de otra empresa');
  assert.equal((await api('PATCH', `/rh/sitios/${sitio.id}`, RHB, { radio_m: 5000 })).status, 404);
  assert.equal((await api('GET', '/rh/sitios', RHB)).body.length, 1);
});

test('sin convenio de campo firmado se registra la hora pero no selfie ni ubicación', async () => {
  const r = await api('POST', '/yo/checar', YO, reg({ tipo: 'entrada', foto: FOTO, gps: EN_SITIO }));
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.banderas, ['sin_convenio']);
  const { rows: [e] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [r.body.id]);
  assert.equal(e.datos.evidencia.gps, undefined);
  assert.equal(e.datos.evidencia.foto_sha256, undefined);
  assert.equal((await api('GET', '/rh/campo', RH)).body.sin_convenio[0].id, pedro.id);
  const c = pedro.convenio;
  assert.equal((await api('POST', `/convenios/${c.convenio_id}/firmar`, J, { codigo: c.codigo_demo, acepto: true })).status, 201);
  assert.equal((await api('GET', '/rh/campo', RH)).body.sin_convenio.length, 0);
});

test('checada con selfie y GPS: en sitio, lejos y sin ubicación; nunca se bloquea', async () => {
  const salida = await api('POST', '/yo/checar', YO, reg({ tipo: 'salida', foto: FOTO, gps: EN_SITIO }));
  assert.equal(salida.status, 201);
  assert.deepEqual(salida.body.banderas, []);
  assert.equal(salida.body.sitio.nombre, 'Bodega');
  const lejos = await api('POST', '/yo/checar', YO, reg({ tipo: 'entrada', foto: FOTO, gps: LEJOS }));
  assert.deepEqual(lejos.body.banderas, ['fuera_de_zona']);
  const pausa = await api('POST', '/yo/checar', YO, reg({ tipo: 'salida_comida', foto: FOTO, gps: LEJOS }));
  assert.deepEqual(pausa.body.banderas, [], 'la comida no se marca');
  const { rows: [pz] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [pausa.body.id]);
  assert.equal(pz.datos.evidencia.gps, undefined, 'en la comida nunca se guarda ubicación');
  assert.equal(pz.datos.evidencia.foto_sha256, undefined);
  assert.equal(pz.datos.evidencia.sitio, undefined);
  const nada = await api('POST', '/yo/checar', YO, reg({ tipo: 'salida' }));
  assert.deepEqual(nada.body.banderas, ['sin_foto', 'sin_ubicacion']);
  assert.equal((await api('POST', '/yo/checar', YO, { tipo: 'salida' })).status, 400, 'sin identificador');

  const foto = await api('GET', `/rh/fotos/${salida.body.id}`, RH);
  assert.equal(foto.status, 200);
  assert.equal(foto.body.toString(), 'selfie');
  assert.equal((await api('GET', `/rh/fotos/${salida.body.id}`, RHB)).status, 404, 'otra empresa no ve la foto');
});

test('reenviar el mismo registro no lo duplica, ni en paralelo', async () => {
  const cuerpo = reg({ tipo: 'regreso_comida', foto: FOTO, gps: EN_SITIO });
  const rs = await Promise.all([1, 2, 3].map(() => api('POST', '/yo/checar', YO, cuerpo)));
  assert.deepEqual(rs.map((r) => r.status), [201, 201, 201]);
  assert.equal(new Set(rs.map((r) => r.body.id)).size, 1);
  assert.equal((await api('POST', '/yo/visita', YO, { ...cuerpo, accion: 'llegada', lugar: 'X' })).status, 409);
});

test('sin conexión: cuenta la hora del teléfono, marcada; la secuencia se revisa en su momento', async () => {
  const hace = (min) => new Date(Date.now() - min * 60000).toISOString();
  const r = await api('POST', '/yo/checar', YO, reg({ tipo: 'entrada', foto: FOTO, gps: EN_SITIO, sin_conexion: true, hora_dispositivo: hace(60 * 50), enviado_en: new Date().toISOString() }));
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.banderas, ['sin_conexion'], 'hace 50 h no había nada antes: la entrada es correcta');
  assert.ok(Math.abs(Date.parse(r.body.hora) - Date.parse(hace(60 * 50))) < 5000);
  const viejo = await api('POST', '/yo/checar', YO, reg({ tipo: 'entrada', sin_conexion: true, hora_dispositivo: hace(60 * 24 * 8), enviado_en: new Date().toISOString() }));
  assert.equal(viejo.status, 400);
});

test('visitas y rondines: llegada, salida, QR y aislamiento', async () => {
  assert.equal((await api('POST', '/yo/visita', YO, reg({ accion: 'llegada', gps: LEJOS }))).status, 400, 'falta el lugar');
  assert.equal((await api('POST', '/yo/visita', YO, reg({ accion: 'llegada', sitio_id: sitioB.id, gps: LEJOS }))).status, 404);
  const lleg = await api('POST', '/yo/visita', YO, reg({ accion: 'llegada', sitio_id: sitio2.id, nota: 'Entrega', gps: LEJOS }));
  assert.deepEqual(lleg.body.banderas, []);
  assert.equal((await api('GET', '/yo', YO)).body.campo.visita.lugar, 'Cliente Sur');
  await api('POST', '/yo/visita', YO, reg({ accion: 'salida', sitio_id: sitio2.id, gps: LEJOS }));
  assert.equal((await api('GET', '/yo', YO)).body.campo.visita, null);

  const punto = (await api('POST', `/rh/sitios/${sitio.id}/puntos`, RH, { nombre: 'Andén' })).body;
  assert.equal((await api('POST', `/rh/sitios/${sitio.id}/puntos`, RHB, { nombre: 'X' })).status, 404);
  const pase = await api('POST', '/yo/visita', YO, reg({ accion: 'punto', punto: punto.codigo, gps: EN_SITIO }));
  assert.equal(pase.body.punto, 'Andén');
  assert.deepEqual((await api('POST', '/yo/visita', YO, reg({ accion: 'punto', punto: punto.codigo, gps: LEJOS }))).body.banderas, ['fuera_de_zona'], 'QR fotografiado desde otro lado');
  const puntoB = (await api('POST', `/rh/sitios/${sitioB.id}/puntos`, RHB, { nombre: 'B' })).body;
  assert.equal((await api('POST', '/yo/visita', YO, reg({ accion: 'punto', punto: puntoB.codigo, gps: EN_SITIO }))).status, 404);
  assert.equal((await api('GET', '/rh/campo', RH)).body.rondas[0].pases, 2);
  assert.equal((await api('PATCH', `/rh/puntos/${punto.id}`, RH, { activo: false })).status, 200);
  assert.equal((await api('POST', '/yo/visita', YO, reg({ accion: 'punto', punto: punto.codigo }))).status, 404);
  assert.equal((await api('GET', '/rh/campo', RHB)).body.registros.length, 0);

  const pdf = await api('GET', `/rh/expediente.pdf?empleado_id=${pedro.id}&desde=2026-01-01&hasta=${new Date().toISOString().slice(0, 10)}`, RH);
  assert.equal(pdf.status, 200);
});

test('cambiar de modalidad: otra firma no cubre GPS; a distancia nunca se guarda ubicación', async () => {
  await api('PATCH', `/rh/empleados/${pedro.id}`, RH, { modalidad: 'hibrido' });
  const casa = await api('POST', '/yo/checar', YO, { tipo: 'entrada', lugar: 'casa', foto: FOTO, gps: EN_SITIO });
  const { rows: [e] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [casa.body.id]);
  assert.equal(e.datos.evidencia.gps, undefined);
  assert.equal(e.datos.evidencia.foto_sha256, undefined);
  assert.equal((await api('POST', '/yo/visita', YO, reg({ accion: 'llegada', lugar: 'X' }))).status, 403);

  const luz = (await api('POST', '/rh/empleados', RH, { numero: '2', nombre: 'Luz', modalidad: 'presencial', telefono: '5522220000' })).body;
  await api('POST', `/convenios/${luz.convenio.convenio_id}/firmar`, J, { codigo: luz.convenio.codigo_demo, acepto: true });
  await api('PATCH', `/rh/empleados/${luz.id}`, RH, { modalidad: 'campo' });
  assert.ok((await api('GET', '/rh/campo', RH)).body.sin_convenio.some((x) => x.id === luz.id));
  assert.equal((await api('POST', '/rh/convenios/enviar', RH, { empleado_ids: [luz.id] })).body.enviados.length, 1, 'se le puede pedir firmar el de campo');
});

test('avisos de privacidad: los de su empresa y solo con dispositivo o kiosco válido', async () => {
  await db.query(`UPDATE empresas SET nombre = 'Empresa A', domicilio = 'Calle 1', correo_privacidad = 'p@a.mx' WHERE id = 1`);
  const a = await api('GET', '/yo/aviso', YO);
  assert.match(a.body.texto, /Empresa A, con domicilio en Calle 1/);
  assert.match(a.body.texto, /p@a\.mx/);
  assert.equal((await api('GET', '/yo/aviso', J)).status, 401);
  assert.equal((await api('GET', '/kiosco/aviso', J)).status, 401);
  const k = await api('POST', '/rh/centros', RH, { nombre: 'Puerta' });
  const kt = { 'x-kiosco-token': k.body.token };
  assert.match((await api('GET', '/kiosco/aviso', kt)).body.texto, /Empresa A.*fotografía del rostro/s);
  assert.equal((await api('GET', '/kiosco/info', kt)).body.domicilio, 'Calle 1');
});

test('la cadena sigue íntegra', async () => {
  const v = await verificarCadena(db, 1);
  assert.deepEqual(v.problemas, []);
});
