// Registro alterno (lineamientos de la STPS, fase 6): la tablet sigue registrando sin internet (PIN y foto cifrados
// con la llave del servidor, envío posterior sin duplicados, desfase de reloj), la bitácora en papel que captura RH
// con evidencia y límite de días, el formato para imprimir, y que todo aparezca en la firma semanal.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento, verificarCadena } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from '../src/lib/jornada.js';
import { cerrarSobre } from '../src/lib/llaveKiosco.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { resumenVigente } from '../src/lib/firmar.js';
import { resumenParaFirmar } from '../src/servicios.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const Z = 'America/Mexico_City';
const HOJA = `data:image/png;base64,${Buffer.from('foto de la hoja firmada').toString('base64')}`;
const FOTO = `data:image/jpeg;base64,${Buffer.from('selfie en la tablet').toString('base64')}`;
let db, server, base, dir, RH, RHB, RHN, K, KB, juan, pedro, exento, ana, publica;
const hoy = () => fechaLocal(new Date(), Z);
const hace = (n) => sumarDias(hoy(), -n);
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: 'clave-larga-1' })).body.token });
const total = async () => (await db.query(`SELECT count(*)::int AS n FROM bitacora`)).rows[0].n;
const evento = async (id) => (await db.query(`SELECT * FROM bitacora WHERE id = $1`, [id])).rows[0];

/** Lo que hace la tablet: guarda el sobre cifrado y lo envía después. */
function sinConexion(pin, tipo, { antes_min = 30, reloj_min = 0, foto = FOTO } = {}) {
  const id_cliente = randomUUID();
  const reloj = (ms) => new Date(ms + reloj_min * 60000).toISOString(); // reloj de la tablet, quizá desfasado
  return {
    id_cliente, hora_dispositivo: reloj(Date.now() - antes_min * 60000), enviado_en: reloj(Date.now()),
    sobre: cerrarSobre(publica, { pin, tipo, foto, id_cliente }),
  };
}
async function textoPdf(buf) {
  const pdf = await getDocument({ data: new Uint8Array(buf), useSystemFonts: false, disableFontFace: true }).promise;
  let t = '';
  for (let i = 1; i <= pdf.numPages; i++) t += ' ' + (await (await pdf.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ');
  return t.replace(/\s+/g, ' ');
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'alterno-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true' });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [n]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `Admin ${n}`, correo: `${n}@x.mx`, contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  }
  await crearUsuario(db, { empresaId: 1, nombre: 'Rita RH', correo: 'rh@x.mx', contrasena: 'clave-larga-1', rol: 'rh', debeCambiar: false });
  RH = await entrar('A@x.mx');
  RHB = await entrar('B@x.mx');
  RHN = await entrar('rh@x.mx');
  K = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RH, { nombre: 'Entrada' })).body.token };
  KB = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RHB, { nombre: 'Puerta B' })).body.token };
  const alta = (h, numero, nombre, pin, extra = {}) => api('POST', '/rh/empleados', h, { numero, nombre, modalidad: 'presencial', pin, enviar_convenio: false, ...extra });
  juan = (await alta(RH, '1', 'Juan Papel', '4826')).body;
  pedro = (await alta(RH, '2', 'Pedro Tablet', '7391')).body;
  exento = (await alta(RH, '3', 'Elena Exenta', '5555', { exento: true, motivo_exencion: 'confianza', registro_voluntario: false })).body;
  assert.ok(exento?.id, JSON.stringify(exento));
  ana = (await alta(RHB, '1', 'Ana B', '4826')).body; // mismo PIN en otra empresa
  publica = (await api('GET', '/kiosco/llave', K)).body.publica;
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('tablet sin conexión: el registro llega con la hora de la tablet, marcado, y reenviarlo no duplica', async () => {
  assert.equal((await api('GET', '/kiosco/llave', KB)).body.publica, publica, 'una sola llave del servidor');
  assert.equal((await api('GET', '/kiosco/llave', { ...J, 'x-kiosco-token': 'otro' })).status, 401);

  const r = sinConexion('7391', 'entrada', { antes_min: 45 });
  const antes = await total();
  const env = await api('POST', '/kiosco/checar-sin-conexion', K, r);
  assert.equal(env.status, 201, JSON.stringify(env.body));
  assert.equal(env.body.resultado, 'registrado');
  assert.equal(env.body.nombre, undefined, 'no devuelve el nombre');
  const e = await evento(env.body.id);
  assert.equal(e.empleado_id, pedro.id);
  assert.ok(Math.abs(new Date(e.hora) - new Date(r.hora_dispositivo)) < 5000, 'hora efectiva: la de la tablet');
  assert.ok(new Date(e.hora_servidor) - new Date(e.hora) > 40 * 60000, 'la hora en que llegó queda aparte');
  assert.equal(e.datos.sin_conexion, true);
  assert.equal(e.datos.hora_dispositivo, r.hora_dispositivo);
  assert.ok(e.datos.recibido_en && e.datos.enviado_en);
  assert.deepEqual(e.datos.banderas, ['sin_conexion']);
  assert.equal(e.datos.origen, 'kiosco');
  assert.match(e.datos.evidencia.foto_sha256, /^[0-9a-f]{64}$/, 'la foto viajó cifrada y se guardó');
  assert.ok(!JSON.stringify(e.datos).includes('7391'), 'el PIN no se guarda');

  // La tablet no supo si llegó y lo manda otra vez: misma respuesta, ningún evento nuevo.
  const otra = await api('POST', '/kiosco/checar-sin-conexion', K, r);
  assert.equal(otra.status, 200);
  assert.equal(otra.body.id, env.body.id);
  assert.equal(await total(), antes + 1);

  // Sobre alterado, o de otro registro: no se puede leer y no se registra nada.
  const malo = sinConexion('7391', 'salida');
  assert.equal((await api('POST', '/kiosco/checar-sin-conexion', K, { ...malo, id_cliente: randomUUID() })).status, 400);
  const datos = Buffer.from(malo.sobre.datos, 'base64'); datos[0] ^= 1;
  assert.equal((await api('POST', '/kiosco/checar-sin-conexion', K, { ...malo, sobre: { ...malo.sobre, datos: datos.toString('base64') } })).status, 400);
  assert.equal((await api('POST', '/kiosco/checar-sin-conexion', K, { ...malo, id_cliente: 'x' })).status, 400);
  assert.equal(await total(), antes + 1);
});

