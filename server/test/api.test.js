// Prueba de punta a punta contra una base PGlite en memoria.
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
import { asegurarUsuarioPlataforma, codigoAltaPlataforma } from '../src/routes/plataforma.js';
import { completarAlta, curpPrueba } from './ayuda-identidad.js';

let db, server, base, storage;
const RH = { authorization: '', 'content-type': 'application/json' };
const JSON_ = { 'content-type': 'application/json' };
const conToken = (t) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
const KIOSCO = { 'x-kiosco-token': 'kiosco-prueba', 'content-type': 'application/json' };
const FOTO = 'data:image/jpeg;base64,' + Buffer.from('foto-de-prueba').toString('base64');

const api = async (metodo, ruta, headers, body) => {
  const r = await fetch(base + ruta, { method: metodo, headers, body: body ? JSON.stringify(completarAlta(metodo, ruta, body)) : undefined });
  const tipo = r.headers.get('content-type') ?? '';
  return { status: r.status, body: tipo.includes('json') ? await r.json() : await r.text() };
};

before(async () => {
  storage = await mkdtemp(path.join(tmpdir(), 'checador-'));
  Object.assign(process.env, {
    APP_SECRET: 'prueba', STORAGE_DIR: storage, MODO_DEMO: 'true',
    PLATAFORMA_CORREO: 'Plataforma@Prueba.mx', PLATAFORMA_CONTRASENA: 'plataforma-123',
  });
  delete process.env.SIMULAR_ANIO;
  db = await crearDb({ url: '', dir: 'memory' });
  await db.query(`INSERT INTO empresas (nombre) VALUES ('Prueba')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'Rocío RH', correo: 'rh@prueba.mx', contrasena: 'clave-rh-1', rol: 'admin', debeCambiar: false });
  await asegurarUsuarioPlataforma(db);
  await db.query(`INSERT INTO centros (empresa_id, nombre, token_kiosco_hash) VALUES (1, 'Entrada', $1)`, [hashToken('kiosco-prueba')]);
  await db.query(
    `INSERT INTO empleados (empresa_id, numero, nombre, modalidad, telefono, pin_indice) VALUES (1, '1', 'Juan Pérez', 'presencial', '+52', $1)`,
    [indicePin(1, '1234')],
  );
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const entrada = await api('POST', '/auth/entrar', JSON_, { correo: 'RH@prueba.mx ', contrasena: 'clave-rh-1' });
  assert.equal(entrada.status, 200);
  RH.authorization = `Bearer ${entrada.body.token}`;
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(storage, { recursive: true, force: true });
});

test('kiosco: PIN → nombre → checada con foto y hora del servidor', async () => {
  const sinToken = await api('POST', '/kiosco/identificar', { 'content-type': 'application/json' }, { pin: '1234' });
  assert.equal(sinToken.status, 401);

  const malo = await api('POST', '/kiosco/identificar', KIOSCO, { pin: '9999' });
  assert.equal(malo.status, 404);

  const id = await api('POST', '/kiosco/identificar', KIOSCO, { pin: '1234' });
  assert.equal(id.status, 200);
  assert.equal(id.body.empleado.nombre, 'Juan Pérez');
  assert.deepEqual(id.body.permitidos, ['entrada']);

  const antes = Date.now();
  const r = await api('POST', '/kiosco/checar', KIOSCO, {
    pin: '1234', tipo: 'entrada', foto: FOTO, hora_dispositivo: new Date(Date.now() - 3600_000).toISOString(),
  });
  assert.equal(r.status, 201);
  assert.ok(new Date(r.body.hora).getTime() >= antes - 1000, 'la hora es la del servidor, no la del dispositivo');
  assert.deepEqual(r.body.banderas, ['hora_dispositivo_no_cuadra']);

  const dosEntradas = await api('POST', '/kiosco/checar', KIOSCO, { pin: '1234', tipo: 'entrada', foto: FOTO });
  assert.deepEqual(dosEntradas.body.banderas, ['secuencia_irregular']);
});

test('la bitácora no se puede editar ni borrar', async () => {
  await assert.rejects(db.query(`UPDATE bitacora SET datos = '{}' WHERE id = 1`), /no se puede modificar/);
  await assert.rejects(db.query(`DELETE FROM bitacora WHERE id = 1`), /no se puede modificar/);
});

test('corrección: se solicita, se aprueba una vez y queda en la cadena', async () => {
  const sol = await api('POST', '/rh/correcciones', RH, {
    empleado_id: 1, tipo: 'salida', hora: new Date(Date.now() - 60_000).toISOString(),
    motivo: 'Olvidé checar', solicitado_por: 'Juan Pérez',
  });
  assert.equal(sol.status, 201);
  const pend = await api('GET', '/rh/correcciones?estado=pendiente', RH);
  assert.equal(pend.body.length, 1);

  const ok = await api('POST', `/rh/correcciones/${sol.body.id}/decidir`, RH, { aprobar: true, decidido_por: 'Supervisora' });
  assert.equal(ok.status, 200);
  const otra = await api('POST', `/rh/correcciones/${sol.body.id}/decidir`, RH, { aprobar: false, decidido_por: 'Otro' });
  assert.equal(otra.status, 409);

  const futura = await api('POST', '/rh/correcciones', RH, {
    empleado_id: 1, tipo: 'salida', hora: new Date(Date.now() + 3600_000).toISOString(), motivo: 'x', solicitado_por: 'y',
  });
  assert.equal(futura.status, 400);
});

test('firma semanal: semana terminada, detalle por día, código, aceptación y cambios posteriores', async () => {
  const lunes = lunesDe(fechaLocal(new Date(), 'America/Mexico_City'));
  const pasado = sumarDias(lunes, -7);
  const a = (hhmm) => new Date(inicioDelDiaLocal(sumarDias(pasado, 1), 'America/Mexico_City').getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000);
  const entrada = await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: 1, clase: 'checada', hora: a('09:00'), datos: { tipo: 'entrada', origen: 'prueba', evidencia: {}, banderas: [] } }));
  await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: 1, clase: 'checada', hora: a('17:30'), datos: { tipo: 'salida', origen: 'prueba', evidencia: {}, banderas: [] } }));

  assert.equal((await api('POST', '/rh/firmas/enviar', RH, {})).status, 400, 'la semana en curso no se envía');
  assert.equal((await api('GET', `/rh/firmas?semana=${pasado}`, RH)).body.terminada, true);
  const env = await api('POST', '/rh/firmas/enviar', RH, { semana: pasado });
  assert.equal(env.status, 200);
  const [{ resumen_id, codigo_demo }] = env.body.enviados;
  const J = { 'content-type': 'application/json' };
  const vista = await api('POST', `/firmas/${resumen_id}/ver`, J, { codigo: codigo_demo });
  assert.deepEqual(vista.body.resumen.detalle.map((x) => [x.entrada, x.salida, x.trabajado_min]), [['09:00', '17:30', 510]]);
  assert.equal(vista.body.vigente, true);
  assert.equal((await api('POST', `/firmas/${resumen_id}/confirmar`, J, { codigo: codigo_demo })).status, 400, 'debe marcar que revisó');
  const { rows: [m] } = await db.query(`SELECT evento AS plantilla, estado, telefono FROM mensajes WHERE referencia = $1 ORDER BY id DESC LIMIT 1`, [resumen_id]);
  assert.deepEqual([m.plantilla, m.estado], ['semana_por_firmar', 'pendiente'], 'sin canales activos queda pendiente para la tablet');
  const corto = await fetch(base.replace('/api', '') + `/a/f${resumen_id}-${codigo_demo}`, { redirect: 'manual' });
  assert.equal(corto.headers.get('location'), `/#/firma/${resumen_id}?c=${codigo_demo}`);

  const mal = await api('POST', `/firmas/${resumen_id}/confirmar`, { 'content-type': 'application/json' }, { codigo: '000000' === codigo_demo ? '111111' : '000000', acepto: true });
  assert.equal(mal.status, 403);

  const bien = await api('POST', `/firmas/${resumen_id}/confirmar`, J, { codigo: codigo_demo, acepto: true });
  assert.equal(bien.status, 201);
  assert.equal((await api('POST', `/firmas/${resumen_id}/confirmar`, J, { codigo: codigo_demo, acepto: true })).status, 409);
  assert.equal((await api('GET', `/rh/firmas?semana=${pasado}`, RH)).body.firmas[0].estado, 'firmada');
  assert.equal((await api('GET', `/rh/resumen?semana=${pasado}`, RH)).body.indicadores.semanas_firmadas, 1);

  // Una corrección aprobada después cambia la semana: la firma queda "con cambios" y se envía otra.
  const sol = await api('POST', '/rh/correcciones', RH, { empleado_id: 1, reemplaza: entrada.id, tipo: 'entrada', hora: a('08:30').toISOString(), motivo: 'Llegó antes', solicitado_por: 'Juan' });
  await api('POST', `/rh/correcciones/${sol.body.id}/decidir`, RH, { aprobar: true });
  const f2 = (await api('GET', `/rh/firmas?semana=${pasado}`, RH)).body.firmas[0];
  assert.equal(f2.estado, 'firmada_con_cambios');
  assert.equal((await api('GET', `/rh/resumen?semana=${pasado}`, RH)).body.indicadores.semanas_firmadas, 0);
  const env2 = await api('POST', '/rh/firmas/enviar', RH, { semana: pasado });
  assert.equal(env2.body.enviados.length, 1);
  const r2 = env2.body.enviados[0];
  assert.equal(r2.resumen.detalle[0].corregida, true);

  // Si cambia otra vez antes de que firme, el resumen viejo ya no se puede confirmar.
  await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: 1, clase: 'checada', hora: a('18:00'), datos: { tipo: 'entrada', origen: 'prueba', evidencia: {}, banderas: [] } }));
  await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: 1, clase: 'checada', hora: a('19:00'), datos: { tipo: 'salida', origen: 'prueba', evidencia: {}, banderas: [] } }));
  assert.equal((await api('POST', `/firmas/${r2.resumen_id}/ver`, J, { codigo: r2.codigo_demo })).body.vigente, false);
  assert.equal((await api('POST', `/firmas/${r2.resumen_id}/confirmar`, J, { codigo: r2.codigo_demo, acepto: true })).status, 409);
  assert.equal((await api('GET', `/rh/firmas?semana=${pasado}`, RH)).body.firmas[0].estado, 'desactualizada');
  assert.equal((await api('POST', `/rh/firmas/${r2.resumen_id}/recordar`, RH)).status, 409, 'no se recuerda uno viejo');
});

