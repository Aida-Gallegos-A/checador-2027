// Espacio y capacidad: cuánto ocupa cada empresa (fotos, datos y respaldos), cuánto crece y cuándo conviene
// cambiar de infraestructura. Solo tamaños y conteos: nunca el contenido.
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { dirAlmacen, dirBase, dirRespaldos } from './lib/rutas.js';
import { RFC_DEMO } from './demo.js';

const GB = 1024 ** 3;
const DIA_MS = 86400000;
const CACHE_MS = 10 * 60 * 1000;
let cache = null; // { en, datos }

/** Bytes y archivos de una carpeta, recorriéndola completa. Una carpeta que no existe cuenta 0. */
export async function tamanoCarpeta(dir) {
  let bytes = 0;
  let archivos = 0;
  const pendientes = [dir];
  while (pendientes.length) {
    const actual = pendientes.pop();
    const entradas = await readdir(actual, { withFileTypes: true }).catch(() => []);
    const files = [];
    for (const e of entradas) {
      if (e.isDirectory()) pendientes.push(path.join(actual, e.name));
      else if (e.isFile()) files.push(path.join(actual, e.name));
    }
    for (let i = 0; i < files.length; i += 64) {
      const tamanos = await Promise.all(files.slice(i, i + 64).map((f) => stat(f).then((s) => s.size, () => 0)));
      for (const t of tamanos) { bytes += t; archivos += 1; }
    }
  }
  return { bytes, archivos };
}

/**
 * Recomendaciones según el uso real. Umbrales:
 * - Base embebida (PGlite) con 4+ empresas reales → pasar a PostgreSQL administrado (2-3: planearlo).
 * - Disco al 70% o se llena en menos de 6 meses → mover fotos ya; al 40% o 20 GB de fotos → planearlo.
 */
export function recomendaciones({ base, empresasReales, usoPct, mesesParaLlenar, fotosBytes }) {
  const r = [];
  if (base === 'pglite') {
    if (empresasReales >= 4) r.push({ nivel: 'alta', tema: 'base', texto: `Ya tienes ${empresasReales} empresas reales con la base integrada (PGlite). Es momento de pasarla a un PostgreSQL administrado (Neon, Supabase o similar) para que un corte del servidor no ponga en riesgo los datos.` });
    else if (empresasReales >= 2) r.push({ nivel: 'media', tema: 'base', texto: `Llevas ${empresasReales} empresas reales con la base integrada (PGlite). Funciona bien, pero planea pasarla a un PostgreSQL administrado antes de la 4.ª empresa.` });
  }
  if (usoPct >= 70 || (mesesParaLlenar !== null && mesesParaLlenar < 6)) {
    r.push({ nivel: 'alta', tema: 'fotos', texto: `El espacio del plan va al ${Math.round(usoPct)}%${mesesParaLlenar !== null ? ` y al ritmo actual se llena en unos ${Math.max(0, Math.floor(mesesParaLlenar))} meses` : ''}. Mueve las fotos a un almacenamiento de archivos (S3, Cloudflare R2 o similar) cuanto antes.` });
  } else if (usoPct >= 40 || fotosBytes >= 20 * GB) {
    r.push({ nivel: 'media', tema: 'fotos', texto: 'Las fotos ya ocupan buena parte del espacio. Planea moverlas a un almacenamiento de archivos (S3, Cloudflare R2 o similar) en los próximos meses.' });
  }
  if (!r.length) r.push({ nivel: 'ok', tema: 'general', texto: 'Todo en orden: el plan actual alcanza con holgura para el uso de hoy.' });
  return r;
}

