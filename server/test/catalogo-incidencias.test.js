// Catálogo de incidencias de los lineamientos de la STPS: tipos nuevos, incapacidad solo con fechas, tipo y folio,
// olvido y corrección como categorías de las correcciones, cancelar con motivo, y su reflejo en la firma semanal
// (resumen v3), el expediente, la prenómina y nomina.csv. Con aislamiento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento, verificarCadena } from '../src/lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from '../src/lib/jornada.js';
import { categoriaCorreccion, festivo, normalizarFolio } from '../src/lib/incidencias.js';
import { armarResumen, empleadosActivos, semanasDeEmpleados } from '../src/servicios.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const Z = 'America/Mexico_City';
const DIAGNOSTICO = 'Gripa fuerte con fiebre';
let db, server, base, dir, RH, RHB, ana, legado, lunes;
const dia = (n) => sumarDias(lunes, n);
const api = async (m, p, h, b) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined });
  const tipo = r.headers.get('content-type') ?? '';
  return { status: r.status, body: tipo.includes('json') ? await r.json() : tipo.includes('pdf') ? Buffer.from(await r.arrayBuffer()) : await r.text() };
};
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: 'clave-larga-1' })).body.token });
const en = (fecha, hhmm) => new Date(inicioDelDiaLocal(fecha, Z).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000);
const checar = (empleado, tipo, hora) => db.transaction((tx) => agregarEvento(tx, {
  empresa_id: 1, empleado_id: empleado, clase: 'checada', hora, datos: { tipo, origen: 'prueba', evidencia: {}, banderas: [] },
}));
const incidencia = (h, b) => api('POST', '/rh/incidencias', h, b);
async function textoPdf(buf) {
  const pdf = await getDocument({ data: new Uint8Array(buf), useSystemFonts: false, disableFontFace: true }).promise;
  let t = '';
  for (let i = 1; i <= pdf.numPages; i++) t += ' ' + (await (await pdf.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ');
  return t.replace(/\s+/g, ' ');
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'catalogo-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true' });
  delete process.env.SIMULAR_ANIO;
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  // Semana pasada sin festivos entre semana (las fechas de la prueba son días hábiles).
  lunes = sumarDias(lunesDe(fechaLocal(new Date(), Z)), -7);
  while ([0, 1, 2, 3, 4, 5].some((n) => festivo(dia(n)))) lunes = sumarDias(lunes, -7);
  for (const [i, n] of ['A', 'B'].entries()) {
    await db.query(`INSERT INTO empresas (nombre) VALUES ($1)`, [n]);
    await crearUsuario(db, { empresaId: i + 1, nombre: `RH ${n}`, correo: `${n}@x.mx`, contrasena: 'clave-larga-1', rol: 'admin', debeCambiar: false });
  }
  RH = await entrar('A@x.mx');
  RHB = await entrar('B@x.mx');
  const alta = (nombre, numero) => api('POST', '/rh/empleados', RH, { numero, nombre, modalidad: 'presencial', hora_entrada: '09:00', dias_descanso: [0], enviar_convenio: false });
  ana = (await alta('Ana Catálogo', '1')).body.id;
  legado = (await alta('Luis Legado', '2')).body.id;
  await db.query(`UPDATE empleados SET creado_en = now() - interval '60 days'`);
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(dir, { recursive: true, force: true });
});

test('reglas: folio de incapacidad y categoría de una corrección', () => {
  assert.equal(normalizarFolio(' ab 123456 '), 'AB123456');
  assert.equal(normalizarFolio(''), null);
  assert.equal(normalizarFolio('12'), undefined);
  assert.equal(normalizarFolio('folio con ñ'), undefined);
  assert.equal(categoriaCorreccion({ reemplaza: null }), 'olvido');
  assert.equal(categoriaCorreccion({ reemplaza: 15 }), 'correccion');
  assert.equal(categoriaCorreccion({ reemplaza: 15, motivo: 'La tablet estaba lenta o sin conexión' }), 'falla_tecnica');
  assert.equal(categoriaCorreccion({ categoria: 'falla_tecnica', reemplaza: null }), 'falla_tecnica');
  assert.equal(categoriaCorreccion({ categoria: 'inventada', reemplaza: null }), 'olvido');
});

test('tipos nuevos: comisión y falla técnica piden descripción; permiso con goce se paga', async () => {
  assert.equal((await incidencia(RH, { empleado_id: ana, tipo: 'comision', desde: dia(1) })).status, 400);
  assert.equal((await incidencia(RH, { empleado_id: ana, tipo: 'falla_tecnica', desde: dia(4), motivo: '   ' })).status, 400);
  assert.equal((await incidencia(RH, { empleado_id: ana, tipo: 'comision', desde: dia(1), motivo: 'Visita a cliente en Toluca' })).status, 201);
  assert.equal((await incidencia(RH, { empleado_id: ana, tipo: 'permiso_con_goce', desde: dia(3) })).status, 201);
  assert.equal((await incidencia(RH, { empleado_id: ana, tipo: 'falla_tecnica', desde: dia(4), motivo: 'La tablet no prendió en todo el día' })).status, 201);
  assert.equal((await incidencia(RH, { empleado_id: ana, tipo: 'inventado', desde: dia(4) })).status, 400);
});