test('resumen de RH y nómina responden', async () => {
  const r = await api('GET', '/rh/resumen', RH);
  assert.equal(r.status, 200);
  assert.equal(r.body.empleados.length, 1);
  const csv = await api('GET', '/rh/nomina.csv', RH);
  assert.match(csv.body, /horas_ordinarias/);
});

test('empleados: alta con PIN generado, cambio de PIN, edición y baja', async () => {
  const alta = await api('POST', '/rh/empleados', RH, { numero: '2', nombre: 'Luisa Díaz', modalidad: 'campo', telefono: '55 1234 5678' });
  assert.equal(alta.status, 201);
  assert.match(alta.body.pin, /^\d{4}$/);

  const dup = await api('POST', '/rh/empleados', RH, { numero: '2', nombre: 'Otra', modalidad: 'presencial' });
  assert.equal(dup.status, 409);
  const pinUsado = await api('POST', '/rh/empleados', RH, { numero: '3', nombre: 'Otra', modalidad: 'presencial', pin: '1234' });
  assert.equal(pinUsado.status, 409);
  const mala = await api('POST', '/rh/empleados', RH, { numero: '4', nombre: 'X', modalidad: 'oficina' });
  assert.equal(mala.status, 400);

  const id = (await api('POST', '/kiosco/identificar', KIOSCO, { pin: alta.body.pin })).body.empleado.id;
  assert.equal(id, alta.body.id);

  const nuevo = await api('POST', `/rh/empleados/${id}/pin`, RH, {});
  assert.notEqual(nuevo.body.pin, alta.body.pin);
  assert.equal((await api('POST', '/kiosco/identificar', KIOSCO, { pin: alta.body.pin })).status, 404);

  const edit = await api('PATCH', `/rh/empleados/${id}`, RH, { puesto: 'Técnica', tipo_jornada: 'nocturna' });
  assert.equal(edit.body.tipo_jornada, 'nocturna');

  const baja = await api('PATCH', `/rh/empleados/${id}`, RH, { activo: false, motivo: 'Renuncia' });
  assert.equal(baja.body.activo, false);
  assert.equal((await api('POST', '/kiosco/identificar', KIOSCO, { pin: nuevo.body.pin })).status, 404, 'una baja ya no puede checar');

  const { rows } = await db.query(`SELECT datos->>'asunto' AS asunto FROM bitacora WHERE empleado_id = $1 AND clase = 'nota' ORDER BY id`, [id]);
  assert.deepEqual(rows.map((r) => r.asunto), ['alta_empleado', 'aviso_enviado', 'cambio_pin', 'cambio_empleado', 'baja_empleado'], 'el aviso del convenio queda en la bitácora');
});

