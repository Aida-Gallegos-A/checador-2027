// Prenómina para el contador: lo que pasó con cada trabajador en un periodo de pago (semana, quincena, mes o libre).
// No calcula dinero: da días, horas y movimientos para que el contador aplique sueldos, primas y descuentos.
import { diaDeSemana, fechaLocal, lunesDe, sumarDias } from './lib/jornada.js';
import { TIPOS_INCAPACIDAD, TIPOS_INCIDENCIA } from './lib/incidencias.js';
import { empleadosActivos, estadoFirmas, firmasConCambios, saldosVacaciones, semanasDeEmpleados, semanaTerminada } from './servicios.js';

const ESTADO_FIRMA = {
  sin_enviar: 'no se le envió', pendiente: 'pendiente', desactualizada: 'cambió después de enviarse',
  firmada_con_cambios: 'cambió después de firmarse', objetada: 'el trabajador la objetó',
};

export const MAX_DIAS_PRENOMINA = 62;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaValida = (f) => FECHA.test(f ?? '') && new Date(`${f}T00:00:00Z`).toISOString().slice(0, 10) === f;
const diasEntre = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000) + 1;
const r2 = (n) => Math.round(n * 100) / 100;
const fechaCorta = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const porNumero = (a, b) => String(a.numero).localeCompare(String(b.numero), 'es', { numeric: true });

/** Valida el periodo pedido. Devuelve un mensaje de error o null. */
export function errorDePeriodo(desde, hasta) {
  if (!fechaValida(desde) || !fechaValida(hasta)) return 'Indica las fechas del periodo (desde y hasta)';
  if (hasta < desde) return 'La fecha final es anterior a la inicial';
  if (diasEntre(desde, hasta) > MAX_DIAS_PRENOMINA) return `El periodo puede ser de hasta ${MAX_DIAS_PRENOMINA} días`;
  return null;
}

const NOMBRE_AUSENCIA = {
  ...Object.fromEntries(Object.entries(TIPOS_INCIDENCIA).map(([k, v]) => [k, v.nombre])),
  festivo: 'Festivo (descansó)',
  falta_por_validar: 'Falta por validar (sin registro ni incidencia)',
};

/**
 * Prenómina del periodo [desde, hasta].
 * - Días y movimientos se cuentan por fecha exacta dentro del periodo.
 * - Las horas extra se calculan por semana (LFT art. 66-68: el tope es semanal), así que se incluyen
 *   las semanas que terminan (domingo) dentro del periodo.
 */