test('desfase de reloj de más de 5 minutos: se ajusta la hora y se marca para RH', async () => {
  // La tablet va 12 minutos adelantada: registró «hace 20 min» según su reloj.
  const r = sinConexion('7391', 'salida_comida', { antes_min: 20, reloj_min: 12 });
  const env = await api('POST', '/kiosco/checar-sin-conexion', K, r);
  assert.equal(env.status, 201);
  const e = await evento(env.body.id);
  assert.ok(e.datos.banderas.includes('hora_dispositivo_no_cuadra'));
  assert.ok(Math.abs(new Date(e.hora) - (Date.now() - 20 * 60000)) < 10000, 'hora corregida con el desfase medido al enviar');
  assert.ok(Math.abs(e.datos.desfase_reloj_s + 12 * 60) < 10);
  const alertas = (await api('GET', '/rh/resumen', RH)).body.alertas;
  assert.ok(alertas.some((a) => a.codigo === 'hora_dispositivo_no_cuadra' && a.empleado_id === pedro.id));
  // 4 minutos de desfase todavía cuadran.
  const ok = await api('POST', '/kiosco/checar-sin-conexion', K, sinConexion('7391', 'regreso_comida', { antes_min: 10, reloj_min: 4 }));
  assert.deepEqual((await evento(ok.body.id)).datos.banderas, ['sin_conexion']);
});

test('lo que no se puede aplicar no se pierde: queda una nota para RH y la tablet lo da por enviado', async () => {
  const desconocido = await api('POST', '/kiosco/checar-sin-conexion', K, sinConexion('9999', 'entrada'));
  assert.equal(desconocido.status, 201);
  assert.deepEqual([desconocido.body.resultado, desconocido.body.motivo], ['no_aplicado', 'pin_desconocido']);
  const n = await evento(desconocido.body.id);
  assert.deepEqual([n.clase, n.empleado_id, n.datos.asunto], ['nota', null, 'sin_conexion_no_aplicado']);
  assert.ok(!JSON.stringify(n.datos).includes('9999'), 'el PIN equivocado tampoco se guarda');
  assert.equal((await api('POST', '/kiosco/checar-sin-conexion', K, sinConexion('5555', 'entrada'))).body.motivo, 'no_registra');
  assert.equal((await api('POST', '/kiosco/checar-sin-conexion', K, sinConexion('7391', 'entrada', { antes_min: 8 * 24 * 60 }))).body.motivo, 'vencido');
  const alertas = (await api('GET', '/rh/resumen', RH)).body.alertas.filter((a) => a.codigo === 'sin_conexion_no_aplicado');
  assert.equal(alertas.length, 3);
  assert.match(alertas[0].mensaje, /no corresponde a nadie/);
  assert.equal((await api('GET', '/rh/resumen', RHB)).body.alertas.filter((a) => a.codigo === 'sin_conexion_no_aplicado').length, 0, 'no se ve en otra empresa');

  // Aislamiento: el mismo PIN en la tablet de la empresa B es Ana, nunca Juan.
  const b = await api('POST', '/kiosco/checar-sin-conexion', KB, sinConexion('4826', 'entrada'));
  const e = await evento(b.body.id);
  assert.deepEqual([e.empresa_id, e.empleado_id], [2, ana.id]);
});