test('importación: vista previa sin guardar, errores por fila, alta y actualización', async () => {
  const filas = [
    { fila: 2, numero: '010', nombre: '  Laura   Méndez ', curp: curpPrueba(), puesto: 'Guardia', modalidad: 'Campo', jornada: 'Nocturna', telefono: '55 1234 5678' },
    { fila: 3, numero: '011', nombre: 'Carlos Ortiz', curp: curpPrueba(), puesto: 'Analista', modalidad: 'oficina', telefono: '' },
    { fila: 4, numero: '012', nombre: 'Sofía Herrera', curp: curpPrueba(), puesto: 'Analista', modalidad: 'Home Office', pin: '77' },
    { fila: 5, numero: '010', nombre: 'Repetido', curp: curpPrueba(), puesto: 'Guardia', modalidad: 'Campo' },
    { fila: 6, numero: '', nombre: 'Sin número', curp: curpPrueba(), puesto: 'Guardia', modalidad: 'marte' },
    { fila: 7, numero: '1', nombre: 'Juan Pérez', modalidad: 'presencial', puesto: 'Supervisor' }, // ya existe
    { fila: 8, numero: '013', nombre: 'Tel malo', modalidad: 'campo', telefono: '123' },
  ];
  const previa = await api('POST', '/rh/empleados/importar', RH, { filas });
  assert.equal(previa.status, 200);
  assert.deepEqual(previa.body.resumen, { total: 7, crear: 3, actualizar: 1, sin_cambios: 0, errores: 3 });
  const porFila = Object.fromEntries(previa.body.filas.map((f) => [f.fila, f]));
  assert.equal(porFila[2].nombre, 'Laura Méndez');
  assert.equal(porFila[2].telefono, '+525512345678');
  assert.equal(porFila[2].tipo_jornada, 'nocturna');
  assert.equal(porFila[3].modalidad, 'presencial');
  assert.ok(porFila[3].avisos.some((a) => /Sin teléfono/.test(a)));
  assert.match(porFila[5].errores[0], /repetido.*fila 2/i);
  assert.equal(porFila[6].errores.length, 2);
  assert.deepEqual(porFila[7].cambios, { puesto: { antes: null, despues: 'Supervisor' } });
  assert.match(porFila[8].errores[0], /Teléfono/);

  const antes = (await db.query(`SELECT count(*)::int AS n FROM empleados`)).rows[0].n;
  assert.equal(antes, 2, 'la vista previa no guarda nada');

  const r = await api('POST', '/rh/empleados/importar', RH, { filas, confirmar: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.creados.length, 3);
  assert.equal(r.body.creados.find((c) => c.numero === '012').pin, '0077', 'Excel quita ceros: se rellena');
  assert.equal(new Set(r.body.creados.map((c) => c.pin)).size, 3);

  const laura = r.body.creados.find((c) => c.numero === '010');
  const id = await api('POST', '/kiosco/identificar', KIOSCO, { pin: laura.pin });
  assert.equal(id.body.empleado.nombre, 'Laura Méndez');

  const { rows: [juan] } = await db.query(`SELECT puesto FROM empleados WHERE numero = '1'`);
  assert.equal(juan.puesto, 'Supervisor');

  const otraVez = await api('POST', '/rh/empleados/importar', RH, { filas: filas.slice(0, 3) });
  assert.equal(otraVez.body.resumen.sin_cambios, 3, 'subir el mismo archivo otra vez no duplica');
});

test('convenio: se envía al dar de alta, se lee y se firma con código', async () => {
  const alta = await api('POST', '/rh/empleados', RH, { numero: '20', nombre: 'Rosa Campos', modalidad: 'campo', telefono: '5511112222' });
  assert.equal(alta.status, 201);
  const { convenio_id, codigo_demo } = alta.body.convenio;
  assert.match(codigo_demo, /^\d{6}$/);

  const sinTel = await api('POST', '/rh/empleados', RH, { numero: '21', nombre: 'Sin Tel', modalidad: 'presencial' });
  assert.ok(sinTel.body.convenio?.convenio_id, 'sin teléfono también queda listo (tablet o Mi checador)');

  let estado = (await api('GET', '/rh/convenios', RH)).body;
  assert.equal(estado.convenios.find((c) => c.empleado.id === alta.body.id).estado, 'pendiente');
  assert.deepEqual(estado.empresa_incompleta, ['rfc', 'domicilio', 'correo_privacidad']);

  const JSONH = { 'content-type': 'application/json' };
  assert.equal((await api('POST', `/convenios/${convenio_id}/ver`, JSONH, { codigo: codigo_demo === '123456' ? '654321' : '123456' })).status, 403);
  const ver = await api('POST', `/convenios/${convenio_id}/ver`, JSONH, { codigo: codigo_demo });
  assert.equal(ver.status, 200);
  assert.equal(ver.body.documentos.length, 3);
  assert.match(ver.body.documentos[0].texto, /Rosa Campos/);
  assert.match(ver.body.documentos[0].texto, /GPS ÚNICAMENTE en ese momento/, 'el texto se adapta a la modalidad de campo');

  assert.equal((await api('POST', `/convenios/${convenio_id}/firmar`, JSONH, { codigo: codigo_demo })).status, 400, 'hay que marcar que acepta');
  const firma = await api('POST', `/convenios/${convenio_id}/firmar`, JSONH, { codigo: codigo_demo, acepto: true });
  assert.equal(firma.status, 201);
  assert.equal((await api('POST', `/convenios/${convenio_id}/firmar`, JSONH, { codigo: codigo_demo, acepto: true })).status, 409);

  estado = (await api('GET', '/rh/convenios', RH)).body;
  assert.equal(estado.convenios.find((c) => c.empleado.id === alta.body.id).estado, 'firmado');

  const reenvio = await api('POST', '/rh/convenios/enviar', RH, { empleado_ids: [alta.body.id, sinTel.body.id] });
  assert.deepEqual(reenvio.body.omitidos.map((o) => o.motivo).sort(), ['Ya firmó']);

  // A Juan (sin convenio) se le envía con "enviar a pendientes"; un recordatorio cambia el código.
  await api('PATCH', '/rh/empleados/1', RH, { telefono: '5500000001' });
  const masivo = await api('POST', '/rh/convenios/enviar', RH, {});
  const juan = masivo.body.enviados.find((e) => e.empleado_id === 1);
  assert.ok(juan);
  const rec = await api('POST', `/rh/convenios/${juan.convenio_id}/recordar`, RH);
  assert.equal(rec.status, 200);
  if (rec.body.codigo_demo !== juan.codigo_demo) {
    assert.equal((await api('POST', `/convenios/${juan.convenio_id}/ver`, JSONH, { codigo: juan.codigo_demo })).status, 403, 'el código anterior ya no sirve');
  }
  const rechazo = await api('POST', `/convenios/${juan.convenio_id}/rechazar`, JSONH, { codigo: rec.body.codigo_demo, motivo: 'Quiero revisarlo con mi abogado' });
  assert.equal(rechazo.status, 201);
});

test('expediente PDF: se genera, trae su huella y queda constancia en la bitácora', async () => {
  const hoy = new Date().toISOString().slice(0, 10);
  const r = await fetch(`${base}/rh/expediente.pdf?empleado_id=1&desde=2026-01-01&hasta=${hoy}&generado_por=Inspector%20demo`, { headers: RH });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /application\/pdf/);
  const pdf = Buffer.from(await r.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 3000);

  const huella = r.headers.get('x-expediente-sha256');
  const { createHash } = await import('node:crypto');
  assert.equal(createHash('sha256').update(pdf).digest('hex'), huella);
  const { rows: [nota] } = await db.query(`SELECT datos FROM bitacora WHERE clase = 'nota' AND datos->>'asunto' = 'expediente_generado' ORDER BY id DESC LIMIT 1`);
  assert.equal(nota.datos.pdf_sha256, huella);
  assert.equal(nota.datos.generado_por, 'Inspector demo');

  assert.equal((await api('GET', '/rh/expediente.pdf?empleado_id=1&desde=2026-02-01&hasta=2026-01-01', RH)).status, 400);
  assert.equal((await api('GET', `/rh/expediente.pdf?empleado_id=999&desde=2026-01-01&hasta=${hoy}`, RH)).status, 404);
});

