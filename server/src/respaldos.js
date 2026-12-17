// Datos de una empresa: exportar (para el cliente), respaldar, restaurar y eliminar por completo.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { agregarEvento } from './lib/cadena.js';
import { revisarCopia } from './lib/copia.js';
import { fechaLocal } from './lib/jornada.js';
import { conservacionEmpresa } from './lib/conservacion.js';
import { dirAlmacen, dirRespaldos } from './lib/rutas.js';
import { crearZip, ZIP_MAX_BYTES } from './lib/zip.js';

const FORMATO = 'codiwork-respaldo';
const DIARIOS = 14;
const MENSUALES = 12;

// En orden de dependencia: así se insertan al restaurar y, al revés, así se borran.
const TABLAS = {
  empresas: 't.id = $1',
  cadena_cabeza: 't.empresa_id = $1',
  centros: 't.empresa_id = $1',
  empleados: 't.empresa_id = $1',
  sitios: 't.empresa_id = $1',
  empleado_sitios: 't.sitio_id IN (SELECT id FROM sitios WHERE empresa_id = $1)',
  puntos_ronda: 't.empresa_id = $1',
  usuarios: 't.empresa_id = $1',
  dispositivos: 't.empresa_id = $1',
  pagos: 't.empresa_id = $1',
  bitacora: 't.empresa_id = $1',
};
const CON_ID = ['empresas', 'centros', 'empleados', 'sitios', 'puntos_ronda', 'usuarios', 'dispositivos', 'pagos', 'bitacora'];
// Lo que sirve para entrar al sistema no sale en la copia del cliente.
const CREDENCIALES = { centros: ['token_kiosco_hash'], empleados: ['pin_indice', 'nip_hash', 'nip_sal'], usuarios: ['contrasena_hash'], dispositivos: ['token_hash', 'push_suscripcion'] };

const sha = (b) => createHash('sha256').update(b).digest('hex');
const dirFotos = () => path.join(dirAlmacen(), 'fotos');
const dirEmpresa = (id) => path.join(dirRespaldos(), `empresa-${Number(id)}`);
const ARCHIVO = /^datos-\d{8}-\d{9}\.json\.gz$/;
const FOTO = /^[0-9a-f]{64}\.(jpg|png|webp|pdf)$/; // pdf: escaneo de la bitácora en papel

/** Foto exacta de los datos de una empresa en un momento. */
export async function leerEmpresa(db, empresaId) {
  return db.transaction(async (tx) => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const tablas = {};
    for (const [t, filtro] of Object.entries(TABLAS)) {
      const orden = t === 'empleado_sitios' ? 'empleado_id, sitio_id' : t === 'cadena_cabeza' ? 'empresa_id' : 'id';
      tablas[t] = (await tx.query(`SELECT to_jsonb(t) AS f FROM ${t} t WHERE ${filtro} ORDER BY ${orden}`, [empresaId])).rows.map((r) => r.f);
    }
    if (!tablas.empresas.length) return null;
    return tablas;
  });
}

const fotosDe = (tablas) => [...new Map(tablas.bitacora.map((e) => e.datos?.evidencia).filter((v) => FOTO.test(v?.foto_archivo ?? ''))
  .map((v) => [v.foto_archivo, v.foto_sha256])).entries()].map(([archivo, sha256]) => ({ archivo, sha256 }));

// ---------- Exportación para el cliente ----------

const celda = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // que Excel no lo ejecute como fórmula
  return `"${s.replaceAll('"', '""')}"`;
};
export const csv = (filas) => '﻿' + filas.map((f) => f.map(celda).join(',')).join('\r\n');

