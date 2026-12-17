// Capacitación, contratos y panel «Cumplimiento STPS» (lineamientos de la STPS, fase 7): constancia con PIN en la
// tablet y con NIP en Mi checador, capacitación presencial, contrato ajustado, porcentajes, pendientes con su enlace y
// aislamiento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento, verificarCadena } from '../src/lib/cadena.js';
import { fechaLocal, sumarDias } from '../src/lib/jornada.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { FRASE_CONSTANCIA, VERSION_GUIA } from '../src/documentos/guia.js';
import { VERSION_DOCUMENTOS } from '../src/documentos/convenio.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const Z = 'America/Mexico_City';
const PDF = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 contrato firmado').toString('base64')}`;
let db, server, base, dir, RH, RHB, K, KB, juan, ana, luis, elena, carla, tokenAna;
const hoy = () => fechaLocal(new Date(), Z);
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: 'clave-larga-1' })).body.token });
const notas = async (asunto) => (await db.query(`SELECT empresa_id, empleado_id, datos FROM bitacora WHERE datos->>'asunto' = $1 ORDER BY id`, [asunto])).rows;
const panel = async (h = RH) => (await api('GET', '/rh/cumplimiento', h)).body;
const de = (p, id) => p.trabajadores.find((t) => t.id === id);

/** Convenio firmado con una versión dada del aviso de privacidad. */
async function firmarConvenio(empleadoId, version) {
  const documentos = ['convenio_registro', 'aviso_privacidad'].map((clave) => ({ clave, titulo: clave, version, hash: 'a'.repeat(64) }));
  const env = await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: empleadoId, clase: 'convenio_enviado', datos: { version, documentos, hash_documentos: 'b'.repeat(64) } }));
  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: 1, empleado_id: empleadoId, clase: 'convenio_firmado',
    datos: { convenio_id: env.id, version, documentos: [{ clave: 'convenio_registro', version }, { clave: 'aviso_privacidad', version }] },
  }));
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'capacitacion-'));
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
  const alta = (h, numero, nombre, pin, extra = {}) => api('POST', '/rh/empleados', h, { numero, nombre, modalidad: 'presencial', pin, enviar_convenio: false, ...extra });
  juan = (await alta(RH, '1', 'Juan Tablet', '4826')).body;
  ana = (await alta(RH, '2', 'Ana Celular', '7391', { modalidad: 'home_office' })).body;
  luis = (await alta(RH, '3', 'Luis Presencial', '2468')).body;
  elena = (await alta(RH, '4', 'Elena Exenta', '5555', { exento: true, motivo_exencion: 'confianza', registro_voluntario: false })).body;
  carla = (await alta(RHB, '1', 'Carla B', '4826')).body; // mismo PIN en otra empresa
  assert.ok(elena?.id && carla?.id);
  const q = await api('POST', `/rh/empleados/${ana.id}/vincular`, RH);
  tokenAna = (await api('POST', '/yo/vincular', J, { token: q.body.url.split('/v/')[1] })).body.token;
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('la guía tiene versión, huella, la frase de la constancia y el plazo de aclaración de la empresa', async () => {
  const g = (await api('GET', '/kiosco/guia', K)).body;
  assert.equal(g.version, VERSION_GUIA);
  assert.equal(g.frase, FRASE_CONSTANCIA);
  assert.match(g.hash, /^[0-9a-f]{64}$/);
  assert.ok(g.pantallas.length >= 3 && g.pantallas.length <= 4);
  assert.ok(JSON.stringify(g.pantallas).includes('15 días'));
  assert.ok(!JSON.stringify(g.pantallas).includes('diagnóstico') || JSON.stringify(g.pantallas).includes('Nunca tu diagnóstico'));
  await api('PATCH', '/rh/empresa', RH, { dias_aclaracion: 20 });
  const g2 = (await api('GET', '/kiosco/guia', K)).body;
  assert.ok(JSON.stringify(g2.pantallas).includes('20 días'));
  assert.notEqual(g2.hash, g.hash, 'la huella cambia con el texto');
  await api('PATCH', '/rh/empresa', RH, { dias_aclaracion: 15 });
  assert.equal((await api('GET', '/kiosco/guia', { ...J, 'x-kiosco-token': 'otro' })).status, 401);
});