test('Mi checador (híbrido): vincular dispositivo por WhatsApp y registrar desde casa', async () => {
  const JSONH = { 'content-type': 'application/json' };
  const alta = await api('POST', '/rh/empleados', RH, { numero: '30', nombre: 'Luis Navarro', modalidad: 'hibrido', telefono: '55 3333 4444', enviar_convenio: false });
  assert.equal(alta.status, 201);
  assert.equal(alta.body.modalidad, 'hibrido');

  // Número no registrado: misma respuesta, sin código (no revela quién trabaja ahí).
  const nadie = await api('POST', '/yo/activar/solicitar', JSONH, { telefono: '5599999999' });
  assert.equal(nadie.status, 200);
  assert.equal(nadie.body.codigo_demo, undefined);

  const sol = await api('POST', '/yo/activar/solicitar', JSONH, { telefono: '5533334444' });
  assert.match(sol.body.codigo_demo, /^\d{6}$/);
  const malo = await api('POST', '/yo/activar/confirmar', JSONH, { telefono: '5533334444', codigo: sol.body.codigo_demo === '000000' ? '111111' : '000000' });
  assert.equal(malo.status, 403);
  const ok = await api('POST', '/yo/activar/confirmar', JSONH, { telefono: '5533334444', codigo: sol.body.codigo_demo });
  assert.equal(ok.status, 201);
  assert.equal((await api('POST', '/yo/activar/confirmar', JSONH, { telefono: '5533334444', codigo: sol.body.codigo_demo })).status, 403, 'el código es de un solo uso');

  const YO = { 'x-dispositivo-token': ok.body.token, 'content-type': 'application/json' };
  assert.equal((await api('GET', '/yo', JSONH)).status, 401);
  let yo = await api('GET', '/yo', YO);
  assert.equal(yo.body.empleado.nombre, 'Luis Navarro');
  assert.equal(yo.body.puede_remoto, true);
  assert.equal(yo.body.estado, 'fuera');

  assert.equal((await api('POST', '/yo/checar', YO, { tipo: 'entrada' })).status, 400, 'al iniciar debe decir dónde está');
  const entrada = await api('POST', '/yo/checar', YO, { tipo: 'entrada', lugar: 'casa', hora_dispositivo: new Date().toISOString() });
  assert.equal(entrada.status, 201);
  assert.equal(entrada.body.lugar, 'casa');
  yo = await api('GET', '/yo', YO);
  assert.equal(yo.body.estado, 'trabajando');
  assert.equal(yo.body.lugar_actual, 'casa');
  assert.deepEqual(yo.body.permitidos, ['salida_comida', 'salida']);

  // Termina el día en la oficina, en el kiosco: el mismo día queda mixto.
  await api('POST', '/rh/empleados/' + alta.body.id + '/pin', RH, { pin: '2468' });
  const k = await api('POST', '/kiosco/checar', KIOSCO, { pin: '2468', tipo: 'salida', foto: FOTO });
  assert.deepEqual(k.body.banderas, []);
  const { rows } = await db.query(`SELECT datos->>'lugar' AS lugar, datos->'evidencia'->>'ip' AS ip FROM bitacora WHERE empleado_id = $1 AND clase = 'checada' ORDER BY id`, [alta.body.id]);
  assert.deepEqual(rows.map((r) => r.lugar), ['casa', 'oficina']);
  assert.ok(rows[0].ip, 'desde casa se guarda la IP');

  // Un empleado presencial no puede registrar remoto.
  await api('PATCH', `/rh/empleados/${alta.body.id}`, RH, { modalidad: 'presencial' });
  assert.equal((await api('POST', '/yo/checar', YO, { tipo: 'entrada', lugar: 'casa' })).status, 403);

  // Desvincular: el token deja de servir.
  assert.equal((await api('POST', '/yo/salir', YO)).status, 200);
  assert.equal((await api('GET', '/yo', YO)).status, 401);
});