/** ZIP con todo lo de la empresa: datos, registros en CSV (Excel) y fotos. Sin contraseñas ni claves de acceso. */
export async function exportarEmpresa(db, empresaId, crearSalida) {
  const tablas = await leerEmpresa(db, empresaId);
  if (!tablas) throw Object.assign(new Error('Empresa no encontrada'), { status: 404 });
  const revision = revisarCopia(tablas);
  const zona = tablas.empresas[0].zona_horaria;
  const fotos = fotosDe(tablas);
  let bytes = 0;
  for (const f of fotos) bytes += await stat(path.join(dirFotos(), f.archivo)).then((s) => s.size, () => 0);
  if (bytes > ZIP_MAX_BYTES - 300 * 1024 ** 2) throw Object.assign(new Error('Tus fotos superan el tamaño de una sola descarga. Escríbenos y te las entregamos por partes.'), { status: 413 });

  const limpias = Object.fromEntries(Object.entries(tablas).map(([t, filas]) => [t, filas.map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => !CREDENCIALES[t]?.includes(k))))]));
  const nombre = new Map(tablas.empleados.map((e) => [e.id, e]));
  const local = (h) => new Date(h).toLocaleString('sv-SE', { timeZone: zona });
  const registros = csv([
    ['evento', 'numero', 'trabajador', 'clase', 'tipo', 'hora_local', 'hora_servidor', 'lugar', 'motivo', 'solicito', 'decidio', 'revisar', 'huella'],
    ...tablas.bitacora.map((e) => [e.id, nombre.get(e.empleado_id)?.numero, nombre.get(e.empleado_id)?.nombre, e.clase, e.datos.tipo ?? e.datos.accion ?? e.datos.asunto,
      local(e.hora), local(e.hora_servidor), e.datos.lugar_nombre ?? e.datos.lugar, e.datos.motivo, e.datos.solicitado_por, e.datos.decidido_por, (e.datos.banderas ?? []).join(' '), e.hash]),
  ]);

  const zip = crearZip(await crearSalida());
  const manifiesto = { formato: 'codiwork-exportacion', version: 1, creado_en: new Date().toISOString(), empresa: tablas.empresas[0].nombre, cadena: revision, archivos: {}, fotos_faltantes: [] };
  const agregar = async (n, datos, o) => { const b = Buffer.from(datos); manifiesto.archivos[n] = sha(b); await zip.agregar(n, b, o); };
  await agregar('LEEME.txt', [
    `Datos de ${tablas.empresas[0].nombre} en Codiwork`, `Generado: ${local(new Date())} (${zona})`, '',
    'registros.csv   todos los eventos; se abre con Excel', 'datos/          cada tabla completa en JSON', 'fotos/          evidencia; el nombre es su huella SHA-256',
    'manifiesto.json huella de cada archivo y resultado de la verificación', '',
    `Bitácora: ${revision.total} eventos, cadena ${revision.integra ? 'ÍNTEGRA' : 'CON ALTERACIONES'}.`,
    'Contiene datos personales: guárdalo en un lugar seguro. No incluye contraseñas, PIN ni claves de acceso.',
  ].join('\r\n'));
  await agregar('registros.csv', registros);
  for (const [t, filas] of Object.entries(limpias)) await agregar(`datos/${t}.json`, JSON.stringify(filas, null, 1));
  for (const f of fotos) {
    const b = await readFile(path.join(dirFotos(), f.archivo)).catch(() => null);
    if (b && sha(b) === f.sha256) await agregar(`fotos/${f.archivo}`, b, { comprimir: false });
    else manifiesto.fotos_faltantes.push(f.archivo);
  }
  await zip.agregar('manifiesto.json', JSON.stringify(manifiesto, null, 1));
  await zip.terminar();
  return { eventos: revision.total, fotos: fotos.length - manifiesto.fotos_faltantes.length, integra: revision.integra };
}

// ---------- Respaldos ----------