test('bitácora en papel: evidencia obligatoria, horas marcadas como alternas, sin duplicar y con la hora de captura aparte', async () => {
  const fecha = hace(2);
  const base1 = { empleado_id: juan.id, fecha, entrada: '08:05', salida_comida: '14:00', regreso_comida: '14:45', salida: '17:10', generado_en: `${fecha}T08:00`, motivo: 'Sin luz' };
  assert.equal((await api('POST', '/rh/registro-alterno', RH, base1)).status, 400, 'sin la foto de la hoja no se captura');
  assert.equal((await api('POST', '/rh/registro-alterno', RH, { ...base1, evidencia: HOJA, motivo: '' })).status, 400);
  assert.equal((await api('POST', '/rh/registro-alterno', RH, { ...base1, evidencia: HOJA, generado_en: '' })).status, 400);
  assert.equal((await api('POST', '/rh/registro-alterno', RH, { ...base1, evidencia: HOJA, fecha: sumarDias(hoy(), 1) })).status, 400, 'fecha futura');
  assert.equal((await api('POST', '/rh/registro-alterno', RH, { ...base1, evidencia: HOJA, salida_comida: '07:00' })).status, 400, 'horas sin orden posible');
  assert.equal((await api('POST', '/rh/registro-alterno', RH, { ...base1, evidencia: 'data:text/plain;base64,aG9sYQ==' })).status, 400);
  assert.equal((await api('POST', '/rh/registro-alterno', RH, { ...base1, evidencia: HOJA, empleado_id: ana.id })).status, 404, 'trabajador de otra empresa');
  assert.equal((await api('POST', '/rh/registro-alterno', RH, { ...base1, evidencia: HOJA, empleado_id: exento.id })).status, 422);

  const r = await api('POST', '/rh/registro-alterno', RHN, { ...base1, evidencia: HOJA });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.eventos.map((e) => e.tipo), ['entrada', 'salida_comida', 'regreso_comida', 'salida']);
  const e = await evento(r.body.eventos[0].id);
  assert.equal(e.clase, 'checada');
  assert.deepEqual([e.datos.origen, e.datos.alterno, e.datos.categoria], ['papel', true, 'falla_tecnica']);
  assert.equal(new Date(e.hora).toISOString(), new Date(inicioDelDiaLocal(fecha, Z).getTime() + (8 * 60 + 5) * 60000).toISOString());
  assert.equal(e.datos.captura.generado_en, new Date(inicioDelDiaLocal(fecha, Z).getTime() + 8 * 3600000).toISOString(), 'cuándo se llenó la hoja');
  assert.ok(new Date(e.hora_servidor) - new Date(e.hora) > 24 * 3600000, 'cuándo se capturó: la hora del servidor');
  assert.deepEqual([e.datos.captura.capturado_por, e.datos.captura.motivo, e.datos.captura.dias_atraso], ['Rita RH', 'Sin luz', 2]);
  assert.match(e.datos.evidencia.foto_sha256, /^[0-9a-f]{64}$/);
  const nota = await evento(r.body.nota);
  assert.deepEqual([nota.datos.asunto, nota.datos.fecha, nota.datos.eventos], ['registro_alterno', fecha, r.body.eventos.map((x) => x.id)]);
  assert.equal(nota.datos.evidencia_sha256, e.datos.evidencia.foto_sha256);

  // Lo que ya está registrado ese día no se duplica.
  const dup = await api('POST', '/rh/registro-alterno', RH, { ...base1, evidencia: HOJA, entrada: '', salida_comida: '', regreso_comida: '' });
  assert.equal(dup.status, 409);
  assert.match(dup.body.error, /ya tiene salida/);

  // Turno que cruza la medianoche: la salida cae al día siguiente.
  const noche = await api('POST', '/rh/registro-alterno', RH, { empleado_id: pedro.id, fecha: hace(4), entrada: '22:00', salida: '06:00', generado_en: `${hace(4)}T21:50`, motivo: 'Tablet descompuesta', evidencia: HOJA });
  assert.equal(noche.status, 201);
  assert.equal(new Date(noche.body.eventos[1].hora) - new Date(noche.body.eventos[0].hora), 8 * 3600000);

  const lista = (await api('GET', '/rh/registro-alterno', RH)).body;
  assert.equal(lista.dias_max, 15);
  assert.deepEqual(lista.registros.map((x) => x.empleado).sort(), ['Juan Papel', 'Pedro Tablet']);
  assert.equal((await api('GET', '/rh/registro-alterno', RHB)).body.registros.length, 0, 'aislamiento');
  assert.equal((await verificarCadena(db, 1)).integra, true);
});

