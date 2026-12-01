// Baja la copia externa (cifrada) a esta computadora. La ejecuta la tarea "Codiwork copia externa" todos los días.
// Uso: node copia-externa.mjs [archivo-de-conexion.json]
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const CONEXION = process.argv[2] ?? path.join(process.env.LOCALAPPDATA ?? '.', 'Codiwork', 'conexion.json');
const RUTA = /^(configuracion\.json|empresa-\d+\/(datos-\d{8}-\d{9}\.json\.gz|fotos\/[0-9a-f]{64}\.(jpg|png|webp)))$/;
const DIARIOS = 30;
const MENSUALES = 24;

const { url, token, carpeta } = JSON.parse((await readFile(CONEXION, 'utf8')).replace(/^﻿/, ''));
if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error('La conexión debe ser https');
await mkdir(carpeta, { recursive: true });
const log = async (t) => { console.log(t); await appendFile(path.join(carpeta, 'bitacora-copias.txt'), `${new Date().toLocaleString('es-MX')}  ${t}\r\n`).catch(() => {}); };
const pedir = async (ruta, opc = {}) => {
  const r = await fetch(`${url}/api/externa${ruta}`, { ...opc, redirect: 'error', signal: AbortSignal.timeout(120_000), headers: { authorization: `Bearer ${token}`, ...opc.headers } });
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => null))?.error ?? `Error ${r.status}`), { status: r.status });
  return r;
};
async function guardar(destino, b) {
  await mkdir(path.dirname(destino), { recursive: true });
  await writeFile(`${destino}.tmp`, b);
  await rename(`${destino}.tmp`, destino);
}
const existe = (f) => stat(f).then((s) => s.size > 0, () => false);

let nuevos = 0;
let errores = 0;
let total = 0;
try {
  const inv = await (await pedir('/inventario')).json();
  if (!/^[0-9a-f]{16}$/.test(inv.llave.id)) throw new Error('Respuesta inválida');
  await guardar(path.join(carpeta, 'llaves', `${inv.llave.id}.json`), JSON.stringify(inv.llave.privada_cifrada));
  const estadoF = path.join(carpeta, 'estado.json');
  const estado = JSON.parse(await readFile(estadoF, 'utf8').catch(() => '{}'));

  // Llave nueva: se vuelve a bajar todo, para que baste con la frase nueva.
  const cambioLlave = estado.llave !== inv.llave.id;
  const hechos = new Set(estado.llave_completa === inv.llave.id ? [] : estado.con_llave === inv.llave.id ? estado.hechos ?? [] : []);
  for (const a of inv.archivos) {
    if (!RUTA.test(a.ruta)) { errores += 1; continue; }
    total += 1;
    const destino = path.join(carpeta, ...`${a.ruta}.cdw`.split('/'));
    const vigente = await existe(destino) && (a.version ? estado.version === a.version : true) && (!cambioLlave || hechos.has(a.ruta));
    if (vigente) continue;
    try {
      const r = await pedir(`/archivo?ruta=${encodeURIComponent(a.ruta)}`);
      const b = Buffer.from(await r.arrayBuffer());
      if (createHash('sha256').update(b).digest('hex') !== r.headers.get('x-sha256')) throw new Error('llegó incompleto');
      await guardar(destino, b);
      if (a.version) estado.version = a.version;
      hechos.add(a.ruta);
      nuevos += 1;
    } catch (e) { errores += 1; await log(`No se pudo bajar ${a.ruta}: ${e.message}`); if (e.status === 401 || e.status === 429) break; }
  }
  if (errores === 0) await guardar(estadoF, JSON.stringify({ llave: inv.llave.id, llave_completa: inv.llave.id, version: estado.version, fecha: new Date().toISOString() }));
  else await guardar(estadoF, JSON.stringify({ ...estado, con_llave: inv.llave.id, hechos: [...hechos] }));

  // Se borra lo de empresas eliminadas de forma definitiva. Nunca por el simple hecho de no aparecer en la lista.
  for (const id of inv.bajas.filter(Number.isInteger)) {
    const d = path.join(carpeta, `empresa-${id}`);
    if (await stat(d).catch(() => null)) { await rm(d, { recursive: true, force: true }); await log(`Se borró la copia de la empresa ${id}, eliminada de Codiwork.`); }
  }
  // Se conservan 30 copias de datos y una por mes (24 meses).
  for (const d of (await readdir(carpeta)).filter((x) => /^empresa-\d+$/.test(x))) {
    const f = (await readdir(path.join(carpeta, d))).filter((x) => /^datos-.*\.cdw$/.test(x)).sort().reverse();
    const meses = new Map();
    for (const x of f) meses.set(x.slice(6, 12), x);
    const guardarEstos = new Set([...f.slice(0, DIARIOS), ...[...meses.values()].slice(0, MENSUALES)]);
    for (const x of f) if (!guardarEstos.has(x)) await rm(path.join(carpeta, d, x));
  }
  if (cambioLlave && estado.llave) await log('La frase cambió: se bajó todo con la nueva. Las copias anteriores se abren con la frase anterior.');
} catch (e) { errores += 1; await log(`La copia falló: ${e.message}`); }

await pedir('/resultado', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archivos: total, errores }) }).catch(() => {});
await log(errores ? `Terminó con ${errores} error(es). Archivos nuevos: ${nuevos}.` : `Copia completa: ${total} archivos, ${nuevos} nuevos.`);
process.exitCode = errores ? 1 : 0;
