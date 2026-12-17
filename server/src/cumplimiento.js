// Cumplimiento de los lineamientos de la STPS: tamaño de la empresa, su fecha de obligatoriedad y trabajadores exentos.
import { fechaLocal } from './lib/jornada.js';
import { diasHabilesEntre } from './lib/incidencias.js';
import { CATEGORIAS, situacion } from './lib/tamano.js';

/**
 * Tamaño de la empresa con su criterio (por empresa o por centro de trabajo).
 * Cuenta a los trabajadores activos, exentos incluidos (son parte de la plantilla). La plantilla declarada,
 * si es mayor, manda: la empresa puede no tener a todos en Codiwork.
 */
export async function tamanoEmpresa(db, empresa, hoy = fechaLocal(new Date(), empresa.zona_horaria)) {
  const { rows: [t] } = await db.query(
    `SELECT count(*)::int AS activos,
            count(*) FILTER (WHERE exento)::int AS exentos,
            count(*) FILTER (WHERE exento AND registro_voluntario)::int AS voluntarios,
            count(*) FILTER (WHERE centro_id IS NULL)::int AS sin_centro
       FROM empleados WHERE empresa_id = $1 AND activo`,
    [empresa.id],
  );
  const { rows: centros } = await db.query(
    `SELECT c.id, c.nombre, c.registro_patronal,
            (SELECT count(*)::int FROM empleados e WHERE e.centro_id = c.id AND e.empresa_id = c.empresa_id AND e.activo) AS activos
       FROM centros c WHERE c.empresa_id = $1 ORDER BY c.id`,
    [empresa.id],
  );
  const conteo = Math.max(t.activos, empresa.plantilla_declarada ?? 0);
  const general = situacion(conteo, hoy, empresa.categoria_manual);
  const porCentro = centros.map((c) => ({ ...c, ...situacion(c.activos, hoy) }));
  // Por centro, la empresa debe cumplir desde la fecha más próxima de sus centros (la categoría manual sigue mandando).
  let vigente = general;
  if (empresa.criterio_tamano === 'centro' && !general.manual && porCentro.length) {
    const orden = ['grande', 'mediana', 'pequena', 'micro'];
    const mayor = porCentro.reduce((a, c) => (orden.indexOf(c.categoria) < orden.indexOf(a.categoria) ? c : a));
    vigente = { ...situacion(mayor.activos, hoy), conteo: mayor.activos, centro: mayor.nombre };
  }
  return {
    criterio: empresa.criterio_tamano,
    plantilla_declarada: empresa.plantilla_declarada,
    nota: empresa.nota_tamano,
    activos: t.activos,
    exentos: t.exentos,
    voluntarios: t.voluntarios,
    obligados: t.activos - t.exentos,
    sin_centro: t.sin_centro,
    empresa: general,
    centros: porCentro,
    vigente,
    categorias: CATEGORIAS,
  };
}

/** Cómo se registra la jornada de un trabajador: obligatorio, voluntario (exento que registra) o no registra. */
export const modoRegistro = (e) => (!e.exento ? 'obligatorio' : e.registro_voluntario ? 'voluntario' : 'no_registra');

/** Exento al que la empresa decidió no registrarle jornada: no checa. */
export const noRegistra = (e) => Boolean(e.exento && !e.registro_voluntario);
export const NO_REGISTRA = 'Estás exento del registro electrónico de jornada y tu empresa no lo lleva para ti. Si crees que es un error, habla con Recursos Humanos.';
/** En la checada de un exento queda la marca de registro voluntario (así sale en reportes y expediente). */
export const marcaVoluntario = (e) => (e.exento ? { voluntario: true } : {});

// ---------- Aclaraciones (lineamientos de la STPS) ----------

/** El trabajador tiene al menos 15 días para pedir una aclaración; la empresa puede ampliarlo hasta 60, nunca reducirlo. */
export const DIAS_ACLARACION_MIN = 15;
export const DIAS_ACLARACION_MAX = 60;
/** Días hábiles sin respuesta tras los que RH recibe una alerta. */
export const DIAS_HABILES_ALERTA = 5;

export const diasAclaracion = (empresa) => Math.min(DIAS_ACLARACION_MAX, Math.max(DIAS_ACLARACION_MIN, Number(empresa?.dias_aclaracion) || DIAS_ACLARACION_MIN));

/** Error si el plazo no es un entero de 15 a 60; null si sirve. */
export function errorDiasAclaracion(v) {
  return Number.isInteger(v) && v >= DIAS_ACLARACION_MIN && v <= DIAS_ACLARACION_MAX
    ? null
    : `El plazo para pedir aclaraciones va de ${DIAS_ACLARACION_MIN} a ${DIAS_ACLARACION_MAX} días: los lineamientos piden al menos ${DIAS_ACLARACION_MIN}`;
}

/** Aclaración pendiente con su antigüedad en días hábiles y si ya pasó de 5 sin respuesta. */
export function conAntiguedad(c, zona, hoy = fechaLocal(new Date(), zona)) {
  if (c.estado !== 'pendiente') return c;
  const dias = diasHabilesEntre(fechaLocal(c.solicitada_en, zona), hoy);
  return { ...c, dias_habiles: dias, atrasada: dias > DIAS_HABILES_ALERTA };
}