test('incapacidad: solo fechas, tipo y folio; nunca texto libre', async () => {
  assert.equal((await incidencia(RH, { empleado_id: ana, tipo: 'incapacidad', desde: dia(2) })).status, 400, 'pide el tipo');
  assert.equal((await incidencia(RH, { empleado_id: ana, tipo: 'incapacidad', tipo_incapacidad: 'gripa', desde: dia(2) })).status, 400);
  assert.equal((await incidencia(RH, { empleado_id: ana, tipo: 'incapacidad', tipo_incapacidad: 'riesgo_trabajo', folio: 'x', desde: dia(2) })).status, 400, 'folio inválido');
  const ok = await incidencia(RH, { empleado_id: ana, tipo: 'incapacidad', tipo_incapacidad: 'riesgo_trabajo', folio: 'rt-001234', desde: dia(2), motivo: DIAGNOSTICO });
  assert.equal(ok.status, 201);
  const { rows: [ev] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [ok.body.id]);
  assert.equal(ev.datos.motivo, null, 'el texto libre no se guarda');
  assert.equal(ev.datos.tipo_incapacidad, 'riesgo_trabajo');
  assert.equal(ev.datos.folio, 'RT-001234');
  assert.ok(!JSON.stringify(ev.datos).includes('Gripa'));

  // Una incapacidad de antes del catálogo, con un motivo libre: se conserva en la bitácora pero no se muestra.
  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: 1, empleado_id: legado, clase: 'nota',
    datos: { asunto: 'incidencia', tipo: 'incapacidad', desde: dia(1), hasta: dia(1), dias_habiles: 1, motivo: DIAGNOSTICO, registrado_por: 'RH' },
  }));
  const lista = (await api('GET', `/rh/incidencias?desde=${lunes}&hasta=${dia(6)}&empleado_id=${legado}`, RH)).body;
  assert.equal(lista.length, 1);
  assert.equal(lista[0].motivo, null);
  const semana = (await api('GET', `/rh/empleados/${legado}/semana?semana=${lunes}`, RH)).body;
  assert.ok(!JSON.stringify(semana).includes('Gripa'));
  const pre = (await api('GET', `/rh/prenomina?desde=${lunes}&hasta=${dia(6)}`, RH)).body;
  assert.ok(!JSON.stringify(pre).includes('Gripa'));
  assert.match(pre.movimientos.find((m) => m.nombre === 'Ana Catálogo' && m.tipo.startsWith('Incapacidad')).detalle, /Riesgo de trabajo · folio RT-001234/);
});

test('olvido y corrección: categoría al pedirla, se conserva al aprobar y la ve RH', async () => {
  await checar(ana, 'entrada', en(dia(0), '09:00'));
  const pedir = (b) => api('POST', '/rh/correcciones', RH, { empleado_id: ana, tipo: 'salida', hora: en(dia(0), '18:00').toISOString(), motivo: 'Se fue sin checar', solicitado_por: 'RH A', ...b });
  assert.equal((await pedir({ categoria: 'inventada' })).status, 400);
  const { rows: [ent] } = await db.query(`SELECT id FROM bitacora WHERE empleado_id = $1 AND clase = 'checada' ORDER BY id DESC LIMIT 1`, [ana]);
  assert.equal((await pedir({ categoria: 'olvido', reemplaza: ent.id, tipo: 'entrada' })).status, 400, 'un olvido no reemplaza');
  const sol = await pedir({});
  assert.equal(sol.status, 201);
  const lista = (await api('GET', '/rh/correcciones?estado=pendiente', RH)).body;
  assert.equal(lista.find((c) => c.id === sol.body.id).categoria, 'olvido');
  assert.equal((await api('POST', `/rh/correcciones/${sol.body.id}/decidir`, RH, { aprobar: true, decidido_por: 'RH A' })).status, 200);
  const { rows: [ap] } = await db.query(`SELECT datos FROM bitacora WHERE clase = 'correccion_aprobada' AND (datos->>'correccion_id')::int = $1`, [sol.body.id]);
  assert.equal(ap.datos.categoria, 'olvido');
  // Otra empresa no las ve.
  assert.ok(!(await api('GET', '/rh/correcciones', RHB)).body.some((c) => c.id === sol.body.id));
});