test('constancia en la tablet: con PIN, con fecha, canal y versión; nunca la de otra empresa', async () => {
  const g = (await api('GET', '/kiosco/guia', K)).body;
  assert.equal((await api('POST', '/kiosco/capacitacion', K, { pin: '0000', version: g.version, hash: g.hash })).status, 404);
  assert.equal((await api('POST', '/kiosco/capacitacion', K, { pin: '4826', version: g.version, hash: 'x' })).status, 409, 'si la guía cambió, la vuelve a ver');
  const r = await api('POST', '/kiosco/capacitacion', K, { pin: '4826', version: g.version, hash: g.hash });
  assert.equal(r.status, 201);
  assert.equal(r.body.empleado.nombre, 'Juan Tablet');
  const [n] = await notas('capacitacion');
  assert.deepEqual([n.empresa_id, n.empleado_id, n.datos.canal, n.datos.metodo, n.datos.version_guia, n.datos.hash_guia, n.datos.frase],
    [1, juan.id, 'tablet', 'pin', VERSION_GUIA, g.hash, FRASE_CONSTANCIA]);
  assert.ok(!JSON.stringify(n.datos).includes('4826'), 'el PIN no se guarda');
  // El mismo PIN en la tablet de la empresa B es Carla.
  const gb = (await api('GET', '/kiosco/guia', KB)).body;
  const b = await api('POST', '/kiosco/capacitacion', KB, { pin: '4826', version: gb.version, hash: gb.hash });
  assert.equal(b.body.empleado.nombre, 'Carla B');
  assert.equal(de(await panel(), juan.id).capacitacion.canal, 'tablet');
  assert.equal(de(await panel(RHB), carla.id).capacitacion.canal, 'tablet');
  assert.equal((await panel(RHB)).trabajadores.length, 1, 'el panel de B solo ve a B');
});

test('constancia en Mi checador: con el NIP de firma; sin NIP pide crearlo', async () => {
  const D = { ...J, 'x-dispositivo-token': tokenAna };
  const g = (await api('GET', '/yo/guia', D)).body;
  assert.deepEqual([g.constancia, g.tiene_nip], [null, false]);
  const sinNip = await api('POST', '/yo/capacitacion', D, { nip: '135790', version: g.version, hash: g.hash });
  assert.equal(sinNip.status, 409);
  assert.equal(sinNip.body.sin_nip, true);
  assert.equal((await api('POST', '/yo/nip', D, { nip: '135790' })).status, 201);
  assert.equal((await api('POST', '/yo/capacitacion', D, { nip: '000000', version: g.version, hash: g.hash })).status, 403, 'NIP incorrecto');
  const ok = await api('POST', '/yo/capacitacion', D, { nip: '135790', version: g.version, hash: g.hash });
  assert.equal(ok.status, 201);
  const g2 = (await api('GET', '/yo/guia', D)).body;
  assert.deepEqual([g2.constancia.canal, g2.constancia.version, g2.constancia.fecha], ['app', VERSION_GUIA, hoy()]);
  assert.equal((await api('GET', '/yo/guia', J)).status, 401);
});

test('capacitación presencial y contrato ajustado: validaciones, archivo y aislamiento', async () => {
  const datos = { fecha: hoy(), instructor: 'Marta de RH', asistentes: [luis.id] };
  assert.equal((await api('POST', '/rh/capacitaciones', RH, { ...datos, instructor: '' })).status, 400);
  assert.equal((await api('POST', '/rh/capacitaciones', RH, { ...datos, asistentes: [] })).status, 400);
  assert.equal((await api('POST', '/rh/capacitaciones', RH, { ...datos, fecha: sumarDias(hoy(), 1) })).status, 400);
  assert.equal((await api('POST', '/rh/capacitaciones', RH, { ...datos, asistentes: [luis.id, carla.id] })).status, 404, 'asistente de otra empresa');
  const r = await api('POST', '/rh/capacitaciones', RH, { ...datos, evidencia: PDF });
  assert.equal(r.status, 201);
  const p = await panel();
  assert.deepEqual([de(p, luis.id).capacitacion.modalidad, de(p, luis.id).capacitacion.instructor], ['presencial', 'Marta de RH']);
  assert.equal(p.capacitaciones[0].lista, true);
  const lista = await fetch(`${base}/rh/evidencia/${r.body.evento}`, { headers: RH });
  assert.equal(lista.status, 200);
  assert.equal((await fetch(`${base}/rh/evidencia/${r.body.evento}`, { headers: RHB })).status, 404, 'B no ve el archivo de A');

  assert.equal((await api('POST', `/rh/empleados/${juan.id}/contrato`, RH, { ajustado: true })).status, 400, 'falta la fecha');
  assert.equal((await api('POST', `/rh/empleados/${carla.id}/contrato`, RH, { ajustado: true, fecha: hoy() })).status, 404);
  const c = await api('POST', `/rh/empleados/${juan.id}/contrato`, RH, { ajustado: true, fecha: sumarDias(hoy(), -3), evidencia: PDF });
  assert.equal(c.status, 201);
  assert.deepEqual(de(await panel(), juan.id).contrato, { evento: c.body.evento, ajustado: true, fecha: sumarDias(hoy(), -3), archivo: true, registrado_por: 'RH A' });
  // Se puede volver a marcar como pendiente: la constancia anterior se conserva en la bitácora.
  await api('POST', `/rh/empleados/${juan.id}/contrato`, RH, { ajustado: false });
  assert.equal(de(await panel(), juan.id).contrato.ajustado, false);
  assert.equal((await notas('contrato_ajustado')).length, 2);
  await api('POST', `/rh/empleados/${juan.id}/contrato`, RH, { ajustado: true, fecha: hoy() });
  assert.equal((await verificarCadena(db, 1)).integra, true);
});

