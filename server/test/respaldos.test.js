// Pago, descarga de datos, respaldo, restauración tras perder la base y eliminación definitiva.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { verificarCadena } from '../src/lib/cadena.js';
import { estadoCuenta } from '../src/lib/cuenta.js';
import { fechaLocal, sumarDias } from '../src/lib/jornada.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { crc32 } from '../src/lib/zip.js';
import { eliminarEmpresa, respaldarEmpresa, restaurarEmpresa, tareasDiarias } from '../src/respaldos.js';
import { revisarCopia } from '../src/lib/copia.js';
import { completarAlta } from './ayuda-identidad.js';

let db, server, base, dir, PLAT, A, B;
const J = { 'content-type': 'application/json' };
const CLAVE = 'clave-larga-1';
const hoy = fechaLocal(new Date(), 'America/Mexico_City');
const foto = (t) => 'data:image/jpeg;base64,' + Buffer.from(t).toString('base64');
const sha = (b) => createHash('sha256').update(b).digest('hex');

const api = async (m, p, h, b) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined });
  const t = r.headers.get('content-type') ?? '';
  return { status: r.status, body: t.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const entrar = async (correo) => ({ ...J, authorization: `Bearer ${(await api('POST', '/auth/entrar', J, { correo, contrasena: CLAVE })).body.token}` });
const fecha = (id, campo, v) => db.query(`UPDATE empresas SET ${campo} = $2 WHERE id = $1`, [id, v]);

/** Lector de ZIP independiente del que escribe. */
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

async function empresa(letra) {
  const id = (await db.query(`INSERT INTO empresas (nombre, rfc) VALUES ($1, 'RFC') RETURNING id`, [`Empresa ${letra}`])).rows[0].id;
  await crearUsuario(db, { empresaId: id, nombre: `Admin ${letra}`, correo: `admin@${letra}.mx`, contrasena: CLAVE, rol: 'admin', debeCambiar: false });
  await crearUsuario(db, { empresaId: id, nombre: `RH ${letra}`, correo: `rh@${letra}.mx`, contrasena: CLAVE, rol: 'rh', debeCambiar: false });
  const RH = await entrar(`admin@${letra.toLowerCase()}.mx`);
  const k = (await api('POST', '/rh/centros', RH, { nombre: 'Puerta' })).body.token;
  const e = (await api('POST', '/rh/empleados', RH, { numero: '1', nombre: `=Trabajador ${letra}`, modalidad: 'presencial', pin: '1357' })).body;
  return { id, RH, K: { ...J, 'x-kiosco-token': k }, e };
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'resp-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true' });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await crearUsuario(db, { nombre: 'P', correo: 'p@p.mx', contrasena: CLAVE, rol: 'plataforma', debeCambiar: false });
  PLAT = await entrar('p@p.mx');
  A = await empresa('A');
  B = await empresa('B');
  await api('POST', '/kiosco/checar', A.K, { pin: '1357', tipo: 'entrada', foto: foto('compartida') });
  await api('POST', '/kiosco/checar', A.K, { pin: '1357', tipo: 'salida', foto: foto('solo A') });
  await api('POST', '/kiosco/checar', B.K, { pin: '1357', tipo: 'entrada', foto: foto('compartida') });
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('estado de cuenta: prueba, pago, atraso, limitado, cierre y suspensión', () => {
  const e = (x) => estadoCuenta({ activa: true, zona_horaria: 'America/Mexico_City', ...x }, '2027-03-20');
  const r = (x) => { const c = e(x); return [c.estado, c.registra, c.panel]; };
  assert.deepEqual(r({}), ['activa', true, 'completo']);
  assert.deepEqual(r({ prueba_hasta: '2027-03-20' }), ['prueba', true, 'completo']);
  assert.deepEqual(r({ prueba_hasta: '2027-03-19' }), ['prueba_terminada', true, 'limitado']);
  assert.deepEqual(r({ prueba_hasta: '2027-03-04' }), ['prueba_terminada', false, 'limitado']);
  assert.deepEqual(r({ prueba_hasta: '2027-03-10', pagado_hasta: '2027-03-31' }), ['activa', true, 'completo']);
  assert.deepEqual(r({ pagado_hasta: '2027-03-20' }), ['activa', true, 'completo']);
  assert.deepEqual(r({ pagado_hasta: '2027-03-05' }), ['atraso', true, 'completo'], 'día 15 de gracia');
  assert.deepEqual(r({ pagado_hasta: '2027-03-04' }), ['pago', true, 'limitado'], 'el personal sigue registrando');
  assert.deepEqual(r({ pagado_hasta: '2020-01-01' }), ['pago', true, 'limitado']);
  assert.deepEqual(r({ pagado_hasta: '2027-12-31', eliminar_desde: '2027-04-20' }), ['cierre', false, 'limitado']);
  assert.deepEqual(r({ activa: false, pagado_hasta: '2027-12-31' }), ['suspendida', false, 'no']);
});