test('la firma semanal (v3) lleva incidencias y tipo de corrección; cancelar pide motivo y deja la firma desactualizada', async () => {
  const falta = await incidencia(RH, { empleado_id: ana, tipo: 'falta_injustificada', desde: dia(5) });
  assert.equal(falta.status, 201);
  const envio = await api('POST', '/rh/firmas/enviar', RH, { semana: lunes, empleado_id: ana });
  assert.equal(envio.status, 200);
  const { rows: [r] } = await db.query(`SELECT datos FROM bitacora WHERE clase = 'resumen_enviado' AND empleado_id = $1 ORDER BY id DESC LIMIT 1`, [ana]);
  const res = r.datos.resumen;
  assert.equal(res.version, 3);
  assert.deepEqual(res.detalle.find((d) => d.fecha === dia(0)).correcciones, ['olvido']);
  const por = (t) => res.incidencias.find((i) => i.tipo === t);
  assert.equal(por('comision').nota, 'Visita a cliente en Toluca');
  assert.equal(por('falla_tecnica').fecha, dia(4));
  assert.equal(por('permiso_con_goce').nombre, 'Permiso con goce de sueldo');
  assert.deepEqual([por('incapacidad').tipo_incapacidad, por('incapacidad').folio, por('incapacidad').nota], ['riesgo_trabajo', 'RT-001234', undefined]);
  assert.equal(por('falta_injustificada').fecha, dia(5));

  // Cancelar: el motivo es obligatorio; otra empresa no puede.
  assert.equal((await api('POST', `/rh/incidencias/${falta.body.id}/cancelar`, RH, {})).status, 400);
  assert.equal((await api('POST', `/rh/incidencias/${falta.body.id}/cancelar`, RH, { motivo: '  ' })).status, 400);
  assert.equal((await api('POST', `/rh/incidencias/${falta.body.id}/cancelar`, RHB, { motivo: 'Intento ajeno' })).status, 404);
  assert.equal((await api('POST', `/rh/incidencias/${falta.body.id}/cancelar`, RH, { motivo: 'Sí vino: checó en otra tablet' })).status, 200);
  const { rows: [sigue] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [falta.body.id]);
  assert.equal(sigue.datos.tipo, 'falta_injustificada', 'la incidencia original no se borra');
  const firmas = (await api('GET', `/rh/firmas?semana=${lunes}`, RH)).body.firmas;
  assert.equal(firmas.find((f) => f.empleado.id === ana).estado, 'desactualizada', 'la semana cambió: hay que reenviarla');

  // Las firmas enviadas con la versión 2 se siguen comparando igual (sin incidencias en su huella).
  const [empresa] = (await db.query(`SELECT * FROM empresas WHERE id = 1`)).rows;
  const [s] = await semanasDeEmpleados(db, empresa, (await empleadosActivos(db, 1)).filter((e) => e.id === ana), lunes);
  const v2 = armarResumen(s, Z, 2);
  assert.equal(v2.version, 2);
  assert.equal(v2.incidencias, undefined);
  assert.ok(v2.detalle.every((d) => d.correcciones === undefined));
  assert.equal((await verificarCadena(db, 1)).integra, true);
});

test('expediente, prenómina y nomina.csv muestran el catálogo; la incapacidad sin diagnóstico', async () => {
  const pdf = await api('GET', `/rh/expediente.pdf?empleado_id=${ana}&desde=${lunes}&hasta=${dia(6)}`, RH);
  assert.equal(pdf.status, 200);
  const t = await textoPdf(pdf.body);
  assert.match(t, /Correcciones e incidencias/);
  assert.match(t, /Incidencias del periodo/);
  assert.match(t, /Comisión de trabajo/);
  assert.match(t, /Falla técnica del sistema de registro/);
  assert.match(t, /Riesgo de trabajo, folio RT-001234/);
  assert.match(t, /CANCELADA por/);
  assert.match(t, /Sí vino: checó en otra tablet/);
  assert.match(t, /Olvido de registro/);
  const legadoPdf = await textoPdf((await api('GET', `/rh/expediente.pdf?empleado_id=${legado}&desde=${lunes}&hasta=${dia(6)}`, RH)).body);
  assert.match(legadoPdf, /Incapacidad \(IMSS\)/);
  assert.ok(!legadoPdf.includes('Gripa'), 'el motivo libre de una incapacidad vieja no se imprime');

  const pre = (await api('GET', `/rh/prenomina?desde=${lunes}&hasta=${dia(6)}`, RH)).body;
  const fila = pre.empleados.find((e) => e.nombre === 'Ana Catálogo');
  assert.deepEqual([fila.comisiones, fila.fallas_tecnicas, fila.permisos_con_goce, fila.incapacidad, fila.faltas_injustificadas], [1, 1, 1, 1, 0]);

  const csv = (await api('GET', `/rh/nomina.csv?semana=${lunes}`, RH)).body.replace(/^﻿/, '').split('\r\n');
  const cab = csv[0].split(',');
  const linea = csv.find((l) => l.includes('Ana Catálogo')).split(',');
  for (const [col, valor] of [['permisos_con_goce', '1'], ['comisiones', '1'], ['fallas_tecnicas', '1']]) {
    assert.equal(linea[cab.indexOf(`"${col}"`)], `"${valor}"`, col);
  }
  // La otra empresa no ve nada de esto.
  assert.deepEqual((await api('GET', `/rh/incidencias?desde=${lunes}&hasta=${dia(6)}`, RHB)).body, []);
  assert.equal((await api('GET', `/rh/expediente.pdf?empleado_id=${ana}&desde=${lunes}&hasta=${dia(6)}`, RHB)).status, 404);
});
