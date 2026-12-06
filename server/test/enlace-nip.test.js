// Firma por enlace con NIP: el NIP lo elige el trabajador (RH no lo ve), el enlace dura 7 días,
// antes del NIP solo se ve la empresa, y los NIP incorrectos bloquean (5) y cancelan (10) el enlace.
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

const J = { 'content-type': 'application/json' };
const Z = 'America/Mexico_City';
let db, server, base, raiz, dir, RH, RHB, K, KB, juan, luis, ana, pasado;
const api = async (m, p, h, b) => { const r = await fetch(base + p, { method: m, headers: h ?? J, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: 'clave-larga-1' })).body.token });
const notas = async (id, asunto) => (await db.query(`SELECT datos FROM bitacora WHERE empleado_id = $1 AND datos->>'asunto' = $2 ORDER BY id`, [id, asunto])).rows.map((r) => r.datos);
const token = (url) => url.split('/e/')[1];

async function semana(empresaId, empleadoId, rhh) {
  const a = (hhmm) => new Date(inicioDelDiaLocal(sumarDias(pasado, 1), Z).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000);
  for (const [tipo, h] of [['entrada', '09:00'], ['salida', '17:00']]) {
    await db.transaction((tx) => agregarEvento(tx, { empresa_id: empresaId, empleado_id: empleadoId, clase: 'checada', hora: a(h), datos: { tipo, evidencia: {}, banderas: [] } }));
  }
  return (await api('POST', '/rh/firmas/enviar', rhh, { semana: pasado, empleado_id: empleadoId })).body.enviados[0].resumen_id;
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'en-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true', APP_URL: 'https://codiwork.test' });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  raiz = `http://127.0.0.1:${server.address().port}`;
  base = `${raiz}/api`;
  pasado = sumarDias(lunesDe(fechaLocal(new Date(), Z)), -7);
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [`Empresa ${n}`]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `RH ${n}`, correo: `${n}@x.mx`, contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  }
  RH = await entrar('A@x.mx');
  RHB = await entrar('B@x.mx');
  K = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RH, { nombre: 'Entrada' })).body.token };
  KB = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RHB, { nombre: 'Puerta B' })).body.token };
  juan = (await api('POST', '/rh/empleados', RH, { numero: '1', nombre: 'Juan Pérez', modalidad: 'presencial', pin: '4826', telefono: '5512345678', enviar_convenio: false })).body;
  luis = (await api('POST', '/rh/empleados', RH, { numero: '2', nombre: 'Luis', modalidad: 'home_office', pin: '7391', enviar_convenio: false })).body;
  ana = (await api('POST', '/rh/empleados', RHB, { numero: '1', nombre: 'Ana', modalidad: 'presencial', pin: '4826', enviar_convenio: false })).body;
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('el NIP se crea en la tablet con el PIN; RH no lo ve; NIP obvio no', async () => {
  assert.equal((await api('POST', '/kiosco/nip', K, { pin: '4826', nip: '111111' })).status, 400, 'obvio');
  assert.equal((await api('POST', '/kiosco/nip', K, { pin: '4826', nip: '12345' })).status, 400, 'cinco dígitos');
  assert.equal((await api('POST', '/kiosco/nip', K, { pin: '0000', nip: '204857' })).status, 404, 'PIN incorrecto');
  assert.equal((await api('POST', '/kiosco/nip', K, { pin: '4826', nip: '204857' })).status, 201);
  assert.equal((await api('POST', '/kiosco/pendientes', K, { pin: '4826' })).body.empleado.tiene_nip, true);
  const lista = (await api('GET', '/rh/empleados', RH)).body;
  const j = lista.find((e) => e.id === juan.id);
  assert.equal(j.tiene_nip, true);
  assert.ok(!JSON.stringify(lista).includes('nip_hash') && !JSON.stringify(lista).includes('204857'), 'RH no ve el NIP ni su hash');
  const { rows: [e] } = await db.query(`SELECT nip_hash FROM empleados WHERE id = $1`, [juan.id]);
  assert.ok(e.nip_hash && !e.nip_hash.includes('204857'));
  assert.equal((await notas(juan.id, 'nip_creado'))[0].canal, 'tablet');
  // Ana (otra empresa) con el mismo PIN tiene su propio NIP, aparte.
  assert.equal((await api('POST', '/kiosco/pendientes', KB, { pin: '4826' })).body.empleado.tiene_nip, false);
});