test('retardos con tolerancia y revisión pedida por el propio trabajador (kiosco y Mi checador)', async () => {
  const partesMX = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  const horaMX = (d) => { const p = partesMX(d); return `${p.hour}:${p.minute}`; };
  const fechaMX = (d) => { const p = partesMX(d); return `${p.year}-${p.month}-${p.day}`; };

  // Tolerancia de la empresa: 15 min por omisión, configurable de 0 a 120.
  assert.equal((await api('GET', '/rh/empresa', RH)).body.tolerancia_retardo_min, 15);
  assert.equal((await api('PATCH', '/rh/empresa', RH, { tolerancia_retardo_min: 200 })).status, 400);
  assert.equal((await api('PATCH', '/rh/empresa', RH, { tolerancia_retardo_min: 10 })).status, 200);

  assert.equal((await api('POST', '/rh/empleados', RH, { numero: '40', nombre: 'X', modalidad: 'presencial', hora_entrada: '25:00' })).status, 400);
  const alta = await api('POST', '/rh/empleados', RH, {
    numero: '40', nombre: 'Eva Ríos', modalidad: 'presencial', hora_entrada: '0:00', pin: '4040', telefono: '5544445555', enviar_convenio: false,
  });
  assert.equal(alta.status, 201);
  assert.equal(alta.body.hora_entrada, '00:00');

  // Entra hoy: con horario de 00:00 y 10 min de tolerancia, el retardo son los minutos desde medianoche.
  const k = await api('POST', '/kiosco/checar', KIOSCO, { pin: '4040', tipo: 'entrada', foto: FOTO });
  assert.equal(k.status, 201);
  const p = partesMX(new Date(k.body.hora));
  const minutos = Number(p.hour) * 60 + Number(p.minute);
  if (minutos > 10) assert.equal(k.body.retardo_min, minutos);
  else assert.equal(k.body.retardo_min, null);
  const res = await api('GET', '/rh/resumen', RH);
  assert.equal(res.body.empleados.find((f) => f.empleado.id === alta.body.id).semana.retardos, minutos > 10 ? 1 : 0);
  assert.equal(res.body.indicadores.tolerancia_retardo_min, 10);

  // Desde el kiosco, justo después: "el PIN no entró a la primera".
  const unaAntes = horaMX(new Date(Date.parse(k.body.hora) - 5 * 60000));
  const { rows: [deJuan] } = await db.query(`SELECT id FROM bitacora WHERE empleado_id = 1 AND clase = 'checada' ORDER BY id DESC LIMIT 1`);
  assert.equal((await api('POST', '/kiosco/correccion', KIOSCO, { pin: '4040', reemplaza: deJuan.id, hora_local: unaAntes, motivo: 'x' })).status, 400, 'solo su propia checada');
  assert.equal((await api('POST', '/kiosco/correccion', KIOSCO, { pin: '4040', reemplaza: k.body.id, hora_local: unaAntes })).status, 400, 'sin motivo');
  const c1 = await api('POST', '/kiosco/correccion', KIOSCO, { pin: '4040', reemplaza: k.body.id, hora_local: unaAntes, motivo: 'El PIN no entró a la primera' });
  assert.equal(c1.status, 201);
  assert.equal((await api('POST', '/kiosco/correccion', KIOSCO, { pin: '4040', reemplaza: k.body.id, hora_local: unaAntes, motivo: 'otra vez' })).status, 409);
  const pend = (await api('GET', '/rh/correcciones?estado=pendiente', RH)).body.find((c) => c.id === c1.body.id);
  assert.equal(pend.origen, 'kiosco');
  assert.match(pend.solicitado_por, /Eva Ríos \(desde el kiosco Entrada\)/);
  assert.equal(pend.original.id, k.body.id);

  // Mi checador: ve sus registros con la revisión pendiente y pide agregar una salida que olvidó ayer.
  const sol = await api('POST', '/yo/activar/solicitar', JSON_, { telefono: '5544445555' });
  const act = await api('POST', '/yo/activar/confirmar', JSON_, { telefono: '5544445555', codigo: sol.body.codigo_demo });
  const YO = { 'x-dispositivo-token': act.body.token, ...JSON_ };
  let mis = (await api('GET', '/yo/registros', YO)).body;
  assert.equal(mis.registros.find((r) => r.id === k.body.id).revision_pendiente, true);
  assert.equal(mis.revisiones.length, 1);

  const ayer = fechaMX(new Date(Date.now() - 86400000));
  const c2 = await api('POST', '/yo/correccion', YO, { tipo: 'salida', fecha: ayer, hora_local: '18:00', motivo: 'Olvidé checar mi salida' });
  assert.equal(c2.status, 201);
  const hace20 = fechaMX(new Date(Date.now() - 20 * 86400000));
  assert.equal((await api('POST', '/yo/correccion', YO, { tipo: 'salida', fecha: hace20, hora_local: '18:00', motivo: 'x' })).status, 400, 'solo dentro del plazo de 15 días');
  assert.equal((await api('POST', '/yo/correccion', YO, { reemplaza: deJuan.id, hora_local: '09:00', motivo: 'x' })).status, 404, 'no puede tocar registros de otros');
  assert.equal((await api('GET', '/rh/correcciones?estado=pendiente', RH)).body.find((c) => c.id === c2.body.id).origen, 'mi_checador');

  // RH aprueba la del kiosco: el registro queda corregido y el original se conserva en la bitácora.
  assert.equal((await api('POST', `/rh/correcciones/${c1.body.id}/decidir`, RH, { aprobar: true })).status, 200);
  mis = (await api('GET', '/yo/registros', YO)).body;
  assert.ok(mis.registros.some((r) => r.corregido && r.tipo === 'entrada'));
  assert.ok(!mis.registros.some((r) => r.id === k.body.id), 'el original ya no cuenta');
  assert.equal(mis.revisiones.find((r) => r.id === c1.body.id).estado, 'aprobada');
  const { rows: [decision] } = await db.query(`SELECT datos FROM bitacora WHERE clase = 'correccion_aprobada' AND (datos->>'correccion_id')::int = $1`, [c1.body.id]);
  assert.equal(decision.datos.decidido_por, 'Rocío RH', 'sin nombre en pantalla, decide el usuario de la sesión');

  await api('PATCH', '/rh/empresa', RH, { tolerancia_retardo_min: 15 });
});