export async function prenomina(db, empresa, desde, hasta) {
  const zona = empresa.zona_horaria;
  const hoy = fechaLocal(new Date(), zona);
  const empleados = await empleadosActivos(db, empresa.id);
  const dentro = (f) => f >= desde && f <= hasta;

  const lunesList = [];
  for (let l = lunesDe(desde); l <= hasta; l = sumarDias(l, 7)) lunesList.push(l);
  const semanasHorasExtra = lunesList.filter((l) => dentro(sumarDias(l, 6)));

  const acum = new Map(empleados.map((e) => [e.id, {
    fechas: new Set(), minutos: 0, domingos: new Set(), descansos: new Set(), festivos: new Set(),
    retardos: 0, minutosRetardo: 0, incompletas: 0, extraDobles: 0, extraTriples: 0, ausencias: [], movimientos: [],
    semanasSinFirmar: [],
  }]));

  for (const lunes of lunesList) {
    const semanas = await semanasDeEmpleados(db, empresa, empleados, lunes);
    const cuentaExtra = semanasHorasExtra.includes(lunes);
    const firmas = cuentaExtra ? firmasConCambios(await estadoFirmas(db, empresa.id, lunes), semanas, zona) : null;
    for (const s of semanas) {
      const a = acum.get(s.empleado.id);
      for (const j of s.jornadas.filter((x) => dentro(x.fecha))) {
        a.fechas.add(j.fecha);
        a.minutos += j.minutosTrabajados;
        if (j.incompleta) {
          a.incompletas++;
          a.movimientos.push({ fecha: j.fecha, tipo: 'Jornada sin salida registrada', detalle: 'Revisa la hora de salida antes de pagar', goce: '' });
        }
        if (diaDeSemana(j.fecha) === 0 && !a.domingos.has(j.fecha)) {
          a.domingos.add(j.fecha);
          a.movimientos.push({ fecha: j.fecha, tipo: 'Domingo trabajado', detalle: 'Prima dominical (LFT art. 71)', goce: '' });
        }
        if (j.dia_descanso && !a.descansos.has(j.fecha)) {
          a.descansos.add(j.fecha);
          a.movimientos.push({ fecha: j.fecha, tipo: 'Trabajó en su día de descanso', detalle: 'Pago doble adicional (LFT art. 73)', goce: '' });
        }
        if (j.festivo && !a.festivos.has(j.fecha)) {
          a.festivos.add(j.fecha);
          a.movimientos.push({ fecha: j.fecha, tipo: `Trabajó en festivo: ${j.festivo}`, detalle: 'Pago doble adicional (LFT art. 75)', goce: '' });
        }
        if (j.retardo_min && !j.justificacion) {
          a.retardos++;
          a.minutosRetardo += j.retardo_min;
          a.movimientos.push({ fecha: j.fecha, tipo: 'Retardo', detalle: `${j.retardo_min} min`, goce: '' });
        }
      }
      for (const au of s.ausencias.filter((x) => dentro(x.fecha))) {
        a.ausencias.push(au);
        const tipo = TIPOS_INCIDENCIA[au.tipo];
        const nombre = au.tipo === 'festivo' ? `Festivo: ${au.nombre}` : NOMBRE_AUSENCIA[au.tipo] ?? au.tipo;
        a.movimientos.push({
          fecha: au.fecha, tipo: nombre,
          detalle: [
            au.tipo === 'incapacidad' ? TIPOS_INCAPACIDAD[au.tipo_incapacidad] ?? null : null,
            au.tipo === 'incapacidad' ? (au.folio ? `folio ${au.folio}` : 'sin folio') : null,
            au.motivo, au.trabajo ? 'Ojo: ese día sí checó' : null,
          ].filter(Boolean).join(' · '),
          goce: au.tipo === 'festivo' ? 'Sí' : au.tipo === 'falta_por_validar' ? 'Por definir' : tipo ? (tipo.pagado ? 'Sí' : 'No') : '',
        });
      }
      if (cuentaExtra) {
        a.extraDobles += s.semana.extraDobles;
        a.extraTriples += s.semana.extraTriples;
        if (s.semana.extraDobles || s.semana.extraTriples) {
          a.movimientos.push({
            fecha: sumarDias(lunes, 6), tipo: `Horas extra de la semana del ${fechaCorta(lunes)} al ${fechaCorta(sumarDias(lunes, 6))}`,
            detalle: `${s.semana.extraDobles} h dobles · ${s.semana.extraTriples} h triples`, goce: '',
          });
        }
        const firma = firmas.get(s.empleado.id)?.estado ?? 'sin_enviar';
        if (s.jornadas.length && firma !== 'firmada' && semanaTerminada(empresa, lunes)) a.semanasSinFirmar.push({ lunes, estado: firma });
      }
    }
  }

  const saldos = await saldosVacaciones(db, empresa, empleados, hasta < hoy ? hasta : hoy);
  const filas = [];
  const movimientos = [];
  const porRevisar = [];
  for (const e of [...empleados].sort(porNumero)) {
    const a = acum.get(e.id);
    const n = (t) => a.ausencias.filter((x) => x.tipo === t).length;
    const inicio = e.fecha_ingreso && e.fecha_ingreso > desde ? e.fecha_ingreso : desde;
    const diasPeriodo = inicio > hasta ? 0 : diasEntre(inicio, hasta);
    const sinGoce = n('falta_injustificada') + n('permiso_sin_goce') + n('incapacidad');
    filas.push({
      numero: e.numero, nombre: e.nombre, puesto: e.puesto ?? '', fecha_ingreso: e.fecha_ingreso ?? '',
      registro: e.exento ? 'Voluntario (exento)' : 'Obligatorio',
      dias_periodo: diasPeriodo,
      dias_trabajados: a.fechas.size,
      horas_trabajadas: r2(a.minutos / 60),
      faltas_injustificadas: n('falta_injustificada'),
      permisos_sin_goce: n('permiso_sin_goce'),
      incapacidad: n('incapacidad'),
      faltas_justificadas: n('falta_justificada'),
      permisos_con_goce: n('permiso_con_goce'),
      comisiones: n('comision'),
      fallas_tecnicas: n('falla_tecnica'),
      vacaciones: n('vacaciones'),
      festivos_descansados: n('festivo'),
      dias_a_pagar: Math.max(0, diasPeriodo - sinGoce),
      faltas_por_validar: n('falta_por_validar'),
      extra_dobles: r2(a.extraDobles),
      extra_triples: r2(a.extraTriples),
      domingos_trabajados: a.domingos.size,
      descansos_trabajados: a.descansos.size,
      festivos_trabajados: a.festivos.size,
      retardos: a.retardos,
      minutos_retardo: a.minutosRetardo,
      vacaciones_disponibles: saldos.get(e.id)?.disponibles ?? '',
    });
    a.movimientos.sort((x, y) => x.fecha.localeCompare(y.fecha));
    for (const m of a.movimientos) movimientos.push({ numero: e.numero, nombre: e.nombre, ...m });
    for (const au of a.ausencias.filter((x) => x.tipo === 'falta_por_validar')) {
      porRevisar.push({ numero: e.numero, nombre: e.nombre, fecha: au.fecha, asunto: 'Día sin registro: clasifícalo como falta, permiso o vacaciones' });
    }
    if (a.incompletas) porRevisar.push({ numero: e.numero, nombre: e.nombre, fecha: '', asunto: `${a.incompletas} jornada(s) sin salida registrada: corrige antes de pagar horas` });
    for (const sf of a.semanasSinFirmar) {
      porRevisar.push({ numero: e.numero, nombre: e.nombre, fecha: sf.lunes, asunto: `Semana sin firma del trabajador (${ESTADO_FIRMA[sf.estado] ?? sf.estado})` });
    }
  }

  return {
    empresa: { nombre: empresa.nombre, rfc: empresa.rfc ?? null },
    desde, hasta, dias: diasEntre(desde, hasta),
    en_curso: hasta >= hoy,
    semanas_horas_extra: semanasHorasExtra.map((l) => ({ desde: l, hasta: sumarDias(l, 6) })),
    generado_en: new Date().toISOString(),
    empleados: filas, movimientos, por_revisar: porRevisar,
  };
}