test('enlace: solo la empresa antes del NIP, firma con NIP, una vez, y queda constancia de cada paso', async () => {
  const resumenId = await semana(1, juan.id, RH);
  const en = await api('POST', '/rh/enlaces', RH, { tipo: 'semana', referencia: resumenId });
  assert.equal(en.status, 201);
  assert.ok(en.body.url.startsWith('https://codiwork.test/e/'));
  assert.ok(en.body.whatsapp_url.startsWith('https://wa.me/525512345678?text='), 'abre WhatsApp de RH con el texto');
  assert.ok(decodeURIComponent(en.body.whatsapp_url).includes('NIP de firma'));
  const dias = (new Date(en.body.expira) - Date.now()) / 86400000;
  assert.ok(dias > 6.9 && dias <= 7, 'vence en 7 días');
  const t = token(en.body.url);

  // Redirección corta.
  const redir = await fetch(`${raiz}/e/${t}`, { redirect: 'manual' });
  assert.equal(redir.headers.get('location'), `/#/e/${t}`);

  const previo = await api('GET', `/enlace/${t}`);
  assert.deepEqual(Object.keys(previo.body).sort(), ['bloqueado', 'empresa', 'sin_nip', 'vence']);
  assert.equal(previo.body.empresa, 'Empresa A');
  assert.ok(!JSON.stringify(previo.body).includes('Juan'), 'sin nombre ni horas antes del NIP');

  assert.equal((await api('POST', `/enlace/${t}/abrir`, J, { nip: '999999' })).status, 403);
  const v = await api('POST', `/enlace/${t}/abrir`, J, { nip: '204857' });
  assert.equal(v.status, 200);
  assert.equal(v.body.empleado, 'Juan Pérez');
  assert.equal(v.body.vigente, true);
  assert.ok(v.body.resumen.detalle.length >= 1);

  assert.equal((await api('POST', `/enlace/${t}/confirmar`, J, { nip: '204857' })).status, 400, 'sin casilla');
  const f = await api('POST', `/enlace/${t}/confirmar`, J, { nip: '204857', acepto: true });
  assert.equal(f.status, 201);
  const { rows: [ev] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [f.body.evento]);
  assert.deepEqual([ev.datos.canal, ev.datos.metodo, ev.datos.enlace_id, ev.datos.version_resumen], ['enlace', 'nip', en.body.enlace_id, 2]);
  assert.ok(ev.datos.hash_resumen);
  assert.equal((await api('POST', `/enlace/${t}/confirmar`, J, { nip: '204857', acepto: true })).status, 410, 'ya respondido: el enlace se cierra');

  assert.equal((await api('POST', `/rh/enlaces/${en.body.enlace_id}/compartido`, RH, { medio: 'whatsapp' })).status, 201);
  assert.equal((await api('POST', `/rh/enlaces/${en.body.enlace_id}/compartido`, RH, { medio: 'copiado' })).status, 201);
  assert.equal((await api('POST', `/rh/enlaces/${en.body.enlace_id}/compartido`, RHB, { medio: 'copiado' })).status, 404, 'otra empresa no');
  assert.deepEqual((await notas(juan.id, 'enlace_compartido')).map((n) => n.medio), ['whatsapp', 'copiado']);
  assert.equal((await notas(juan.id, 'enlace_creado')).length, 1);
});