/** Uso de espacio de todas las empresas y del servidor. `planGb`: capacidad del plan de hosting. */
export async function usoDeEspacio(db, { planGb = 50, fresco = false } = {}) {
  if (!fresco && cache && Date.now() - cache.en < CACHE_MS) return conPlan(cache.datos, planGb);

  const { rows: empresas } = await db.query(
    `SELECT e.id, e.nombre, e.activa, e.rfc,
            (SELECT count(*)::int FROM empleados x WHERE x.empresa_id = e.id AND x.activo) AS empleados_activos,
            (SELECT count(*)::int FROM bitacora b WHERE b.empresa_id = e.id) AS eventos,
            (SELECT coalesce(sum(pg_column_size(b.*)), 0)::bigint FROM bitacora b WHERE b.empresa_id = e.id) AS datos_bytes,
            (SELECT coalesce(sum(pg_column_size(b.*)), 0)::bigint FROM bitacora b WHERE b.empresa_id = e.id AND b.hora_servidor > now() - interval '30 days') AS datos_30d,
            (SELECT min(b.hora_servidor) FROM bitacora b WHERE b.empresa_id = e.id) AS primera_actividad
       FROM empresas e ORDER BY e.activa DESC, e.nombre`,
  );
  const { rows: fotos } = await db.query(
    `SELECT empresa_id, datos->'evidencia'->>'foto_archivo' AS archivo,
            max((datos->'evidencia'->>'foto_bytes')::bigint) AS bytes, min(hora_servidor) AS primera
       FROM bitacora WHERE datos->'evidencia'->>'foto_archivo' IS NOT NULL GROUP BY 1, 2`,
  );

  const hace30 = Date.now() - 30 * DIA_MS;
  const porEmpresa = new Map(empresas.map((e) => [e.id, { fotos: 0, fotosBytes: 0, fotos30d: 0 }]));
  for (const f of fotos) {
    const p = porEmpresa.get(f.empresa_id);
    if (!p) continue;
    // Las fotos viejas pueden no traer su tamaño anotado: se mide el archivo.
    const bytes = f.bytes != null ? Number(f.bytes) : await stat(path.join(dirAlmacen(), 'fotos', path.basename(f.archivo))).then((s) => s.size, () => 0);
    p.fotos += 1;
    p.fotosBytes += bytes;
    if (new Date(f.primera).getTime() > hace30) p.fotos30d += bytes;
  }

  const filas = [];
  for (const e of empresas) {
    const p = porEmpresa.get(e.id);
    const respaldos = await tamanoCarpeta(path.join(dirRespaldos(), `empresa-${e.id}`));
    // Una empresa con menos de 30 días de uso se proyecta con los días que lleva (mínimo 7, para no exagerar).
    const dias = e.primera_actividad ? Math.min(30, Math.max(7, (Date.now() - new Date(e.primera_actividad).getTime()) / DIA_MS)) : 30;
    const escala = 30 / dias;
    // Al mes crecen las fotos nuevas dos veces (original y su copia de respaldo) y los datos.
    const mensual = Math.round((p.fotos30d * 2 + Number(e.datos_30d)) * escala);
    filas.push({
      id: e.id, nombre: e.nombre, activa: e.activa, demo: e.rfc === RFC_DEMO,
      empleados_activos: e.empleados_activos, eventos: e.eventos,
      fotos: p.fotos, fotos_bytes: p.fotosBytes, datos_bytes: Number(e.datos_bytes), respaldos_bytes: respaldos.bytes,
      total_bytes: p.fotosBytes + Number(e.datos_bytes) + respaldos.bytes,
      crecimiento_mensual_bytes: e.activa ? mensual : 0,
      por_empleado_mes_bytes: e.activa && e.empleados_activos ? Math.round(mensual / e.empleados_activos) : null,
    });
  }

  const base = process.env.DATABASE_URL ? 'postgres' : 'pglite';
  const baseBytes = base === 'postgres'
    ? Number((await db.query('SELECT pg_database_size(current_database()) AS b')).rows[0].b)
    : (await tamanoCarpeta(dirBase())).bytes;
  const fotosDisco = await tamanoCarpeta(path.join(dirAlmacen(), 'fotos'));
  const respaldosDisco = await tamanoCarpeta(dirRespaldos());
  const datos = {
    calculado_en: new Date().toISOString(),
    base,
    servidor: {
      // Con PostgreSQL externo la base no ocupa el disco del hosting.
      base_bytes: baseBytes, base_en_disco: base === 'pglite',
      fotos_bytes: fotosDisco.bytes, fotos_archivos: fotosDisco.archivos, respaldos_bytes: respaldosDisco.bytes,
      total_bytes: (base === 'pglite' ? baseBytes : 0) + fotosDisco.bytes + respaldosDisco.bytes,
    },
    crecimiento_mensual_bytes: filas.reduce((s, f) => s + f.crecimiento_mensual_bytes, 0),
    empresas_reales: filas.filter((f) => f.activa && !f.demo).length,
    empresas: filas,
  };
  cache = { en: Date.now(), datos };
  return conPlan(datos, planGb);
}

function conPlan(datos, planGb) {
  const planBytes = planGb * GB;
  const usado = datos.servidor.total_bytes;
  const usoPct = planBytes ? (usado / planBytes) * 100 : 0;
  const mesesParaLlenar = datos.crecimiento_mensual_bytes > 0 ? Math.max(0, (planBytes - usado) / datos.crecimiento_mensual_bytes) : null;
  return {
    ...datos, plan_gb: planGb, uso_pct: Math.round(usoPct * 10) / 10,
    meses_para_llenar: mesesParaLlenar === null ? null : Math.round(mesesParaLlenar * 10) / 10,
    recomendaciones: recomendaciones({ base: datos.base, empresasReales: datos.empresas_reales, usoPct, mesesParaLlenar, fotosBytes: datos.servidor.fotos_bytes }),
  };
}