test('falta de pago: se sigue registrando, el panel se limita y los datos se pueden descargar', async () => {
  assert.equal((await api('POST', `/plataforma/empresas/${A.id}/pagos`, PLAT, { pagado_hasta: 'ayer' })).status, 400);
  assert.equal((await api('POST', `/plataforma/empresas/${A.id}/pagos`, A.RH, { pagado_hasta: hoy })).status, 403);
  assert.equal((await api('POST', `/plataforma/empresas/${A.id}/pagos`, PLAT, { pagado_hasta: sumarDias(hoy, -16), monto: 690 })).body.cuenta.estado, 'pago');
  assert.equal((await api('POST', '/kiosco/identificar', A.K, { pin: '1357' })).status, 200);
  for (const ruta of ['/rh/resumen', '/rh/nomina.csv', '/rh/campo', '/rh/usuarios']) {
    const r = await api('GET', ruta, A.RH);
    assert.equal(r.status, 403, ruta);
    assert.equal(r.body.limitado, true);
  }
  assert.equal((await api('POST', '/rh/empleados', A.RH, { numero: '9', nombre: 'X', modalidad: 'presencial' })).status, 403);
  assert.equal((await api('GET', '/rh/empresa', A.RH)).body.cuenta.estado, 'pago');
  assert.equal((await api('GET', `/rh/expediente.pdf?empleado_id=${A.e.id}&desde=${hoy}&hasta=${hoy}`, A.RH)).status, 200);
  assert.equal((await api('GET', '/rh/exportacion', A.RH)).status, 200);
  assert.equal((await api('GET', '/rh/resumen', B.RH)).status, 200, 'las demás siguen igual');
  assert.equal((await api('POST', `/plataforma/empresas/${A.id}/pagos`, PLAT, { pagado_hasta: sumarDias(hoy, 30), monto: 690, referencia: 'SPEI' })).body.cuenta.estado, 'activa');
  assert.equal((await api('GET', '/rh/resumen', A.RH)).status, 200);
  // Prueba vencida de quien nunca contrató: tras la gracia deja de registrar.
  await fecha(B.id, 'prueba_hasta', sumarDias(hoy, -16));
  assert.equal((await api('POST', '/kiosco/identificar', B.K, { pin: '1357' })).status, 403);
  await fecha(B.id, 'prueba_hasta', null);
});

test('consentimiento retirado: se registra la hora sin foto', async () => {
  await api('PATCH', `/rh/empleados/${B.e.id}`, B.RH, { sin_evidencia: true });
  assert.equal((await api('POST', '/kiosco/identificar', B.K, { pin: '1357' })).body.tomar_foto, false);
  const r = await api('POST', '/kiosco/checar', B.K, { pin: '1357', tipo: 'salida', foto: foto('no guardar') });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.banderas, []);
  const { rows: [e] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [r.body.id]);
  assert.deepEqual(e.datos.evidencia, {});
  assert.ok(!existsSync(path.join(dir, 'st', 'fotos', `${sha('no guardar')}.jpg`)));
  await api('PATCH', `/rh/empleados/${B.e.id}`, B.RH, { sin_evidencia: false });
});

test('exportación: completa, verificable, sin claves y solo de la empresa', async () => {
  assert.equal((await api('GET', '/rh/exportacion', await entrar('rh@a.mx'))).status, 403, 'solo administradores');
  const z = leerZip((await api('GET', '/rh/exportacion', A.RH)).body);
  const m = JSON.parse(z['manifiesto.json']);
  assert.equal(m.cadena.integra, true);
  assert.deepEqual(m.fotos_faltantes, []);
  for (const [n, h] of Object.entries(m.archivos)) assert.equal(sha(z[n]), h, n);
  assert.equal(Object.keys(z).filter((n) => n.startsWith('fotos/')).length, 2);
  const todo = Object.entries(z).filter(([n]) => !n.startsWith('fotos/')).map(([, b]) => b.toString()).join('');
  for (const c of ['contrasena_hash', 'pin_indice', 'token_kiosco_hash', 'token_hash', 'scrypt$', 'Trabajador B', 'admin@b.mx']) assert.ok(!todo.includes(c), c);
  assert.match(z['registros.csv'].toString(), /"'=Trabajador A"/, 'Excel no ejecuta fórmulas');
  assert.equal(revisarCopia({ bitacora: JSON.parse(z['datos/bitacora.json']), cadena_cabeza: JSON.parse(z['datos/cadena_cabeza.json']) }).integra, true);
});