test('5 NIP incorrectos bloquean 15 min y avisan a RH; 10 en total cancelan el enlace', async () => {
  await db.query(`DELETE FROM enlaces_firma`); // aislar la alerta de la prueba anterior (tabla de trabajo, no bitácora)
  const resumenId = await semana(1, luis.id, RH);
  // Luis no pasa por la tablet: RH le da una clave temporal y él elige su NIP desde el enlace.
  const en = await api('POST', '/rh/enlaces', RH, { tipo: 'semana', referencia: resumenId });
  assert.equal(en.body.tiene_nip, false);
  assert.equal(en.body.whatsapp_url, null, 'sin teléfono: solo copiar');
  const t = token(en.body.url);
  assert.equal((await api('GET', `/enlace/${t}`)).body.sin_nip, true);
  const sinNip = await api('POST', `/enlace/${t}/abrir`, J, { nip: '204857' });
  assert.equal(sinNip.status, 409);
  assert.equal(sinNip.body.sin_nip, true);
  const cl = await api('POST', `/rh/empleados/${luis.id}/nip`, RH);
  assert.equal(cl.status, 201);
  assert.match(cl.body.clave, /^\d{8}$/);
  assert.equal((await api('POST', `/rh/empleados/${luis.id}/nip`, RHB)).status, 404, 'otra empresa no');
  assert.equal((await api('POST', `/enlace/${t}/crear-nip`, J, { clave: '00000000', nip: '583920' })).status, 403);
  assert.equal((await api('POST', `/enlace/${t}/crear-nip`, J, { clave: cl.body.clave, nip: '583920' })).status, 201);
  assert.equal((await api('POST', `/enlace/${t}/crear-nip`, J, { clave: cl.body.clave, nip: '111222' })).status, 410, 'la clave es de un solo uso');
  assert.equal((await notas(luis.id, 'nip_creado'))[0].canal, 'clave_temporal');

  for (let i = 0; i < 4; i++) assert.equal((await api('POST', `/enlace/${t}/abrir`, J, { nip: '000001' })).status, 403);
  assert.equal((await api('POST', `/enlace/${t}/abrir`, J, { nip: '000001' })).status, 429, 'quinto: bloqueo');
  assert.equal((await api('POST', `/enlace/${t}/abrir`, J, { nip: '583920' })).status, 429, 'bloqueado aunque sea correcto');
  assert.equal((await notas(luis.id, 'enlace_bloqueado')).length, 1);
  const alertas = (await api('GET', `/rh/resumen?semana=${pasado}`, RH)).body.alertas.filter((a) => a.codigo === 'enlace_nip');
  assert.equal(alertas.length, 1);
  assert.equal((await api('GET', `/rh/resumen?semana=${pasado}`, RHB)).body.alertas.filter((a) => a.codigo === 'enlace_nip').length, 0, 'la otra empresa no la ve');

  await db.query(`UPDATE enlaces_firma SET bloqueado_hasta = now() - interval '1 minute' WHERE id = $1`, [en.body.enlace_id]); // pasan los 15 min
  assert.equal((await api('POST', `/enlace/${t}/abrir`, J, { nip: '583920' })).status, 200);
  for (let i = 0; i < 4; i++) assert.equal((await api('POST', `/enlace/${t}/abrir`, J, { nip: '000001' })).status, 403);
  assert.equal((await api('POST', `/enlace/${t}/abrir`, J, { nip: '000001' })).status, 410, 'décimo en total: cancelado');
  assert.equal((await api('POST', `/enlace/${t}/abrir`, J, { nip: '583920' })).status, 410);
  assert.equal((await notas(luis.id, 'enlace_cancelado')).length, 1);
});

