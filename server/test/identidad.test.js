// Lineamientos de la STPS (DOF 16-dic-2026), fase 1: datos obligatorios del registro.
// CURP y puesto del trabajador, RFC o registro patronal de la empresa y de cada centro, su historial en la bitácora,
// el aviso de faltantes para RH y el aislamiento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { verificarCadena } from '../src/lib/cadena.js';
import { digitoCurp, errorCurp, normalizarCurp, normalizarRegistroPatronal } from '../src/lib/identidad.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { hashToken, indicePin } from '../src/lib/seguridad.js';
import { curpPrueba } from './ayuda-identidad.js';

let db, server, base, storage;
const J = { 'content-type': 'application/json' };
const RH = { ...J };
const RHB = { ...J };
const api = async (m, p, h, b) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined });
  const t = r.headers.get('content-type') ?? '';
  return { status: r.status, body: t.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const notas = async (empresa, asunto) => (await db.query(
  `SELECT empleado_id, datos FROM bitacora WHERE empresa_id = $1 AND clase = 'nota' AND datos->>'asunto' = $2 ORDER BY id`, [empresa, asunto],
)).rows;
const alta = (H, datos) => api('POST', '/rh/empleados', H, { modalidad: 'presencial', enviar_convenio: false, ...datos });

before(async () => {
  storage = await mkdtemp(path.join(tmpdir(), 'checador-identidad-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: storage });
  db = await crearDb({ url: '', dir: 'memory' });
  await db.query(`INSERT INTO empresas (nombre, rfc) VALUES ('Empresa A', 'AAA200101AB1'), ('Empresa B', NULL)`);
  await db.query(`INSERT INTO centros (empresa_id, nombre) VALUES (1, 'Planta A'), (2, 'Planta B')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'Rocío RH', correo: 'rh@a.mx', contrasena: 'clave-rh-1', rol: 'admin', debeCambiar: false });
  await crearUsuario(db, { empresaId: 2, nombre: 'Beto RH', correo: 'rh@b.mx', contrasena: 'clave-rh-2', rol: 'admin', debeCambiar: false });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  RH.authorization = `Bearer ${(await api('POST', '/auth/entrar', J, { correo: 'rh@a.mx', contrasena: 'clave-rh-1' })).body.token}`;
  RHB.authorization = `Bearer ${(await api('POST', '/auth/entrar', J, { correo: 'rh@b.mx', contrasena: 'clave-rh-2' })).body.token}`;
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(storage, { recursive: true, force: true });
});

test('CURP: formato, fecha, entidad y dígito verificador', () => {
  assert.equal(errorCurp('HEGG560427MVZRRL04'), null, 'ejemplo oficial de RENAPO');
  assert.equal(normalizarCurp(' hegg-560427 mvzrrl04 '), 'HEGG560427MVZRRL04');
  assert.equal(normalizarCurp('   '), null);
  assert.match(errorCurp('HEGG560427MVZRRL0'), /18 caracteres/);
  assert.match(errorCurp('HEGG560427MVZRRL05'), /último dígito/);
  assert.match(errorCurp('HEGG561327MVZRRL04'), /fecha/);
  assert.match(errorCurp('HEGG560427MXXRRL04'), /entidad/);
  assert.match(errorCurp('HEGG560427QVZRRL04'), /formato/, 'el sexo es H, M o X');
  assert.match(errorCurp('1EGG560427MVZRRL04'), /formato/);
  // Con X de sexo (no binario, desde 2023) y nacido en el extranjero (NE).
  const x = 'GAXA010203XNERRR0';
  assert.equal(errorCurp(x + digitoCurp(x)), null);
  for (let i = 0; i < 30; i++) assert.equal(errorCurp(curpPrueba()), null, 'las CURP de prueba son válidas');
});

test('registro patronal IMSS: 11 caracteres, letra o número y 10 dígitos', () => {
  assert.equal(normalizarRegistroPatronal('y54-12345-10-9'), 'Y5412345109');
  assert.equal(normalizarRegistroPatronal('12345678901'), '12345678901');
  assert.equal(normalizarRegistroPatronal(''), null);
  assert.equal(normalizarRegistroPatronal('Y541234510'), undefined, 'le falta un dígito');
  assert.equal(normalizarRegistroPatronal('YY412345109'), undefined);
});

test('alta: CURP y puesto obligatorios; la CURP no se repite dentro de la empresa, sí entre empresas', async () => {
  const sinCurp = await alta(RH, { numero: '1', nombre: 'Ana', puesto: 'Cajera' });
  assert.equal(sinCurp.status, 400);
  assert.match(sinCurp.body.error, /CURP es obligatoria/);
  const sinPuesto = await alta(RH, { numero: '1', nombre: 'Ana', curp: 'HEGG560427MVZRRL04' });
  assert.equal(sinPuesto.status, 400);
  assert.match(sinPuesto.body.error, /puesto/);
  const mala = await alta(RH, { numero: '1', nombre: 'Ana', curp: 'HEGG560427MVZRRL05', puesto: 'Cajera' });
  assert.equal(mala.status, 400);
  assert.match(mala.body.error, /último dígito/);

  const ok = await alta(RH, { numero: '1', nombre: 'Ana', curp: 'hegg560427mvzrrl04', puesto: 'Cajera' });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.curp, 'HEGG560427MVZRRL04', 'se guarda en mayúsculas');
  assert.equal(ok.body.puesto, 'Cajera');
  const [n] = (await notas(1, 'alta_empleado')).filter((x) => x.empleado_id === ok.body.id);
  assert.equal(n.datos.curp, 'HEGG560427MVZRRL04', 'la CURP queda en la constancia del alta');
  assert.equal(n.datos.puesto, 'Cajera');

  const repetida = await alta(RH, { numero: '2', nombre: 'Otra', curp: 'HEGG560427MVZRRL04', puesto: 'Cajera' });
  assert.equal(repetida.status, 409);
  assert.match(repetida.body.error, /CURP/);
  const enOtra = await alta(RHB, { numero: '1', nombre: 'La misma persona en otra empresa', curp: 'HEGG560427MVZRRL04', puesto: 'Chofer' });
  assert.equal(enOtra.status, 201, 'otra empresa puede tener a la misma persona');
});

test('cambio de CURP, puesto y centro: queda en la bitácora con el valor anterior, el nuevo y quién lo hizo', async () => {
  const e = (await alta(RH, { numero: '10', nombre: 'Luis', curp: curpPrueba(), puesto: 'Chofer' })).body;
  const nueva = curpPrueba();
  const r = await api('PATCH', `/rh/empleados/${e.id}`, RH, { curp: nueva, puesto: 'Supervisor de ruta', centro_id: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.body.curp, nueva);
  assert.equal(r.body.centro_id, 1);
  const [c] = (await notas(1, 'cambio_empleado')).filter((x) => x.empleado_id === e.id);
  assert.deepEqual(c.datos.cambios.curp, { antes: e.curp, despues: nueva });
  assert.deepEqual(c.datos.cambios.puesto, { antes: 'Chofer', despues: 'Supervisor de ruta' });
  assert.deepEqual(c.datos.cambios.centro_id, { antes: null, despues: 1 });
  assert.equal(c.datos.registrado_por, 'Rocío RH');

  assert.equal((await api('PATCH', `/rh/empleados/${e.id}`, RH, { curp: '' })).status, 400, 'no se deja vacía');
  assert.equal((await api('PATCH', `/rh/empleados/${e.id}`, RH, { puesto: ' ' })).status, 400);
  assert.equal((await api('PATCH', `/rh/empleados/${e.id}`, RH, { curp: 'HEGG560427MVZRRL04' })).status, 409, 'ya la tiene Ana');
  assert.equal((await api('PATCH', `/rh/empleados/${e.id}`, RH, { centro_id: 2 })).status, 400, 'el centro 2 es de la otra empresa');
  assert.equal((await alta(RH, { numero: '11', nombre: 'X', curp: curpPrueba(), puesto: 'X', centro_id: 2 })).status, 400);
  assert.equal((await api('PATCH', `/rh/empleados/${e.id}`, RHB, { puesto: 'Intruso' })).status, 404, 'RH de otra empresa no lo ve');
  assert.equal((await verificarCadena(db, 1)).integra, true);
});

test('aviso de datos faltantes: trabajadores sin CURP o puesto; no frena el registro de jornada', async () => {
  // Trabajadores de antes de los lineamientos: sin CURP ni puesto.
  await db.query(`INSERT INTO empleados (empresa_id, numero, nombre, modalidad, pin_indice) VALUES (1, '50', 'Viejo sin datos', 'presencial', 'idx-50'), (1, '51', 'Baja vieja', 'presencial', NULL)`);
  await db.query(`UPDATE empleados SET activo = false WHERE numero = '51'`);
  await db.query(`INSERT INTO empleados (empresa_id, numero, nombre, modalidad, puesto) VALUES (2, '50', 'De la otra empresa', 'presencial', 'Chofer')`);

  const f = (await api('GET', '/rh/datos-obligatorios', RH)).body;
  assert.equal(f.empresa.falta_rfc_o_registro, false, 'la empresa A tiene RFC');
  assert.deepEqual(f.empleados.map((e) => [e.nombre, e.falta]), [['Viejo sin datos', ['curp', 'puesto']]], 'solo activos y solo de su empresa');

  const fb = (await api('GET', '/rh/datos-obligatorios', RHB)).body;
  assert.equal(fb.empresa.falta_rfc_o_registro, true, 'la empresa B no tiene RFC ni registro patronal');
  assert.deepEqual(fb.empleados.map((e) => e.nombre), ['De la otra empresa']);

  // Completarlos desde el aviso: un PATCH normal, que queda en la bitácora.
  const viejo = f.empleados[0];
  const r = await api('PATCH', `/rh/empleados/${viejo.id}`, RH, { curp: curpPrueba(), puesto: 'Operario' });
  assert.equal(r.status, 200);
  assert.deepEqual((await api('GET', '/rh/datos-obligatorios', RH)).body.empleados, []);

  // Quien no tiene CURP sigue checando en la tablet.
  await db.query(`UPDATE centros SET token_kiosco_hash = $1 WHERE id = 1`, [hashToken('kiosco-a')]);
  const sinDatos = (await db.query(`INSERT INTO empleados (empresa_id, numero, nombre, modalidad, pin_indice) VALUES (1, '53', 'Checa sin CURP', 'presencial', $1) RETURNING id`, [indicePin(1, '4826')])).rows[0];
  const checada = await api('POST', '/kiosco/checar', { ...J, 'x-kiosco-token': 'kiosco-a' }, { pin: '4826', tipo: 'entrada' });
  assert.equal(checada.status, 201);
  assert.equal(checada.body.empleado.id, sinDatos.id);
  assert.ok((await api('GET', '/rh/datos-obligatorios', RH)).body.empleados.some((e) => e.id === sinDatos.id), 'y sigue en el aviso');

  // Sin CURP también puede editarse lo demás (no se exige al editar).
  const sinCurp = (await db.query(`INSERT INTO empleados (empresa_id, numero, nombre, modalidad) VALUES (1, '52', 'Otro viejo', 'presencial') RETURNING id`)).rows[0];
  assert.equal((await api('PATCH', `/rh/empleados/${sinCurp.id}`, RH, { telefono: '5511112222' })).status, 200);
});

test('registro patronal de la empresa y de cada centro, con historial', async () => {
  assert.equal((await api('PATCH', '/rh/empresa', RHB, { registro_patronal: 'Y541234510' })).status, 400);
  const r = await api('PATCH', '/rh/empresa', RHB, { registro_patronal: 'y54 12345 10 9' });
  assert.equal(r.status, 200);
  assert.equal(r.body.registro_patronal, 'Y5412345109');
  assert.equal((await api('GET', '/rh/empresa', RHB)).body.registro_patronal, 'Y5412345109');
  assert.equal((await api('GET', '/rh/datos-obligatorios', RHB)).body.empresa.falta_rfc_o_registro, false);
  const [c] = await notas(2, 'cambio_empresa');
  assert.deepEqual(c.datos.cambios.registro_patronal, { antes: null, despues: 'Y5412345109' });
  const borrar = await api('PATCH', '/rh/empresa', RHB, { registro_patronal: '' });
  assert.equal(borrar.status, 400, 'sin RFC, el registro patronal no se puede borrar');
  assert.match(borrar.body.error, /RFC o el registro patronal/);

  const centro = await api('PATCH', '/rh/centros/1', RH, { registro_patronal: 'A1234567890' });
  assert.equal(centro.status, 200);
  assert.equal(centro.body.registro_patronal, 'A1234567890');
  const [cc] = await notas(1, 'cambio_centro');
  assert.deepEqual(cc.datos.cambios.registro_patronal, { antes: null, despues: 'A1234567890' });
  assert.equal((await api('PATCH', '/rh/centros/1', RH, { registro_patronal: '123' })).status, 400);
  assert.equal((await api('PATCH', '/rh/centros/2', RH, { registro_patronal: 'A1234567890' })).status, 404, 'centro de otra empresa');
  const lista = (await api('GET', '/rh/centros', RH)).body;
  assert.deepEqual(lista.map((x) => x.id), [1], 'solo ve sus centros');
  assert.equal(lista[0].registro_patronal, 'A1234567890');
  const nuevo = await api('POST', '/rh/centros', RH, { nombre: 'Bodega norte', registro_patronal: 'B9876543210' });
  assert.equal(nuevo.status, 201);
  assert.equal(nuevo.body.registro_patronal, 'B9876543210');
});

test('importación: CURP y puesto obligatorios para los nuevos; CURP repetida en el archivo o en la empresa', async () => {
  const c1 = curpPrueba();
  const filas = [
    { fila: 2, numero: '70', nombre: 'Nueva Uno', curp: c1, puesto: 'Cajera', modalidad: 'presencial' },
    { fila: 3, numero: '71', nombre: 'Sin CURP', puesto: 'Cajera', modalidad: 'presencial' },
    { fila: 4, numero: '72', nombre: 'Sin puesto', curp: curpPrueba(), modalidad: 'presencial' },
    { fila: 5, numero: '73', nombre: 'Repite archivo', curp: c1, puesto: 'Cajera', modalidad: 'presencial' },
    { fila: 6, numero: '74', nombre: 'Repite empresa', curp: 'HEGG560427MVZRRL04', puesto: 'Cajera', modalidad: 'presencial' },
    { fila: 7, numero: '75', nombre: 'CURP mala', curp: 'XXXX', puesto: 'Cajera', modalidad: 'presencial' },
  ];
  const previa = (await api('POST', '/rh/empleados/importar', RH, { filas })).body;
  const por = Object.fromEntries(previa.filas.map((f) => [f.fila, f]));
  assert.equal(por[2].accion, 'crear');
  assert.match(por[3].errores.join(' '), /Falta la CURP/);
  assert.match(por[4].errores.join(' '), /Falta el puesto/);
  assert.match(por[5].errores.join(' '), /repetida en el archivo.*fila 2/);
  assert.match(por[6].errores.join(' '), /ya la tiene el empleado 1/);
  assert.match(por[7].errores.join(' '), /CURP "XXXX" inválida/);

  const r = await api('POST', '/rh/empleados/importar', RH, { filas, confirmar: true });
  assert.equal(r.body.creados.length, 1);
  const { rows: [g] } = await db.query(`SELECT curp, puesto FROM empleados WHERE empresa_id = 1 AND numero = '70'`);
  assert.deepEqual(g, { curp: c1, puesto: 'Cajera' });

  // Un trabajador que ya existe puede completar su CURP desde el archivo.
  const viejo = (await db.query(`INSERT INTO empleados (empresa_id, numero, nombre, modalidad) VALUES (1, '80', 'Existente', 'presencial') RETURNING id`)).rows[0];
  const c2 = curpPrueba();
  const act = await api('POST', '/rh/empleados/importar', RH, { filas: [{ fila: 2, numero: '80', nombre: 'Existente', curp: c2, puesto: 'Operario', modalidad: 'presencial' }], confirmar: true });
  assert.equal(act.body.resumen.actualizar, 1);
  assert.equal((await db.query(`SELECT curp FROM empleados WHERE id = $1`, [viejo.id])).rows[0].curp, c2);
});

test('el expediente PDF lleva CURP, puesto, centro y registro patronal', async () => {
  const base17 = 'MAEX800101MDFRRR0';
  const curp = base17 + digitoCurp(base17);
  const ok = (await alta(RH, { numero: '90', nombre: 'Marta Expediente', curp, puesto: 'Montacarguista', centro_id: 1 })).body;
  const hoy = new Date().toISOString().slice(0, 10);
  const r = await api('GET', `/rh/expediente.pdf?empleado_id=${ok.id}&desde=${hoy}&hasta=${hoy}`, RH);
  assert.equal(r.status, 200);
  const pdf = await getDocument({ data: new Uint8Array(r.body), useSystemFonts: false, disableFontFace: true }).promise;
  const pagina = await (await pdf.getPage(1)).getTextContent();
  const texto = pagina.items.map((i) => i.str).join(' ');
  assert.match(texto, new RegExp(curp));
  assert.match(texto, /Montacarguista/);
  assert.match(texto, /Planta A/);
  assert.match(texto, /A1234567890/, 'el registro patronal del centro tiene prioridad sobre el de la empresa');
  assert.equal((await api('GET', `/rh/expediente.pdf?empleado_id=${ok.id}&desde=${hoy}&hasta=${hoy}`, RHB)).status, 404, 'otra empresa no lo obtiene');
});