/** Guarda una copia de los datos y de las fotos nuevas, y comprueba que se puede leer y que su cadena cuadra. */
export async function respaldarEmpresa(db, empresaId, { tipo = 'automatico', por = 'Codiwork' } = {}) {
  const tablas = await leerEmpresa(db, empresaId);
  if (!tablas) return null;
  const dir = dirEmpresa(empresaId);
  await mkdir(path.join(dir, 'fotos'), { recursive: true });
  const fotos = fotosDe(tablas);
  const ahora = new Date();
  const marca = ahora.toISOString().replace(/[-:.TZ]/g, '');
  const archivo = `datos-${marca.slice(0, 8)}-${marca.slice(8)}.json.gz`;
  const gz = gzipSync(JSON.stringify({ formato: FORMATO, version: 1, creado_en: ahora.toISOString(), empresa_id: empresaId, fotos, tablas }));
  await writeFile(path.join(dir, `${archivo}.tmp`), gz);
  await rename(path.join(dir, `${archivo}.tmp`), path.join(dir, archivo));

  let faltantes = 0;
  for (const f of fotos) {
    const destino = path.join(dir, 'fotos', f.archivo);
    if (existsSync(destino)) continue;
    const b = await readFile(path.join(dirFotos(), f.archivo)).catch(() => null);
    if (!b || sha(b) !== f.sha256) { faltantes += 1; continue; }
    await writeFile(`${destino}.tmp`, b);
    await rename(`${destino}.tmp`, destino);
  }
  // Se vuelve a leer del disco: un respaldo que no se puede abrir no cuenta.
  const releido = await readFile(path.join(dir, archivo));
  const revision = sha(releido) === sha(gz) ? revisarCopia(JSON.parse(gunzipSync(releido)).tablas) : { integra: false, total: 0 };
  const { rows: [r] } = await db.query(
    `INSERT INTO respaldos (empresa_id, archivo, sha256, bytes, eventos, fotos, fotos_faltantes, integro, tipo, creado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, archivo, bytes, eventos, fotos, fotos_faltantes, integro, tipo, creado_por, creado_en`,
    [empresaId, archivo, sha(gz), gz.length, revision.total, fotos.length, faltantes, revision.integra, tipo, por],
  );
  await depurar(db, empresaId);
  return r;
}

/** Conserva los últimos 14 y el primero de cada uno de los últimos 12 meses. Solo cuentan los íntegros. */
async function depurar(db, empresaId) {
  const { rows } = await db.query(`SELECT id, archivo, integro FROM respaldos WHERE empresa_id = $1 ORDER BY archivo DESC`, [empresaId]);
  const buenos = rows.filter((r) => r.integro);
  const guardar = new Set(buenos.slice(0, DIARIOS).map((r) => r.id));
  const meses = new Map();
  for (const r of buenos) meses.set(r.archivo.slice(6, 12), r.id); // van del más nuevo al más viejo: queda el primero del mes
  for (const id of [...meses.values()].slice(0, MENSUALES)) guardar.add(id);
  for (const r of rows.filter((x) => !x.integro).slice(0, 3)) guardar.add(r.id); // para investigar
  for (const r of rows) {
    if (guardar.has(r.id)) continue;
    await unlink(path.join(dirEmpresa(empresaId), path.basename(r.archivo))).catch(() => {});
    await db.query(`DELETE FROM respaldos WHERE id = $1`, [r.id]);
  }
}

/** Respalda a quien no tenga copia en las últimas 24 h y termina borrados de archivos pendientes. */
export async function tareasDiarias(db) {
  const { rows } = await db.query(
    `SELECT e.id FROM empresas e WHERE NOT EXISTS (
        SELECT 1 FROM respaldos r WHERE r.empresa_id = e.id AND r.integro AND r.creado_en > now() - interval '24 hours')`,
  );
  for (const { id } of rows) {
    try {
      const r = await respaldarEmpresa(db, id);
      if (r && !r.integro) console.error(`Respaldo de la empresa ${id}: la copia no pasó la verificación`);
    } catch (e) { console.error(`Respaldo de la empresa ${id}:`, e); }
  }
  const { rows: bajas } = await db.query(`SELECT id, empresa_id, archivos_pendientes FROM bajas_empresa WHERE archivos_pendientes <> '[]'::jsonb`);
  for (const b of bajas) await borrarArchivos(db, b.id, b.empresa_id, b.archivos_pendientes);
}

/** Copias en disco (sirve aunque se haya perdido la base). Solo datos de control, nunca su contenido. */
export async function copiasEnDisco(db) {
  const { rows } = await db.query(`SELECT id, nombre FROM empresas`);
  const existentes = new Map(rows.map((r) => [r.id, r.nombre]));
  const lista = [];
  for (const d of await readdir(dirRespaldos()).catch(() => [])) {
    const id = Number(/^empresa-(\d+)$/.exec(d)?.[1]);
    if (!id) continue;
    const ultimo = (await readdir(path.join(dirRespaldos(), d))).filter((x) => ARCHIVO.test(x)).sort().at(-1);
    if (ultimo) lista.push({ empresa_id: id, archivo: ultimo, nombre: existentes.get(id) ?? null, existe: existentes.has(id) });
  }
  return lista;
}