test('vencido, reemplazado, resumen viejo y otra persona: no se firma', async () => {
  const resumenId = (await db.query(`SELECT max(id) AS id FROM bitacora WHERE empleado_id = $1 AND clase = 'resumen_enviado'`, [luis.id])).rows[0].id;
  const a = token((await api('POST', '/rh/enlaces', RH, { tipo: 'semana', referencia: resumenId })).body.url);
  const b = await api('POST', '/rh/enlaces', RH, { tipo: 'semana', referencia: resumenId });
  assert.equal((await api('POST', `/enlace/${a}/abrir`, J, { nip: '583920' })).status, 410, 'el nuevo reemplaza al anterior');
  const tb = token(b.body.url);
  assert.equal((await api('POST', `/enlace/${tb}/abrir`, J, { nip: '204857' })).status, 403, 'el NIP de otra persona no sirve');

  await db.query(`UPDATE enlaces_firma SET expira = now() - interval '1 second' WHERE id = $1`, [b.body.enlace_id]);
  assert.equal((await api('POST', `/enlace/${tb}/abrir`, J, { nip: '583920' })).status, 410, 'vencido');

  const c = await api('POST', '/rh/enlaces', RH, { tipo: 'semana', referencia: resumenId });
  const tc = token(c.body.url);
  // Cambian sus registros: el resumen viejo ya no se firma.
  const h = new Date(inicioDelDiaLocal(sumarDias(pasado, 3), Z).getTime() + 9 * 3600000);
  await db.transaction((tx) => agregarEvento(tx, { empresa_id: 1, empleado_id: luis.id, clase: 'checada', hora: h, datos: { tipo: 'entrada', evidencia: {}, banderas: [] } }));
  assert.equal((await api('POST', `/enlace/${tc}/abrir`, J, { nip: '583920' })).body.vigente, false);
  assert.equal((await api('POST', `/enlace/${tc}/confirmar`, J, { nip: '583920', acepto: true })).status, 409);
  // Objetar sí se puede.
  assert.equal((await api('POST', `/enlace/${tc}/objetar`, J, { nip: '583920', motivo: 'Me falta el miércoles' })).status, 201);

  // RH de otra empresa no puede pedir enlaces de esta.
  assert.equal((await api('POST', '/rh/enlaces', RHB, { tipo: 'semana', referencia: resumenId })).status, 404);
});

test('convenio por enlace: cada documento aceptado, con NIP; restablecer invalida el NIP anterior', async () => {
  const c = (await api('POST', `/rh/empleados/${juan.id}/convenio-tablet`, RH)).body.convenio_id;
  const en = await api('POST', '/rh/enlaces', RH, { tipo: 'convenio', referencia: c });
  const t = token(en.body.url);
  const v = await api('POST', `/enlace/${t}/abrir`, J, { nip: '204857' });
  assert.equal(v.body.tipo, 'convenio');
  const claves = v.body.documentos.map((d) => d.clave);
  assert.ok(v.body.documentos.every((d) => d.version));
  assert.equal((await api('POST', `/enlace/${t}/firmar-convenio`, J, { nip: '204857', aceptados: claves.slice(0, 1) })).status, 400);
  const f = await api('POST', `/enlace/${t}/firmar-convenio`, J, { nip: '204857', aceptados: claves });
  assert.equal(f.status, 201);
  const { rows: [ev] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [f.body.evento]);
  assert.equal(ev.datos.canal, 'enlace');
  assert.ok(ev.datos.documentos.every((d) => d.version && d.hash));

  // RH restablece el NIP de Juan: el anterior ya no sirve y no puede verlo.
  const cl = await api('POST', `/rh/empleados/${juan.id}/nip`, RH);
  assert.ok(!JSON.stringify(cl.body).includes('204857'));
  const resumenId = (await db.query(`SELECT max(id) AS id FROM bitacora WHERE empleado_id = $1 AND clase = 'resumen_enviado'`, [juan.id])).rows[0].id;
  const r2 = await api('POST', '/rh/enlaces', RH, { tipo: 'semana', referencia: resumenId });
  assert.equal(r2.status, 409, 'esa semana ya estaba firmada');
  const nueva = await api('POST', '/kiosco/nip', K, { pin: '4826', nip: '730215' });
  assert.equal(nueva.status, 201);
  assert.equal((await api('POST', `/enlace/${t}/crear-nip`, J, { clave: cl.body.clave, nip: '999000' })).status, 410, 'el enlace ya se usó');
  assert.equal((await notas(juan.id, 'nip_restablecido'))[0].registrado_por, 'RH A');
  assert.equal((await notas(juan.id, 'nip_cambiado')).length, 0, 'tras restablecer, es uno nuevo');
  assert.equal((await notas(juan.id, 'nip_creado')).length, 2);
});