test('más de 15 días de atraso: solo un administrador, escribiendo por qué lo autoriza', async () => {
  const fecha = hace(20);
  const datos = { empleado_id: juan.id, fecha, entrada: '09:00', salida: '18:00', generado_en: `${fecha}T08:55`, motivo: 'Sin luz', evidencia: HOJA };
  const rh = await api('POST', '/rh/registro-alterno', RHN, datos);
  assert.equal(rh.status, 403);
  assert.equal(rh.body.requiere_autorizacion, true);
  const sinMotivo = await api('POST', '/rh/registro-alterno', RH, datos);
  assert.equal(sinMotivo.status, 400);
  assert.equal(sinMotivo.body.requiere_autorizacion, true);
  const ok = await api('POST', '/rh/registro-alterno', RH, { ...datos, autorizacion: 'La hoja estaba en la sucursal y llegó hasta hoy' });
  assert.equal(ok.status, 201);
  const e = await evento(ok.body.eventos[0].id);
  assert.deepEqual([e.datos.captura.dias_atraso, e.datos.captura.autorizado_por], [20, 'Admin A']);
  assert.match(e.datos.captura.autorizacion, /sucursal/);
  // Con 15 días exactos todavía lo captura RH.
  const quince = await api('POST', '/rh/registro-alterno', RHN, { ...datos, fecha: hace(15), generado_en: `${hace(15)}T08:55` });
  assert.equal(quince.status, 201);
});

test('aparece en la firma semanal: la semana enviada cambia y el nuevo resumen marca el día capturado en papel', async () => {
  const pasado = sumarDias(lunesDe(hoy()), -7);
  const martes = sumarDias(pasado, 1);
  const miercoles = sumarDias(pasado, 2);
  const a = (fecha, hhmm) => new Date(inicioDelDiaLocal(fecha, Z).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000);
  for (const [tipo, h] of [['entrada', '09:00'], ['salida', '17:00']]) {
    await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: pedro.id, clase: 'checada', hora: a(martes, h), datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] } }));
  }
  const env = await api('POST', '/rh/firmas/enviar', RH, { semana: pasado, empleado_id: pedro.id });
  const primero = env.body.enviados.find((x) => x.empleado_id === pedro.id) ?? env.body.enviados[0];
  assert.ok(primero, JSON.stringify(env.body));
  assert.ok(await resumenVigente(db, await resumenParaFirmar(db, primero.resumen_id)));

  const r = await api('POST', '/rh/registro-alterno', RH, { empleado_id: pedro.id, fecha: miercoles, entrada: '08:50', salida: '17:20', generado_en: `${miercoles}T08:40`, motivo: 'Sin luz', evidencia: HOJA });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(await resumenVigente(db, await resumenParaFirmar(db, primero.resumen_id)), false, 'el resumen viejo ya no se puede firmar');

  const env2 = await api('POST', '/rh/firmas/enviar', RH, { semana: pasado, empleado_id: pedro.id });
  const nuevo = env2.body.enviados[0].resumen;
  const dia = nuevo.detalle.find((x) => x.fecha === miercoles);
  assert.deepEqual([dia.entrada, dia.salida, dia.alterno], ['08:50', '17:20', true]);
  assert.equal(nuevo.detalle.find((x) => x.fecha === martes).alterno, undefined, 'solo el día capturado en papel');
});

test('formato en papel para imprimir: personas del centro, renglones en blanco y nada de otra empresa', async () => {
  const r = await fetch(`${base}/rh/formato-papel`, { headers: RH });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  const t = await textoPdf(Buffer.from(await r.arrayBuffer()));
  for (const s of ['Bitácora de registro de jornada en papel', 'Juan Papel', 'Pedro Tablet', 'Sin luz', 'Firma del trabajador', '15 días', '[TEXTO LEGAL PENDIENTE – ABOGADO]']) assert.ok(t.includes(s), s);
  assert.ok(!t.includes('Elena Exenta'), 'quien no registra no aparece');
  assert.ok(!t.includes('Ana B'));
  const centroB = (await api('GET', '/rh/centros', RHB)).body[0].id;
  assert.equal((await fetch(`${base}/rh/formato-papel?centro_id=${centroB}`, { headers: RH })).status, 404);
});