test('panel: categoría y fecha, porcentajes, aviso de privacidad y pendientes con su enlace', async () => {
  await firmarConvenio(juan.id, VERSION_DOCUMENTOS);
  await firmarConvenio(ana.id, '2026-01-v1');
  await db.query(`UPDATE empleados SET curp = NULL, puesto = NULL WHERE id = $1`, [luis.id]);
  const p = await panel();
  assert.equal(p.empresa.categoria, 'micro');
  assert.ok('dias_restantes' in p.empresa && 'desde' in p.empresa);
  assert.deepEqual(p.totales, { activos: 4, registran: 3 }, 'la exenta que no registra no cuenta para convenio, capacitación ni contrato');
  assert.deepEqual(p.porcentajes, { curp_y_puesto: 75, convenio: 67, capacitacion: 100, contrato: 33 });
  assert.deepEqual(de(p, juan.id).aviso, { version: VERSION_DOCUMENTOS, fecha: hoy(), vigente: true });
  assert.equal(de(p, ana.id).aviso.vigente, false);
  assert.equal(de(p, elena.id).registra, false);
  assert.equal(p.bitacora.integra, true);
  const por = Object.fromEntries(p.pendientes.map((x) => [x.codigo, x]));
  assert.deepEqual([por.datos.seccion, por.datos.nombres], ['empleados', ['Luis Presencial']]);
  assert.deepEqual([por.convenio.seccion, por.convenio.cuantos], ['empleados', 1]);
  assert.deepEqual([por.contrato.seccion, por.contrato.ancla, por.contrato.cuantos], ['cumplimiento', 'trabajadores', 2]);
  assert.deepEqual([por.aviso.seccion, por.aviso.nombres], ['empleados', ['Ana Celular']]);
  assert.equal(por.capacitacion, undefined, 'todos los que registran ya tienen constancia');
  assert.equal(por.aclaraciones, undefined);

  // Una aclaración pendiente aparece con enlace a Correcciones.
  const e = await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: juan.id, clase: 'checada', hora: new Date(Date.now() - 3600000), datos: { tipo: 'entrada', evidencia: {}, banderas: [] } }));
  await api('POST', '/rh/correcciones', RH, { empleado_id: juan.id, reemplaza: e.id, tipo: 'entrada', hora: new Date(Date.now() - 5400000).toISOString(), motivo: 'Llegué antes', solicitado_por: 'Juan' });
  const p2 = await panel();
  assert.deepEqual([p2.aclaraciones.pendientes, p2.pendientes.find((x) => x.codigo === 'aclaraciones').seccion], [1, 'correcciones']);
  assert.equal((await panel(RHB)).aclaraciones.pendientes, 0, 'aislamiento');
});

test('el expediente incluye la constancia de capacitación y el contrato', async () => {
  const r = await fetch(`${base}/rh/expediente.pdf?empleado_id=${juan.id}&desde=${sumarDias(hoy(), -7)}&hasta=${hoy()}`, { headers: RH });
  assert.equal(r.status, 200);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(await r.arrayBuffer()), useSystemFonts: false, disableFontFace: true }).promise;
  let t = '';
  for (let i = 1; i <= pdf.numPages; i++) t += ' ' + (await (await pdf.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ');
  t = t.replace(/\s+/g, ' ');
  assert.ok(t.includes('Constancia de capacitación'), 'capacitación');
  assert.ok(t.includes('Contrato ajustado al registro electrónico'), 'contrato');
});