test('respaldo: se verifica, detecta alteraciones y se hace solo una vez al día', async () => {
  await tareasDiarias(db);
  await tareasDiarias(db);
  const { rows } = await db.query(`SELECT empresa_id, count(*)::int AS n FROM respaldos GROUP BY empresa_id`);
  assert.ok(rows.length === 2 && rows.every((r) => r.n === 1));
  const r = await api('POST', '/rh/respaldos', A.RH);
  assert.equal(r.status, 201);
  assert.equal(r.body.integro, true);
  assert.equal(r.body.archivo, undefined, 'no revela rutas');
  assert.ok((await api('GET', '/rh/respaldos', B.RH)).body.length === 1, 'cada quien ve los suyos');
  const d = path.join(dir, 'rs', `empresa-${A.id}`);
  const f = readdirSync(d).filter((x) => x.startsWith('datos-')).sort().at(-1);
  const t = JSON.parse(gunzipSync(await readFile(path.join(d, f)))).tablas;
  assert.equal(revisarCopia(t).integra, true);
  t.bitacora[1].hora = '2020-01-01T00:00:00Z';
  assert.equal(revisarCopia(t).integra, false);
});

test('pérdida total de la base: se restaura con PIN, accesos, fotos y cadena; y nunca sobrescribe', async () => {
  const r0 = await respaldarEmpresa(db, A.id, { tipo: 'manual' });
  await assert.rejects(restaurarEmpresa(db, A.id, r0.archivo, { por: 'x' }), /todavía existe/);
  await assert.rejects(restaurarEmpresa(db, A.id, '../../x', { por: 'x' }), /inválido/);

  const nueva = await crearDb({ url: '', dir: 'memory' });
  const s2 = crearApp(nueva).listen(0);
  const vieja = base;
  try {
    const perdida = path.join(dir, 'st', 'fotos', `${sha('solo A')}.jpg`);
    await rm(perdida);
    const r = await restaurarEmpresa(nueva, A.id, r0.archivo, { por: 'prueba' });
    assert.equal(r.eventos, r0.eventos);
    assert.ok(existsSync(perdida), 'recupera la foto');
    assert.deepEqual((await verificarCadena(nueva, A.id)).problemas, []);
    base = `http://127.0.0.1:${s2.address().port}/api`;
    assert.equal((await api('POST', '/kiosco/checar', A.K, { pin: '1357', tipo: 'entrada', foto: foto('x') })).status, 201, 'mismo PIN y misma tablet');
    const RH = await entrar('admin@a.mx');
    assert.equal((await api('GET', '/rh/cadena/verificar', RH)).body.integra, true);
    assert.equal((await api('POST', '/rh/empleados', RH, { numero: '2', nombre: 'Nuevo', modalidad: 'presencial' })).status, 201, 'los identificadores no chocan');
    assert.equal((await api('GET', '/rh/empresa', RH)).body.cuenta.pagado_hasta, sumarDias(hoy, 30));
  } finally { base = vieja; s2.close(); await nueva.close(); }

  // Un respaldo alterado no se restaura, y no deja nada a medias.
  const d = path.join(dir, 'rs', `empresa-${A.id}`);
  const copia = JSON.parse(gunzipSync(await readFile(path.join(d, r0.archivo))));
  copia.tablas.bitacora[0].datos.nombre = 'alterado';
  await writeFile(path.join(d, 'datos-20200101-000000000.json.gz'), gzipSync(JSON.stringify(copia)));
  const otra = await crearDb({ url: '', dir: 'memory' });
  await assert.rejects(restaurarEmpresa(otra, A.id, 'datos-20200101-000000000.json.gz', { por: 'x' }), /íntegra/);
  assert.equal((await otra.query(`SELECT count(*)::int AS n FROM empresas`)).rows[0].n, 0);
  await otra.close();
});