test('varias empresas: la plataforma abre una cuenta y cada empresa ve solo lo suyo', async () => {
  // Acceso: sin sesión, contraseña mala, correo inexistente, RH en la plataforma.
  assert.equal((await api('GET', '/rh/resumen', JSON_)).status, 401);
  assert.equal((await api('POST', '/auth/entrar', JSON_, { correo: 'rh@prueba.mx', contrasena: 'mala-mala' })).status, 401);
  assert.equal((await api('POST', '/auth/entrar', JSON_, { correo: 'nadie@prueba.mx', contrasena: 'mala-mala' })).status, 401);
  assert.equal((await api('GET', '/plataforma/empresas', RH)).status, 403);
  // Ya hay usuario de plataforma: el alta inicial con código queda cerrada.
  assert.equal((await api('GET', '/auth/estado', JSON_)).body.plataforma_lista, true);
  const intruso = await api('POST', '/auth/plataforma-inicial', JSON_, { codigo: codigoAltaPlataforma(), nombre: 'X', correo: 'x@x.mx', contrasena: 'xxxxxxxxxx' });
  assert.equal(intruso.status, 409);

  const p = await api('POST', '/auth/entrar', JSON_, { correo: 'plataforma@prueba.mx', contrasena: 'plataforma-123' });
  assert.equal(p.status, 200);
  const PLAT = conToken(p.body.token);
  // Sin RFC, régimen y C.P. no se puede dar de alta (hacen falta para facturarle).
  const sinRfc = await api('POST', '/plataforma/empresas', PLAT, { nombre: 'Taller Ruiz', admin_nombre: 'Marta Ruiz', admin_correo: 'marta@ruiz.mx' });
  assert.equal(sinRfc.status, 400);
  assert.match(sinRfc.body.error, /RFC/);
  const alta = await api('POST', '/plataforma/empresas', PLAT, {
    nombre: 'Taller Ruiz', rfc: 'trt150101ab3', regimen_fiscal: '601', codigo_postal: '06600', regimen_capital: 'SA DE CV', plan: 'esencial', limite_empleados: 2, admin_nombre: 'Marta Ruiz', admin_correo: 'Marta@Ruiz.mx', dias_prueba: 14,
  });
  assert.equal(alta.status, 201);
  const B = alta.body.empresa.id;
  assert.ok(alta.body.empresa.prueba_hasta);
  assert.equal(alta.body.empresa.rfc, 'TRT150101AB3');
  assert.equal(alta.body.empresa.correo_facturacion, 'marta@ruiz.mx'); // sin correo de facturas, el del administrador
  const otra = { rfc: 'OTR150101AB3', regimen_fiscal: '601', codigo_postal: '06600' };
  assert.equal((await api('POST', '/plataforma/empresas', PLAT, { nombre: 'Otra', ...otra, admin_nombre: 'X', admin_correo: 'marta@ruiz.mx' })).status, 409);
  // La plataforma corrige los datos para facturar; queda en la bitácora.
  const fis = await api('PATCH', `/plataforma/empresas/${B}/fiscales`, PLAT, { codigo_postal: '06700', correo_facturacion: 'Pagos@Ruiz.mx' });
  assert.equal(fis.status, 200);
  assert.equal(fis.body.codigo_postal, '06700');
  assert.equal(fis.body.correo_facturacion, 'pagos@ruiz.mx');
  assert.equal((await api('PATCH', `/plataforma/empresas/${B}/fiscales`, PLAT, { rfc: '' })).status, 400);

  // El primer administrador entra con la contraseña temporal y debe cambiarla antes de ver nada.
  const temporal = alta.body.admin.contrasena_temporal;
  const m = await api('POST', '/auth/entrar', JSON_, { correo: 'marta@ruiz.mx', contrasena: temporal });
  assert.equal(m.status, 200);
  assert.equal(m.body.usuario.debe_cambiar, true);
  const MARTA = conToken(m.body.token);
  assert.equal((await api('GET', '/rh/resumen', MARTA)).body.debe_cambiar, true);
  assert.equal((await api('POST', '/auth/contrasena', MARTA, { actual: temporal, nueva: 'corta' })).status, 400);
  assert.equal((await api('POST', '/auth/contrasena', MARTA, { actual: 'otra-cosa', nueva: 'taller-ruiz-2027' })).status, 403);
  assert.equal((await api('POST', '/auth/contrasena', MARTA, { actual: temporal, nueva: 'taller-ruiz-2027' })).status, 200);

  // Aislamiento: la empresa nueva no ve ni toca nada de la otra.
  const res = await api('GET', '/rh/resumen', MARTA);
  assert.equal(res.status, 200);
  assert.equal(res.body.empresa, 'Taller Ruiz');
  assert.equal(res.body.empleados.length, 0);
  assert.equal((await api('GET', '/rh/empleados', MARTA)).body.length, 0);
  assert.equal((await api('PATCH', '/rh/empleados/1', MARTA, { puesto: 'Intruso' })).status, 404);
  assert.equal((await api('GET', '/rh/empleados/1/semana', MARTA)).status, 404);
  const hoy = new Date().toISOString().slice(0, 10);
  assert.equal((await api('GET', `/rh/expediente.pdf?empleado_id=1&desde=2026-01-01&hasta=${hoy}`, MARTA)).status, 404);

  // El mismo número de empleado y el mismo PIN pueden existir en otra empresa; cada kiosco ve solo a los suyos.
  const KB = { 'x-kiosco-token': alta.body.kiosco.token, ...JSON_ };
  const pepe = await api('POST', '/rh/empleados', MARTA, { numero: '1', nombre: 'Pepe Ruiz', modalidad: 'presencial', pin: '1234', enviar_convenio: false });
  assert.equal(pepe.status, 201);
  assert.equal((await api('POST', '/kiosco/identificar', KB, { pin: '1234' })).body.empleado.nombre, 'Pepe Ruiz');
  assert.equal((await api('POST', '/kiosco/identificar', KIOSCO, { pin: '1234' })).body.empleado.nombre, 'Juan Pérez');

  // Límite del plan (2 empleados activos).
  assert.equal((await api('POST', '/rh/empleados', MARTA, { numero: '2', nombre: 'Ana Ruiz', modalidad: 'presencial', enviar_convenio: false })).status, 201);
  const tercero = await api('POST', '/rh/empleados', MARTA, { numero: '3', nombre: 'Beto', modalidad: 'presencial' });
  assert.equal(tercero.status, 403);
  assert.match(tercero.body.error, /hasta 2/);
  const filas = [{ fila: 2, numero: '9', nombre: 'Cris', curp: curpPrueba(), puesto: 'Cajera', modalidad: 'presencial' }];
  assert.ok((await api('POST', '/rh/empleados/importar', MARTA, { filas })).body.resumen.limite, 'la vista previa avisa');
  assert.equal((await api('POST', '/rh/empleados/importar', MARTA, { filas, confirmar: true })).status, 403);
  assert.equal((await api('PATCH', `/rh/empleados/${pepe.body.id}`, MARTA, { activo: false })).status, 200);
  assert.equal((await api('POST', '/rh/empleados', MARTA, { numero: '3', nombre: 'Beto', modalidad: 'presencial', enviar_convenio: false })).status, 201);
  assert.equal((await api('PATCH', `/rh/empleados/${pepe.body.id}`, MARTA, { activo: true })).status, 403, 'reactivar también cuenta');

  // Usuarios: el admin da de alta a alguien de RH, que no puede administrar usuarios.
  const u = await api('POST', '/rh/usuarios', MARTA, { nombre: 'Leo Ruiz', correo: 'leo@ruiz.mx', rol: 'rh' });
  assert.equal(u.status, 201);
  assert.equal((await api('POST', '/rh/usuarios', MARTA, { nombre: 'Dup', correo: 'rh@prueba.mx' })).status, 409);
  const leo = await api('POST', '/auth/entrar', JSON_, { correo: 'leo@ruiz.mx', contrasena: u.body.contrasena_temporal });
  const LEO = conToken(leo.body.token);
  await api('POST', '/auth/contrasena', LEO, { actual: u.body.contrasena_temporal, nueva: 'leo-ruiz-2027' });
  assert.equal((await api('GET', '/rh/resumen', LEO)).status, 200);
  assert.equal((await api('GET', '/rh/usuarios', LEO)).status, 403);
  assert.ok((await api('GET', '/rh/usuarios', RH)).body.every((x) => x.correo !== 'marta@ruiz.mx'));
  assert.equal((await api('PATCH', `/rh/usuarios/${m.body.usuario.id}`, MARTA, { activo: false })).status, 400, 'no se quita su propio acceso');
  assert.equal((await api('PATCH', `/rh/usuarios/${u.body.id}`, MARTA, { activo: false })).status, 200);
  assert.equal((await api('GET', '/rh/resumen', LEO)).status, 401, 'la baja cierra sus sesiones');

  // Kioscos: uno nuevo funciona; al desactivarlo su enlace deja de servir.
  const k2 = await api('POST', '/rh/centros', MARTA, { nombre: 'Bodega' });
  assert.equal(k2.status, 201);
  assert.equal((await api('GET', '/kiosco/info', { 'x-kiosco-token': k2.body.token })).body.empresa, 'Taller Ruiz');
  await api('POST', `/rh/centros/${k2.body.id}/token`, MARTA, { desactivar: true });
  assert.equal((await api('GET', '/kiosco/info', { 'x-kiosco-token': k2.body.token })).status, 401);

  const lista = await api('GET', '/plataforma/empresas', PLAT);
  assert.equal(lista.body.find((e) => e.id === B).empleados_activos, 2);

  // Suspender: nadie de esa empresa entra ni checa; las demás siguen igual.
  assert.equal((await api('PATCH', `/plataforma/empresas/${B}`, PLAT, { activa: false })).status, 200);
  assert.equal((await api('GET', '/rh/resumen', MARTA)).status, 403);
  assert.equal((await api('POST', '/kiosco/identificar', KB, { pin: '5555' })).status, 403);
  assert.equal((await api('POST', '/auth/entrar', JSON_, { correo: 'marta@ruiz.mx', contrasena: 'taller-ruiz-2027' })).status, 403);
  assert.equal((await api('GET', '/rh/resumen', RH)).status, 200);
  await api('PATCH', `/plataforma/empresas/${B}`, PLAT, { activa: true, plan: 'negocio', limite_empleados: 30 });
  assert.equal((await api('PATCH', `/rh/empleados/${pepe.body.id}`, MARTA, { activo: true })).status, 200, 'con el plan ampliado sí cabe');

  // Recuperar acceso desde la plataforma: contraseña temporal nueva y sesiones cerradas.
  const rec = await api('POST', `/plataforma/empresas/${B}/acceso`, PLAT, { correo: 'marta@ruiz.mx' });
  assert.equal(rec.body.creado, false);
  assert.equal((await api('GET', '/rh/resumen', MARTA)).status, 401);
  assert.equal((await api('POST', `/plataforma/empresas/${B}/acceso`, PLAT, { correo: 'rh@prueba.mx' })).status, 409);

  // Salir cierra la sesión.
  await api('POST', '/auth/salir', PLAT);
  assert.equal((await api('GET', '/plataforma/empresas', PLAT)).status, 401);

  // La cadena de la empresa nueva empieza con su alta y está íntegra.
  const { rows: [primero] } = await db.query(`SELECT datos->>'asunto' AS asunto FROM bitacora WHERE empresa_id = $1 ORDER BY id LIMIT 1`, [B]);
  assert.equal(primero.asunto, 'empresa_alta');
  assert.equal((await verificarCadena(db, B)).integra, true);
});

test('la cadena está íntegra y detecta una alteración directa en la base', async () => {
  const v = await api('GET', '/rh/cadena/verificar', RH);
  assert.equal(v.body.integra, true);
  assert.ok(v.body.total >= 6);

  // Simula a alguien con acceso directo a la base que desactiva el trigger y cambia una hora.
  await db.exec(`ALTER TABLE bitacora DISABLE TRIGGER trg_bitacora_inmutable`);
  await db.query(`UPDATE bitacora SET hora = hora - interval '1 hour' WHERE id = 1`);
  await db.exec(`ALTER TABLE bitacora ENABLE TRIGGER trg_bitacora_inmutable`);

  const alterada = await verificarCadena(db, 1);
  assert.equal(alterada.integra, false);
  assert.equal(alterada.problemas[0].id, 1);
});
