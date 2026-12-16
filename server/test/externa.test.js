// Copia externa de punta a punta: cifrar, bajar, perder el servidor, abrir con la frase y levantar otro.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crearDb } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { verificarCadena } from '../src/lib/cadena.js';
import { crearUsuario } from '../src/lib/sesiones.js';
import { abrir, abrirLlave, cerrar, crearLlaves } from '../src/lib/sobre.js';
import { restaurarEmpresa, tareasDiarias } from '../src/respaldos.js';
import { completarAlta } from './ayuda-identidad.js';

const J = { 'content-type': 'application/json' };
const CLAVE = 'clave-larga-1';
const FRASE = 'cuatro palabras al azár';
const HERR = fileURLToPath(new URL('../../herramientas/', import.meta.url));
let db, server, base, dir, PLAT, K, id, carpeta, conexion;
const api = async (m, p, h, b) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(completarAlta(m, p, b)) : undefined });
  const t = r.headers.get('content-type') ?? '';
  return { status: r.status, body: t.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const entrar = async (c) => ({ ...J, authorization: 'Bearer ' + (await api('POST', '/auth/entrar', J, { correo: c, contrasena: CLAVE })).body.token });
const correr = (...a) => new Promise((ok) => execFile(process.execPath, [path.join(HERR, a[0]), ...a.slice(1)], (e, so, se) => ok({ codigo: e?.code ?? 0, salida: so + se })));
const recuperar = (frase, ...a) => new Promise((ok) => {
  const p = spawn(process.execPath, [path.join(HERR, 'recuperar.mjs'), ...a]);
  let s = '';
  p.stdout.on('data', (x) => { s += x; }); p.stderr.on('data', (x) => { s += x; });
  p.on('close', (codigo) => ok({ codigo, salida: s }));
  p.stdin.end(frase);
});

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'ext-'));
  carpeta = path.join(dir, 'nube');
  conexion = path.join(dir, 'conexion.json');
  Object.assign(process.env, { APP_SECRET: 'secreto-original-xyz', STORAGE_DIR: path.join(dir, 'st'), RESPALDOS_DIR: path.join(dir, 'rs'), MODO_DEMO: 'true' });
  db = await crearDb({ url: '', dir: 'memory' });
  server = crearApp(db).listen(0);
  base = 'http://127.0.0.1:' + server.address().port + '/api';
  await crearUsuario(db, { nombre: 'P', correo: 'p@p.mx', contrasena: CLAVE, rol: 'plataforma', debeCambiar: false });
  PLAT = await entrar('p@p.mx');
  id = (await db.query("INSERT INTO empresas (nombre) VALUES ('Uno') RETURNING id")).rows[0].id;
  await crearUsuario(db, { empresaId: id, nombre: 'A', correo: 'a@a.mx', contrasena: CLAVE, rol: 'admin', debeCambiar: false });
  const RH = await entrar('a@a.mx');
  K = { ...J, 'x-kiosco-token': (await api('POST', '/rh/centros', RH, { nombre: 'P' })).body.token };
  await api('POST', '/rh/empleados', RH, { numero: '1', nombre: 'Trabajador Secreto', modalidad: 'presencial', pin: '1357' });
  await api('POST', '/kiosco/checar', K, { pin: '1357', tipo: 'entrada', foto: 'data:image/jpeg;base64,' + Buffer.from('selfie').toString('base64') });
  await tareasDiarias(db);
});
after(async () => { server?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

test('sobre: se abre con la frase; otra frase, otro nombre o un byte cambiado lo impiden', async () => {
  const ll = await crearLlaves(FRASE);
  const s = cerrar(ll.publica, ll.id, 'a/b', Buffer.from('hola'));
  const priv = await abrirLlave(ll.privada_cifrada, FRASE);
  assert.equal(abrir(priv, 'a/b', s).toString(), 'hola');
  await assert.rejects(abrirLlave(ll.privada_cifrada, FRASE + 'x'), /frase/);
  assert.throws(() => abrir(priv, 'a/c', s), /alterado/);
  for (const i of [6, 20, s.length - 20, s.length - 1]) { const m = Buffer.from(s); m[i] ^= 1; assert.throws(() => abrir(priv, 'a/b', m)); }
  const otra = await abrirLlave((await crearLlaves(FRASE)).privada_cifrada, FRASE);
  assert.throws(() => abrir(otra, 'a/b', s));
});

test('conexión: exige contraseña y frase larga; el token no sirve para nada más', async () => {
  const crear = (b) => api('POST', '/plataforma/copia-externa', PLAT, b);
  assert.equal((await crear({ frase: 'corta', contrasena: CLAVE })).status, 400);
  assert.equal((await crear({ frase: FRASE, contrasena: 'mala' })).status, 403);
  assert.equal((await api('POST', '/plataforma/copia-externa', await entrar('a@a.mx'), { frase: FRASE, contrasena: CLAVE })).status, 403);
  const t1 = (await crear({ frase: FRASE, contrasena: CLAVE })).body.token;
  const { token } = (await crear({ frase: FRASE, contrasena: CLAVE })).body;
  const T = (t) => ({ ...J, authorization: 'Bearer ' + t });
  assert.equal((await api('GET', '/externa/inventario', T(t1))).status, 401, 'la anterior deja de servir');
  assert.equal((await api('GET', '/externa/inventario', J)).status, 401);
  assert.equal((await api('GET', '/plataforma/empresas', T(token))).status, 401);
  for (const r of ['../../etc/passwd', 'empresa-1/../x', 'empresa-1/fotos/../datos', 'x']) assert.equal((await api('GET', '/externa/archivo?ruta=' + encodeURIComponent(r), T(token))).status, 400, r);
  const inv = await api('GET', '/externa/inventario', T(token));
  assert.ok(!JSON.stringify(inv.body).includes('Secreto'));
  await writeFile(conexion, JSON.stringify({ url: base.replace('/api', ''), token, carpeta }));
  const guardado = JSON.stringify((await db.query('SELECT * FROM copia_externa')).rows);
  assert.ok(!guardado.includes(FRASE) && !guardado.includes(token), 'ni la frase ni el token quedan guardados');
});

test('copia: baja solo lo nuevo, no deja nada legible y se comprueba con la frase', async () => {
  const a = await correr('copia-externa.mjs', conexion);
  assert.equal(a.codigo, 0, a.salida);
  assert.match(a.salida, /3 archivos, 3 nuevos/);
  assert.match((await correr('copia-externa.mjs', conexion)).salida, /3 archivos, 0 nuevos/);
  const todo = [];
  const leer = async (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) await leer(p); else todo.push((await readFile(p)).toString('latin1')); } };
  await leer(carpeta);
  for (const x of ['Secreto', 'secreto-original', 'selfie', FRASE]) assert.ok(!todo.join('').includes(x), x);
  assert.match((await recuperar('otra frase cualquiera', 'comprobar', carpeta)).salida, /no es correcta/);
  const ok = await recuperar(FRASE, 'comprobar', carpeta);
  assert.equal(ok.codigo, 0, ok.salida);
  assert.match(ok.salida, /3 archivos correctos/);
  const est = (await api('GET', '/plataforma/copia-externa', PLAT)).body;
  assert.ok(est.ultima_copia && est.errores === 0);
  const f = path.join(carpeta, 'configuracion.json.cdw');
  const b = await readFile(f);
  const malo = Buffer.from(b); malo[malo.length - 3] ^= 1;
  await writeFile(f, malo);
  assert.equal((await recuperar(FRASE, 'comprobar', carpeta)).codigo, 1, 'detecta un archivo dañado');
  await writeFile(f, b);
});