test('eliminar: exige cierre vencido, nombre y contraseña; respeta la retención y no toca a otras empresas', async () => {
  const quitar = (x = {}) => api('POST', `/plataforma/empresas/${A.id}/eliminar`, PLAT, { nombre: 'Empresa A', contrasena: CLAVE, ...x });
  assert.equal((await quitar()).status, 409, 'sin cierre');
  // Con registros, todo se conserva al menos un año desde el cierre (lineamientos de la STPS): pidan los días que pidan.
  const c = await api('POST', `/plataforma/empresas/${A.id}/cierre`, PLAT, { dias: 5 });
  assert.equal(c.status, 200);
  assert.ok(c.body.conservar_hasta >= sumarDias(hoy, 365) && c.body.eliminar_desde === c.body.conservar_hasta, JSON.stringify(c.body));
  assert.equal((await api('POST', '/kiosco/identificar', A.K, { pin: '1357' })).status, 403);
  assert.equal((await api('GET', '/rh/exportacion', A.RH)).status, 200, 'durante el cierre descarga sus datos');
  assert.equal((await quitar()).status, 409, 'aún no vence');
  assert.equal((await api('POST', `/plataforma/empresas/${A.id}/cierre`, PLAT, { cancelar: true })).status, 200);
  assert.equal((await api('GET', '/rh/resumen', A.RH)).status, 200, 'se puede cancelar');

  // Un cierre de antes de esta regla (solo eliminar_desde, 30 días): tampoco se elimina antes del año desde su cierre.
  await api('POST', `/plataforma/empresas/${A.id}/cierre`, PLAT, { dias: 0 });
  await fecha(A.id, 'eliminar_desde', hoy);
  await fecha(A.id, 'cierre_en', null);
  await fecha(A.id, 'conservar_hasta', null);
  await assert.rejects(eliminarEmpresa(db, A.id, { por: 'x' }), /se conservan hasta/);
  // El candado de la base también lo exige, aunque alguien se salte la aplicación.
  await fecha(A.id, 'conservar_hasta', sumarDias(hoy, 10));
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('codiwork.baja_empresa', $1, true)`, [String(A.id)]);
    await tx.query(`DELETE FROM bitacora WHERE empresa_id = $1`, [A.id]);
  }), /no se puede/, 'antes del año de conservación, ni con el permiso');
  // Pasó el año.
  await fecha(A.id, 'cierre_en', sumarDias(hoy, -366));
  await fecha(A.id, 'conservar_hasta', hoy);
  await assert.rejects(db.query(`DELETE FROM bitacora WHERE empresa_id = $1`, [A.id]), /no se puede/);
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('codiwork.baja_empresa', $1, true)`, [String(B.id)]);
    await tx.query(`DELETE FROM bitacora WHERE empresa_id = $1`, [B.id]);
  }), /no se puede/, 'ni con el permiso, si la empresa no está en cierre');
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('codiwork.baja_empresa', $1, true)`, [String(A.id)]);
    await tx.query(`UPDATE bitacora SET hora = now() WHERE empresa_id = $1`, [A.id]);
  }), /no se puede/, 'editar, nunca');

  await api('POST', `/plataforma/empresas/${A.id}/retencion`, PLAT, { motivo: 'Juicio 123' });
  assert.equal((await quitar()).status, 409, 'retención legal');
  await api('POST', `/plataforma/empresas/${A.id}/retencion`, PLAT, { motivo: null });
  assert.equal((await quitar({ nombre: 'empresa a' })).status, 400);
  assert.equal((await quitar({ contrasena: 'otra-cosa' })).status, 403);
  assert.equal((await api('POST', `/plataforma/empresas/${A.id}/eliminar`, A.RH, { nombre: 'Empresa A', contrasena: CLAVE })).status, 403);

  const archivo = readdirSync(path.join(dir, 'rs', `empresa-${A.id}`)).filter((x) => x.startsWith('datos-2')).sort().at(-1);
  const r = await quitar();
  assert.equal(r.status, 200);
  assert.equal(r.body.archivos_pendientes, 0);
  const { rows: tablas } = await db.query(`SELECT table_name AS t FROM information_schema.columns WHERE column_name = 'empresa_id' AND table_schema = 'public' AND table_name <> 'bajas_empresa'`);
  for (const { t } of tablas) assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${t} WHERE empresa_id = $1`, [A.id])).rows[0].n, 0, t);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM empresas WHERE id = $1`, [A.id])).rows[0].n, 0);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM activaciones a LEFT JOIN empleados e ON e.id = a.empleado_id WHERE e.id IS NULL`)).rows[0].n, 0);
  assert.ok(!existsSync(path.join(dir, 'st', 'fotos', `${sha('solo A')}.jpg`)), 'su foto se borra');
  assert.ok(existsSync(path.join(dir, 'st', 'fotos', `${sha('compartida')}.jpg`)), 'la que también usa B se conserva');
  assert.ok(!existsSync(path.join(dir, 'rs', `empresa-${A.id}`)), 'también sus respaldos');
  assert.equal((await api('POST', '/kiosco/identificar', A.K, { pin: '1357' })).status, 401);
  assert.equal((await api('GET', '/rh/empresa', A.RH)).status, 401);
  const baja = (await api('GET', '/plataforma/bajas', PLAT)).body[0];
  assert.equal(baja.nombre, 'Empresa A');
  assert.ok(!JSON.stringify(baja).includes('Trabajador'));
  await assert.rejects(restaurarEmpresa(db, A.id, archivo, { por: 'x' }), /No se encontró/);

  assert.deepEqual((await verificarCadena(db, B.id)).problemas, []);
  assert.equal((await api('POST', '/kiosco/identificar', B.K, { pin: '1357' })).status, 200);
  await assert.rejects(eliminarEmpresa(db, B.id, { por: 'x' }), /cierre/);
});
