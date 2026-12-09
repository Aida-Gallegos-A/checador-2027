// Espacio y capacidad: tamaños por empresa, proyección y recomendaciones de infraestructura.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { agregarEvento } from '../src/lib/cadena.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { respaldarEmpresa } from '../src/respaldos.js';
import { recomendaciones } from '../src/espacio.js';

let db, server, base, dir, PLAT, RH;
const J = { 'content-type': 'application/json' };
const CLAVE = 'clave-larga-1';
const GB = 1024 ** 3;
const api = async (p, h) => {
  const r = await fetch(base + p, { headers: h });
  return { status: r.status, body: await r.json() };
};
const entrar = async (correo) => {
  const r = await fetch(`${base}/auth/entrar`, { method: 'POST', headers: J, body: JSON.stringify({ correo, contrasena: CLAVE }) });
  return { ...J, authorization: `Bearer ${(await r.json()).token}` };
};

/** Guarda una foto en el almacén y una checada que la referencia (con o sin su tamaño anotado). */
async function checadaConFoto(empresaId, contenido, { anotar = true } = {}) {
  const b = Buffer.from(contenido);
  const huella = createHash('sha256').update(b).digest('hex');
  await writeFile(path.join(dir, 'st', 'fotos', `${huella}.jpg`), b);
  const evidencia = { foto_sha256: huella, foto_archivo: `${huella}.jpg`, ...(anotar ? { foto_bytes: b.length } : {}) };
  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: empresaId, empleado_id: null, clase: 'checada', hora: new Date(), datos: { tipo: 'entrada', origen: 'prueba', evidencia, banderas: [] },
  }));
  return b.length;
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'espacio-'));
  Object.assign(process.env, { APP_SECRET: 'prueba', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), PGLITE_DIR: path.join(dir, 'db') });
  delete process.env.DATABASE_URL;
  await mkdir(path.join(dir, 'st', 'fotos'), { recursive: true });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await crearUsuario(db, { nombre: 'P', correo: 'p@p.mx', contrasena: CLAVE, rol: 'plataforma', debeCambiar: false });
  await db.query(`INSERT INTO empresas (nombre, rfc) VALUES ('Alfa', 'AAA010101AA1'), ('Beta', 'BBB010101BB1')`);
  await crearUsuario(db, { empresaId: 1, nombre: 'RH', correo: 'rh@a.mx', contrasena: CLAVE, rol: 'admin', debeCambiar: false });
  PLAT = await entrar('p@p.mx');
  RH = await entrar('rh@a.mx');
});

after(async () => {
  server?.close();
  await db?.close();
  await rm(dir, { recursive: true, force: true });
});

test('solo la plataforma lo ve y valida la capacidad del plan', async () => {
  assert.equal((await api('/plataforma/espacio', RH)).status, 403);
  assert.equal((await api('/plataforma/espacio?plan_gb=0', PLAT)).status, 400);
  assert.equal((await api('/plataforma/espacio?plan_gb=abc', PLAT)).status, 400);
});

test('tamaños por empresa: fotos (anotadas o medidas), datos y respaldos', async () => {
  const a1 = await checadaConFoto(1, 'foto-alfa-uno'.repeat(100));
  const a2 = await checadaConFoto(1, 'foto-alfa-dos'.repeat(50), { anotar: false }); // sin tamaño anotado: se mide
  const b1 = await checadaConFoto(2, 'foto-beta'.repeat(30));
  await respaldarEmpresa(db, 1);

  const r = await api('/plataforma/espacio?plan_gb=1&fresco=1', PLAT);
  assert.equal(r.status, 200);
  const e = r.body;
  const alfa = e.empresas.find((x) => x.nombre === 'Alfa');
  const beta = e.empresas.find((x) => x.nombre === 'Beta');
  assert.equal(alfa.fotos, 2);
  assert.equal(alfa.fotos_bytes, a1 + a2);
  assert.equal(beta.fotos_bytes, b1);
  assert.ok(alfa.datos_bytes > 0);
  assert.ok(alfa.respaldos_bytes >= a1 + a2, 'el respaldo guarda su copia de las fotos');
  assert.equal(beta.respaldos_bytes, 0, 'Beta aún no tiene respaldo');
  assert.equal(alfa.total_bytes, alfa.fotos_bytes + alfa.datos_bytes + alfa.respaldos_bytes);
  assert.ok(alfa.crecimiento_mensual_bytes >= 2 * (a1 + a2), 'fotos nuevas cuentan doble: original y respaldo');
  assert.equal(e.base, 'pglite');
  assert.equal(e.servidor.fotos_archivos, 3);
  assert.equal(e.empresas_reales, 2);
  assert.equal(e.plan_gb, 1);
  assert.ok(e.uso_pct >= 0 && e.meses_para_llenar > 0);
  assert.ok(e.recomendaciones.some((x) => x.tema === 'base' && x.nivel === 'media'), 'dos empresas reales con PGlite: planear el cambio');

  // Se guarda 10 minutos: lo nuevo aparece al pedirlo fresco.
  await checadaConFoto(2, 'otra-foto-beta'.repeat(20));
  assert.equal((await api('/plataforma/espacio', PLAT)).body.servidor.fotos_archivos, 3);
  assert.equal((await api('/plataforma/espacio?fresco=1', PLAT)).body.servidor.fotos_archivos, 4);
});

test('recomendaciones según los umbrales', () => {
  const temas = (x) => recomendaciones(x).map((r) => `${r.tema}:${r.nivel}`);
  const base = { base: 'pglite', empresasReales: 1, usoPct: 5, mesesParaLlenar: 100, fotosBytes: 1 * GB };
  assert.deepEqual(temas(base), ['general:ok']);
  assert.deepEqual(temas({ ...base, empresasReales: 3 }), ['base:media']);
  assert.deepEqual(temas({ ...base, empresasReales: 4 }), ['base:alta']);
  assert.deepEqual(temas({ ...base, base: 'postgres', empresasReales: 9 }), ['general:ok'], 'con PostgreSQL ya no aplica');
  assert.deepEqual(temas({ ...base, usoPct: 45 }), ['fotos:media']);
  assert.deepEqual(temas({ ...base, fotosBytes: 21 * GB }), ['fotos:media']);
  assert.deepEqual(temas({ ...base, usoPct: 72 }), ['fotos:alta']);
  assert.deepEqual(temas({ ...base, mesesParaLlenar: 4 }), ['fotos:alta'], 'se llena en menos de 6 meses');
});