test('desastre: con la carpeta y la frase se levanta Codiwork en otro servidor', async () => {
  const claro = path.join(dir, 'claro');
  assert.equal((await recuperar(FRASE, 'abrir', carpeta, claro)).codigo, 0);
  const cfg = JSON.parse(await readFile(path.join(claro, 'configuracion.json'), 'utf8'));
  assert.equal(cfg.variables.APP_SECRET, 'secreto-original-xyz');
  assert.equal(cfg.usuarios_plataforma[0].correo, 'p@p.mx');
  const antes = { ...process.env };
  const vieja = base;
  Object.assign(process.env, { APP_SECRET: cfg.variables.APP_SECRET, STORAGE_DIR: path.join(dir, 'st2'), RESPALDOS_DIR: path.join(dir, 'rs2') });
  await cp(path.join(claro, 'empresa-' + id), path.join(dir, 'rs2', 'empresa-' + id), { recursive: true });
  const nueva = await crearDb({ url: '', dir: 'memory' });
  const s2 = crearApp(nueva).listen(0);
  try {
    const archivo = readdirSync(path.join(dir, 'rs2', 'empresa-' + id)).find((x) => x.startsWith('datos-'));
    const r = await restaurarEmpresa(nueva, id, archivo, { por: 'prueba' });
    assert.equal(r.fotos_recuperadas, 1);
    assert.deepEqual((await verificarCadena(nueva, id)).problemas, []);
    base = 'http://127.0.0.1:' + s2.address().port + '/api';
    assert.equal((await api('POST', '/kiosco/checar', K, { pin: '1357', tipo: 'salida' })).status, 201, 'el PIN sirve porque se recuperó APP_SECRET');
  } finally { s2.close(); await nueva.close(); base = vieja; Object.assign(process.env, antes); }
});

test('una lista vacía no borra copias; una empresa eliminada sí', async () => {
  const d = path.join(carpeta, 'empresa-' + id);
  const guardado = process.env.RESPALDOS_DIR;
  process.env.RESPALDOS_DIR = path.join(dir, 'vacio');
  await correr('copia-externa.mjs', conexion);
  assert.ok(existsSync(d));
  process.env.RESPALDOS_DIR = guardado;
  await db.query("UPDATE empresas SET eliminar_desde = '2020-01-01' WHERE id = $1", [id]);
  assert.equal((await api('POST', '/plataforma/empresas/' + id + '/eliminar', PLAT, { nombre: 'Uno', contrasena: CLAVE })).status, 200);
  await correr('copia-externa.mjs', conexion);
  assert.ok(!existsSync(d));
});
