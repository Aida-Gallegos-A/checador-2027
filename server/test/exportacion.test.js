// Exportación (lineamientos de la STPS): JSON con schema_version, CSV con BOM (jornadas, incidencias, historial de
// cambios), PDF y documento para la autoridad (ZIP con manifiesto SHA-256 registrado en la bitácora). Filtros por centro,
// trabajador y periodo, y aislamiento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento, verificarCadena } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from '../src/lib/jornada.js';
import { festivo } from '../src/lib/incidencias.js';
import { crc32 } from '../src/lib/zip.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const Z = 'America/Mexico_City';
const sha = (b) => createHash('sha256').update(b).digest('hex');
let db, server, base, dir, RH, RHB, ana, beto, carla, c1, c2, cB, lunes, incap, comision;
const dia = (n) => sumarDias(lunes, n);
const api = async (m, p, h, b) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined });
  const tipo = r.headers.get('content-type') ?? '';
  const body = tipo.includes('json') ? await r.json() : tipo.includes('text') ? Buffer.from(await r.arrayBuffer()).toString('utf8') : Buffer.from(await r.arrayBuffer());
  return { status: r.status, body, headers: r.headers };
};
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: 'clave-larga-1' })).body.token });
const checar = (empresa, empleado, fecha, hhmm, tipo) => db.transaction((tx) => agregarEvento(tx, {
  empresa_id: empresa, empleado_id: empleado, clase: 'checada',
  hora: new Date(inicioDelDiaLocal(fecha, Z).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000),
  datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] },
}));
const q = (o) => new URLSearchParams({ desde: lunes, hasta: dia(6), ...o }).toString();
function leerZip(b) {
  const fin = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const out = {};
  let p = b.readUInt32LE(fin + 16);
  for (let i = 0; i < b.readUInt16LE(fin + 10); i++) {
    const [metodo, crc, comp, ln, le, lc, pos] = [b.readUInt16LE(p + 10), b.readUInt32LE(p + 16), b.readUInt32LE(p + 20), b.readUInt16LE(p + 28), b.readUInt16LE(p + 30), b.readUInt16LE(p + 32), b.readUInt32LE(p + 42)];
    const nombre = b.subarray(p + 46, p + 46 + ln).toString();
    const ini = pos + 30 + b.readUInt16LE(pos + 26) + b.readUInt16LE(pos + 28);
    const crudo = b.subarray(ini, ini + comp);
    out[nombre] = metodo ? inflateRawSync(crudo) : crudo;
    assert.equal(crc32(out[nombre]), crc, nombre);
    p += 46 + ln + le + lc;
  }
  return out;
}
async function textoPdf(buf) {
  const pdf = await getDocument({ data: new Uint8Array(buf), useSystemFonts: false, disableFontFace: true }).promise;
  let t = '';
  for (let i = 1; i <= pdf.numPages; i++) t += ' ' + (await (await pdf.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ');
  return t.replace(/\s+/g, ' ');
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'exportacion-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true' });
  delete process.env.SIMULAR_ANIO;
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  lunes = sumarDias(lunesDe(fechaLocal(new Date(), Z)), -7);
  while ([0, 1, 2, 3, 4].some((n) => festivo(dia(n)))) lunes = sumarDias(lunes, -7);
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre, rfc, registro_patronal) VALUES ($1, $2, 'Y5412345109')`, [`Empresa ${n}`, `EMP0101${i}1AA${i}`]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `RH ${n}`, correo: `${n}@x.mx`, contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  }
  RH = await entrar('A@x.mx');
  RHB = await entrar('B@x.mx');
  c1 = (await api('POST', '/rh/centros', RH, { nombre: 'Planta Norte', registro_patronal: 'A1234567890' })).body.id;
  c2 = (await api('POST', '/rh/centros', RH, { nombre: 'Planta Sur' })).body.id;
  cB = (await api('POST', '/rh/centros', RHB, { nombre: 'Puerta B' })).body.id;
  const alta = (h, numero, nombre, centro) => api('POST', '/rh/empleados', h, { numero, nombre, modalidad: 'presencial', hora_entrada: '09:00', dias_descanso: [0], centro_id: centro, enviar_convenio: false });
  ana = (await alta(RH, '1', 'Ana Norte', c1)).body;
  beto = (await alta(RH, '2', 'Beto Sur', c2)).body;
  carla = (await alta(RHB, '1', 'Carla Ajena', cB)).body;
  await db.query(`UPDATE empleados SET creado_en = now() - interval '60 days'`);
  for (const [emp, e] of [[ana.id, 1], [beto.id, 1], [carla.id, 2]]) {
    await checar(e, emp, dia(0), '09:00', 'entrada');
    await checar(e, emp, dia(0), '14:00', 'salida_comida');
    await checar(e, emp, dia(0), '15:00', 'regreso_comida');
    await checar(e, emp, dia(0), '18:00', 'salida');
  }
  // Ana olvidó checar su salida el martes: corrección aprobada.
  await checar(1, ana.id, dia(1), '09:00', 'entrada');
  const sol = await api('POST', '/rh/correcciones', RH, { empleado_id: ana.id, tipo: 'salida', hora: new Date(inicioDelDiaLocal(dia(1), Z).getTime() + 17 * 3600000).toISOString(), motivo: 'Olvidó checar', solicitado_por: 'RH A' });
  await api('POST', `/rh/correcciones/${sol.body.id}/decidir`, RH, { aprobar: true, decidido_por: 'RH A' });
  incap = (await api('POST', '/rh/incidencias', RH, { empleado_id: ana.id, tipo: 'incapacidad', tipo_incapacidad: 'maternidad', folio: 'MT998877', desde: dia(2) })).body.id;
  comision = (await api('POST', '/rh/incidencias', RH, { empleado_id: ana.id, tipo: 'comision', motivo: 'Visita a proveedor', desde: dia(3) })).body.id;
  await api('POST', `/rh/incidencias/${comision}/cancelar`, RH, { motivo: 'Se canceló el viaje' });
  await api('PATCH', `/rh/empleados/${ana.id}`, RH, { puesto: 'Supervisora' });
  await api('POST', '/rh/incidencias', RHB, { empleado_id: carla.id, tipo: 'vacaciones', desde: dia(2) });
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('filtros: periodo obligatorio y máximo, centro y trabajador de la propia empresa, formato válido', async () => {
  assert.equal((await api('GET', '/rh/exportar?formato=json', RH)).status, 400);
  assert.equal((await api('GET', `/rh/exportar?formato=json&desde=${dia(6)}&hasta=${lunes}`, RH)).status, 400);
  assert.equal((await api('GET', `/rh/exportar?formato=json&desde=2025-01-01&hasta=2026-12-31`, RH)).status, 400, 'más de 400 días');
  assert.equal((await api('GET', `/rh/exportar?${q({ formato: 'xml' })}`, RH)).status, 400);
  assert.equal((await api('GET', `/rh/exportar?${q({ formato: 'json', centro_id: cB })}`, RH)).status, 404, 'centro de otra empresa');
  assert.equal((await api('GET', `/rh/exportar?${q({ formato: 'json', empleado_id: carla.id })}`, RH)).status, 404, 'trabajador de otra empresa');
});

test('JSON: schema_version, datos de la STPS, filtros y nada de otra empresa', async () => {
  const r = await api('GET', `/rh/exportar?${q({ formato: 'json' })}`, RH);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /attachment/);
  const d = r.body;
  assert.equal(d.schema_version, '1.0');
  assert.deepEqual(d.empresa, { razon_social: 'Empresa A', rfc: 'EMP010101AA0', registro_patronal: 'Y5412345109' });
  assert.deepEqual(d.trabajadores.map((t) => t.nombre).sort(), ['Ana Norte', 'Beto Sur']);
  assert.ok(!JSON.stringify(d).includes('Carla'), 'nada de la empresa B');
  const a = d.trabajadores.find((t) => t.id === ana.id);
  assert.deepEqual([a.centro, a.registro_patronal, a.registro, a.puesto], ['Planta Norte', 'A1234567890', 'obligatorio', 'Supervisora']);
  assert.match(a.curp, /^[A-Z]{4}\d{6}/);
  const lun = a.jornadas.find((j) => j.fecha === dia(0));
  assert.deepEqual([lun.inicio, lun.termino, lun.descanso_min, lun.trabajado_min, lun.ordinarias_min, lun.excedente_diario_min], ['09:00', '18:00', 60, 480, 480, 0]);
  assert.deepEqual(a.jornadas.find((j) => j.fecha === dia(1)).correcciones, ['olvido']);
  assert.equal(a.jornadas.find((j) => j.fecha === dia(2)).incidencia, 'incapacidad');
  assert.ok(a.semanas.length >= 1 && a.semanas[0].horas_ordinarias > 0);
  assert.ok(d.registros.some((x) => x.origen === 'correccion' && x.trabajador_id === ana.id));
  const inc = d.incidencias.find((i) => i.evento === incap);
  assert.deepEqual([inc.tipo_incapacidad, inc.folio, inc.nota, inc.cancelada], ['maternidad', 'MT998877', null, null]);
  assert.equal(d.incidencias.find((i) => i.evento === comision).cancelada.motivo, 'Se canceló el viaje');
  assert.ok(d.cambios.some((c) => c.tipo === 'cambio_empleado' && c.campo === 'puesto' && c.antes === 'Puesto de prueba' && c.despues === 'Supervisora'));
  assert.ok(d.cambios.some((c) => c.tipo === 'correccion_aprobada' && c.categoria === 'olvido' && c.por === 'RH A'));
  assert.equal(d.integridad.cadena_integra, true);

  const porCentro = (await api('GET', `/rh/exportar?${q({ formato: 'json', centro_id: c2 })}`, RH)).body;
  assert.deepEqual(porCentro.trabajadores.map((t) => t.nombre), ['Beto Sur']);
  assert.equal(porCentro.filtros.centro.nombre, 'Planta Sur');
  assert.ok(!porCentro.incidencias.length && !porCentro.registros.some((x) => x.trabajador_id === ana.id));
  const porTrabajador = (await api('GET', `/rh/exportar?${q({ formato: 'json', empleado_id: ana.id })}`, RH)).body;
  assert.deepEqual(porTrabajador.trabajadores.map((t) => t.nombre), ['Ana Norte']);
  assert.ok(porTrabajador.cambios.every((c) => c.trabajador_id === ana.id));
  const soloLunes = (await api('GET', `/rh/exportar?formato=json&desde=${lunes}&hasta=${lunes}`, RH)).body;
  assert.ok(soloLunes.trabajadores.every((t) => t.jornadas.every((j) => j.fecha === lunes)), 'solo el periodo');
});

test('CSV con BOM: jornadas, incidencias e historial de cambios por separado', async () => {
  const j = await api('GET', `/rh/exportar?${q({ formato: 'csv' })}`, RH);
  assert.equal(j.status, 200);
  assert.ok(j.body.startsWith('﻿'), 'UTF-8 con BOM para Excel');
  assert.match(j.headers.get('content-disposition'), /codiwork-jornadas-/);
  const [cab, ...filas] = j.body.slice(1).split('\r\n');
  assert.match(cab, /"numero","trabajador","curp","puesto","centro","registro_patronal","registro","fecha","inicio","termino","descanso_min"/);
  assert.ok(filas.some((f) => f.includes('"Ana Norte"') && f.includes(`"${dia(0)}"`) && f.includes('"09:00","18:00","60","480"')));
  const i = await api('GET', `/rh/exportar?${q({ formato: 'incidencias' })}`, RH);
  assert.ok(i.body.startsWith('﻿'));
  assert.match(i.body, /"Incapacidad \(IMSS\)".*"Maternidad","MT998877"/);
  assert.match(i.body, /"cancelada".*"Se canceló el viaje"/);
  const c = await api('GET', `/rh/exportar?${q({ formato: 'cambios' })}`, RH);
  assert.ok(c.body.startsWith('﻿'));
  assert.match(c.body, /"cambio_empleado","","puesto","Puesto de prueba","Supervisora"/);
  assert.match(c.body, /"correccion_aprobada","Olvido de registro","salida"/);
  for (const x of [j, i, c]) assert.ok(!x.body.includes('Carla'));
  const notas = (await db.query(`SELECT datos FROM bitacora WHERE empresa_id = 1 AND datos->>'asunto' = 'exportacion_registro'`)).rows;
  assert.ok(notas.length >= 3, 'cada descarga queda en la bitácora');
});

test('PDF legible con los datos de cada trabajador', async () => {
  const r = await api('GET', `/rh/exportar?${q({ formato: 'pdf', centro_id: c1 })}`, RH);
  assert.equal(r.status, 200);
  const t = await textoPdf(r.body);
  assert.match(t, /Registro electrónico de jornada laboral/);
  assert.match(t, /Ana Norte/);
  assert.match(t, /A1234567890/);
  assert.match(t, /Bitácora íntegra/);
  assert.match(t, /Maternidad, folio MT998877/);
  assert.ok(!t.includes('Beto'), 'filtrado por centro');
});

test('documento para la autoridad: ZIP con manifiesto SHA-256 registrado en la bitácora', async () => {
  assert.equal((await api('POST', '/rh/exportar/autoridad', RHB, { desde: lunes, hasta: dia(6), empleado_id: ana.id })).status, 404, 'otra empresa no');
  const r = await api('POST', '/rh/exportar/autoridad', RH, { desde: lunes, hasta: dia(6), motivo: 'Inspección STPS, oficio 123/2027' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/zip');
  const zip = leerZip(r.body);
  assert.deepEqual(Object.keys(zip).sort(), ['LEEME.txt', 'historial_cambios.csv', 'incidencias.csv', 'jornadas.csv', 'manifiesto.json', 'registro_jornada.json', 'registro_jornada.pdf']);
  const m = JSON.parse(zip['manifiesto.json']);
  assert.equal(m.schema_version, '1.0');
  assert.equal(m.motivo, 'Inspección STPS, oficio 123/2027');
  for (const [n, info] of Object.entries(m.archivos)) assert.equal(sha(zip[n]), info.sha256, `huella de ${n}`);
  const huella = sha(zip['manifiesto.json']);
  assert.equal(r.headers.get('x-manifiesto-sha256'), huella);
  assert.match(zip['LEEME.txt'].toString(), new RegExp(huella));
  const { rows: [ev] } = await db.query(`SELECT id, datos FROM bitacora WHERE empresa_id = 1 AND datos->>'asunto' = 'documento_autoridad' ORDER BY id DESC LIMIT 1`);
  assert.equal(ev.datos.hash_manifiesto, huella);
  assert.equal(String(ev.id), r.headers.get('x-evento-bitacora'));
  assert.equal(ev.datos.registrado_por, 'RH A');
  assert.ok(!zip['registro_jornada.json'].toString().includes('Carla'));
  assert.equal((await verificarCadena(db, 1)).integra, true);
});