/**
 * Restaura una empresa que YA NO existe en la base, con sus mismos identificadores (los hashes dependen de ellos).
 * Nunca sobrescribe. Si algo no cuadra, no se guarda nada.
 */
export async function restaurarEmpresa(db, empresaId, archivo, { por }) {
  if (!ARCHIVO.test(archivo)) throw Object.assign(new Error('Archivo inválido'), { status: 400 });
  const dir = dirEmpresa(empresaId);
  const crudo = await readFile(path.join(dir, archivo)).catch(() => null);
  if (!crudo) throw Object.assign(new Error('No se encontró el respaldo'), { status: 404 });
  const copia = JSON.parse(gunzipSync(crudo));
  if (copia.formato !== FORMATO || copia.empresa_id !== empresaId) throw Object.assign(new Error('Este archivo no es un respaldo de esa empresa'), { status: 400 });
  const revision = revisarCopia(copia.tablas);
  if (!revision.integra) throw Object.assign(new Error('La cadena de este respaldo no está íntegra'), { status: 409 });

  await db.transaction(async (tx) => {
    if ((await tx.query(`SELECT 1 FROM empresas WHERE id = $1`, [empresaId])).rows.length) throw Object.assign(new Error('La empresa todavía existe: un respaldo no la sobrescribe'), { status: 409 });
    if ((await tx.query(`SELECT 1 FROM bajas_empresa WHERE empresa_id = $1`, [empresaId])).rows.length) throw Object.assign(new Error('Esta empresa se eliminó de forma definitiva y no se puede restaurar'), { status: 409 });
    for (const t of Object.keys(TABLAS)) {
      const filas = copia.tablas[t] ?? [];
      if (!filas.length) continue;
      const { rows } = await tx.query(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`, [t]);
      const columnas = rows.map((r) => r.c).filter((c) => c in filas[0]).map((c) => `"${c}"`).join(', ');
      for (let i = 0; i < filas.length; i += 500) {
        await tx.query(`INSERT INTO ${t} (${columnas}) SELECT ${columnas} FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb)`, [JSON.stringify(filas.slice(i, i + 500))]);
      }
    }
    for (const t of CON_ID) await tx.query(`SELECT setval('${t}_id_seq', GREATEST((SELECT COALESCE(max(id), 1) FROM ${t}), (SELECT last_value FROM ${t}_id_seq)))`);
    await agregarEvento(tx, { empresa_id: empresaId, clase: 'nota', datos: { asunto: 'empresa_restaurada', respaldo: archivo, hasta_evento: revision.ultimo_hash, registrado_por: por } });
  });
  let fotos = 0;
  await mkdir(dirFotos(), { recursive: true });
  for (const f of copia.fotos) {
    if (!FOTO.test(f.archivo) || existsSync(path.join(dirFotos(), f.archivo))) continue;
    if (await copyFile(path.join(dir, 'fotos', f.archivo), path.join(dirFotos(), f.archivo)).then(() => true, () => false)) fotos += 1;
  }
  return { eventos: revision.total, fotos_recuperadas: fotos };
}

// ---------- Eliminación definitiva ----------

/**
 * Borra TODO lo de una empresa. La base solo lo permite si su cierre ya venció y no hay retención legal
 * (lo revisa también el candado de la bitácora). Deja una constancia sin datos de trabajadores.
 */
export async function eliminarEmpresa(db, empresaId, { por }) {
  const baja = await db.transaction(async (tx) => {
    const { rows: [e] } = await tx.query(`SELECT * FROM empresas WHERE id = $1 FOR UPDATE`, [empresaId]);
    if (!e) throw Object.assign(new Error('Empresa no encontrada'), { status: 404 });
    if (!e.eliminar_desde) throw Object.assign(new Error('Primero hay que iniciar el cierre de la cuenta'), { status: 409 });
    if (e.retencion_legal) throw Object.assign(new Error('La cuenta tiene retención legal: no se puede eliminar'), { status: 409 });
    const desde = typeof e.eliminar_desde === 'string' ? e.eliminar_desde.slice(0, 10) : new Date(e.eliminar_desde).toISOString().slice(0, 10);
    if (desde > fechaLocal(new Date(), 'America/Mexico_City')) throw Object.assign(new Error(`Aún no se puede eliminar: el cliente puede descargar sus datos hasta el ${desde}`), { status: 409 });
    // Lineamientos de la STPS: con registros, todo se conserva al menos un año desde el cierre (o desde la última baja).
    const { rows: [{ n: checadas }] } = await tx.query(`SELECT count(*)::int AS n FROM bitacora WHERE empresa_id = $1 AND clase = 'checada'`, [empresaId]);
    const { conservar_hasta: conservar } = checadas ? await conservacionEmpresa(tx, e) : {};
    if (conservar && conservar > fechaLocal(new Date(), 'America/Mexico_City')) {
      throw Object.assign(new Error(`Aún no se puede eliminar: por ley los registros se conservan hasta el ${conservar} (un año después del cierre o de la última baja)`), { status: 409 });
    }

    const { rows: fotos } = await tx.query(
      `SELECT DISTINCT datos->'evidencia'->>'foto_archivo' AS a FROM bitacora WHERE empresa_id = $1 AND datos->'evidencia'->>'foto_archivo' IS NOT NULL`, [empresaId],
    );
    const { rows: [n] } = await tx.query(
      `SELECT (SELECT count(*)::int FROM bitacora WHERE empresa_id = $1) AS eventos, (SELECT count(*)::int FROM empleados WHERE empresa_id = $1) AS empleados,
              (SELECT ultimo_hash FROM cadena_cabeza WHERE empresa_id = $1) AS ultimo_hash`, [empresaId],
    );
    await tx.query(`SELECT set_config('codiwork.baja_empresa', $1, true)`, [String(empresaId)]);
    await tx.query(`DELETE FROM respaldos WHERE empresa_id = $1`, [empresaId]);
    await tx.query(`DELETE FROM mensajes WHERE empresa_id = $1`, [empresaId]);
    await tx.query(`DELETE FROM sesiones WHERE usuario_id IN (SELECT id FROM usuarios WHERE empresa_id = $1)`, [empresaId]);
    await tx.query(`DELETE FROM activaciones WHERE empleado_id IN (SELECT id FROM empleados WHERE empresa_id = $1)`, [empresaId]);
    await tx.query(`DELETE FROM enlaces_firma WHERE empresa_id = $1`, [empresaId]);
    await tx.query(`DELETE FROM claves_nip WHERE empresa_id = $1`, [empresaId]);
    await tx.query(`DELETE FROM vinculaciones_qr WHERE empresa_id = $1`, [empresaId]);
    for (const [t, filtro] of Object.entries(TABLAS).reverse()) await tx.query(`DELETE FROM ${t} t WHERE ${filtro}`, [empresaId]);
    const { rows: [b] } = await tx.query(
      `INSERT INTO bajas_empresa (empresa_id, nombre, rfc, eventos, empleados, ultimo_hash, eliminado_por, archivos_pendientes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) RETURNING *`,
      [empresaId, e.nombre, e.rfc, n.eventos, n.empleados, n.ultimo_hash, por, JSON.stringify(['(respaldos)', ...fotos.map((f) => f.a).filter((a) => FOTO.test(a))])],
    );
    return b;
  });
  const pendientes = await borrarArchivos(db, baja.id, empresaId, baja.archivos_pendientes);
  try { await db.exec('VACUUM'); } catch (e) { console.error('VACUUM:', e.message); }
  return { id: baja.id, eventos: baja.eventos, empleados: baja.empleados, archivos_pendientes: pendientes };
}

/** Borra fotos y respaldos; lo que falle se reintenta después. Una foto que otra empresa también usa se conserva. */
async function borrarArchivos(db, bajaId, empresaId, lista) {
  const quedan = [];
  for (const a of lista) {
    try {
      if (a === '(respaldos)') await rm(dirEmpresa(empresaId), { recursive: true, force: true });
      else if (FOTO.test(a) && !(await db.query(`SELECT 1 FROM bitacora WHERE datos->'evidencia'->>'foto_archivo' = $1 LIMIT 1`, [a])).rows.length) await rm(path.join(dirFotos(), a), { force: true });
    } catch { quedan.push(a); }
  }
  await db.query(`UPDATE bajas_empresa SET archivos_pendientes = $2::jsonb WHERE id = $1`, [bajaId, JSON.stringify(quedan)]);
  return quedan.length;
}
