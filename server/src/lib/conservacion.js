// Conservación de la información (lineamientos de la STPS, fase 8). Todo se conserva al menos un año desde el cierre
// de la empresa, o un año desde la baja de cada trabajador si esa fecha es posterior. Mientras tanto la cuenta queda de
// solo lectura y descargable, y no se puede eliminar antes (lo revisan la aplicación y el candado de la bitácora).
import { fechaLocal } from './jornada.js';

export const ANIOS_CONSERVACION = 1;
const iso = (d) => (d ? (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10)) : null);
const mayor = (...f) => f.filter(Boolean).sort().at(-1) ?? null;

/** La misma fecha un año después (el 29 de febrero pasa al 28). */
export function unAnioDespues(fecha) {
  const [y, m, d] = iso(fecha).split('-').map(Number);
  const t = new Date(Date.UTC(y + ANIOS_CONSERVACION, m - 1, d));
  if (t.getUTCMonth() !== m - 1) t.setUTCDate(0);
  return t.toISOString().slice(0, 10);
}

/** Fecha de baja de cada trabajador dado de baja: la de su última baja en la bitácora. */
export async function fechasDeBaja(db, empresa) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (b.empleado_id) b.empleado_id, b.hora_servidor FROM bitacora b
       JOIN empleados e ON e.id = b.empleado_id AND e.empresa_id = b.empresa_id AND NOT e.activo
      WHERE b.empresa_id = $1 AND b.clase = 'nota' AND b.datos->>'asunto' = 'baja_empleado'
      ORDER BY b.empleado_id, b.id DESC`,
    [empresa.id],
  );
  return new Map(rows.map((r) => [r.empleado_id, fechaLocal(r.hora_servidor, empresa.zona_horaria)]));
}

/** Hasta cuándo se conservan los datos de un trabajador dado de baja. */
export const conservarTrabajador = (fechaBaja, cierre = null) => mayor(fechaBaja && unAnioDespues(fechaBaja), cierre && unAnioDespues(cierre));

/**
 * Fecha de cierre y hasta cuándo hay que conservar todo. `cierre` es el de la empresa (columna cierre_en; en cierres
 * hechos antes de esta regla, la fecha de la nota `cierre_iniciado`). Sin cierre, conservar_hasta es null.
 */
export async function conservacionEmpresa(db, empresa, cierre = null) {
  let c = iso(cierre) ?? iso(empresa.cierre_en);
  if (!c && empresa.eliminar_desde) {
    const { rows: [n] } = await db.query(
      `SELECT hora_servidor FROM bitacora WHERE empresa_id = $1 AND clase = 'nota' AND datos->>'asunto' = 'cierre_iniciado' ORDER BY id DESC LIMIT 1`, [empresa.id],
    );
    c = n ? fechaLocal(n.hora_servidor, empresa.zona_horaria) : null;
  }
  if (!c) return { cierre: null, conservar_hasta: null, ultima_baja: null };
  const bajas = [...(await fechasDeBaja(db, empresa)).values()];
  const ultima = mayor(...bajas);
  return { cierre: c, conservar_hasta: mayor(unAnioDespues(c), ultima && unAnioDespues(ultima)), ultima_baja: ultima };
}
