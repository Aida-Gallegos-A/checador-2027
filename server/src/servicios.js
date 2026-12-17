// Consultas de negocio sobre la bitácora. Todo estado (correcciones, firmas) se deriva de eventos.
import {
  alertasSemana, calcularJornadas, calcularSemana, checadasEfectivas, COMIDA_MIN,
  esDescanso, fechaLocal, inicioDelDiaLocal, JORNADA_DIARIA, lugarDe, LUGARES_REMOTOS, lunesDe, minutosDeRetardo, normalizarHora, sumarDias, UMBRAL_NOM037,
} from './lib/jornada.js';
import { agregarEvento, jsonCanonico, sha256 } from './lib/cadena.js';
import {
  aniosCumplidos, aniversario, CATEGORIAS_CORRECCION, categoriaCorreccion, diaHabil, diasGanados, diasPorAnio, fechasHabiles, festivo, normalizarFolio,
  TIPOS_INCAPACIDAD, TIPOS_INCIDENCIA,
} from './lib/incidencias.js';
import { VERSIONES_CAMPO_VIGENTES } from './documentos/convenio.js';

export const TIPOS_CHECADA = ['entrada', 'salida_comida', 'regreso_comida', 'salida'];

/** Qué checadas tienen sentido después de la última. */
const SIGUIENTES = {
  null: ['entrada'],
  entrada: ['salida_comida', 'salida'],
  salida_comida: ['regreso_comida', 'salida'],
  regreso_comida: ['salida_comida', 'salida'],
  salida: ['entrada'],
};

export async function obtenerEmpresa(db, empresaId) {
  const { rows: [empresa] } = await db.query(`SELECT * FROM empresas WHERE id = $1`, [empresaId]);
  return empresa ?? null;
}

/** Empleados activos contra el límite del plan de la empresa. */
export async function cupoEmpleados(db, empresa) {
  const { rows: [{ activos }] } = await db.query(
    `SELECT count(*)::int AS activos FROM empleados WHERE empresa_id = $1 AND activo`, [empresa.id],
  );
  const limite = empresa.limite_empleados;
  return { activos, limite, libres: Math.max(0, limite - activos) };
}

export function semanaActual(empresa, fecha) {
  return lunesDe(fecha ?? fechaLocal(new Date(), empresa.zona_horaria));
}

/**
 * Checadas y correcciones aprobadas de la empresa en un rango de fechas locales.
 * Se pide un día de margen a cada lado para no partir turnos nocturnos.
 */
async function eventosDeJornada(db, empresa, desde, hasta, empleadoId = null) {
  const ini = inicioDelDiaLocal(sumarDias(desde, -1), empresa.zona_horaria);
  const fin = inicioDelDiaLocal(sumarDias(hasta, 2), empresa.zona_horaria);
  const { rows } = await db.query(
    `SELECT id, empleado_id, clase, hora, hora_servidor, datos
       FROM bitacora
      WHERE empresa_id = $1 AND clase IN ('checada', 'correccion_aprobada')
        AND hora >= $2 AND hora < $3
        AND ($4::int IS NULL OR empleado_id = $4)
      ORDER BY hora, id`,
    [empresa.id, ini, fin, empleadoId],
  );
  return rows;
}

/**
 * Retardos justificados (permiso autorizado por RH) en un rango de fechas locales.
 * Son constancias en la bitácora: la hora real de la checada no cambia; el retardo deja de contar como incidencia.
 * Devuelve un Map "empleado_id|fecha" → { evento, motivo, autorizado_por, registrado_por }.
 */
export async function justificacionesDe(db, empresaId, desde, hasta, empleadoId = null) {
  const { rows } = await db.query(
    `SELECT id, empleado_id, datos FROM bitacora
      WHERE empresa_id = $1 AND clase = 'nota' AND datos->>'asunto' = 'retardo_justificado'
        AND datos->>'fecha' >= $2 AND datos->>'fecha' <= $3
        AND ($4::int IS NULL OR empleado_id = $4)
      ORDER BY id`,
    [empresaId, desde, hasta, empleadoId],
  );
  return new Map(rows.map((r) => [`${r.empleado_id}|${r.datos.fecha}`, {
    evento: r.id, motivo: r.datos.motivo, autorizado_por: r.datos.autorizado_por, registrado_por: r.datos.registrado_por ?? null,
  }]));
}

/**
 * Deja constancia de que RH autorizó el retardo de un día (permiso). Debe ir dentro de una transacción.
 * No toca ninguna checada: la hora real se conserva y las horas trabajadas siguen siendo las reales.
 * Devuelve { evento } o { status, error }.
 */
export async function justificarRetardo(tx, empresa, { empleadoId, fecha, motivo, autorizadoPor, registradoPor, correccionId = null }) {
  const limpio = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const m = limpio(motivo);
  const quien = limpio(autorizadoPor) ?? limpio(registradoPor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha))) return { status: 400, error: 'Fecha inválida' };
  if (fecha > fechaLocal(new Date(), empresa.zona_horaria)) return { status: 400, error: 'No se puede justificar un día futuro' };
  if (!m) return { status: 400, error: 'Escribe el motivo del permiso' };
  if (m.length > 500) return { status: 400, error: 'El motivo es demasiado largo (máximo 500 caracteres)' };
  if (!quien) return { status: 400, error: 'Indica quién autorizó el permiso' };
  const { rows: [emp] } = await tx.query(`SELECT id FROM empleados WHERE id = $1 AND empresa_id = $2`, [Number(empleadoId), empresa.id]);
  if (!emp) return { status: 404, error: 'Empleado no encontrado' };
  const ya = await justificacionesDe(tx, empresa.id, fecha, fecha, emp.id);
  if (ya.size) return { status: 409, error: 'Ese día ya tiene el retardo justificado' };
  const evento = await agregarEvento(tx, {
    empresa_id: empresa.id, empleado_id: emp.id, clase: 'nota',
    datos: {
      asunto: 'retardo_justificado', fecha, motivo: m, autorizado_por: quien, registrado_por: limpio(registradoPor) ?? quien,
      ...(correccionId ? { correccion_id: correccionId } : {}),
    },
  });
  return { evento };
}

// ---------- Incidencias: faltas, vacaciones, incapacidades y permisos ----------

/**
 * Incidencias vigentes (no canceladas) que tocan un rango de fechas. Cada una es una nota en la bitácora;
 * cancelarla agrega otra nota: nada se borra.
 */
export async function incidenciasDe(db, empresaId, desde, hasta, empleadoId = null) {
  const { rows } = await db.query(
    `SELECT i.id, i.empleado_id, i.hora_servidor, i.datos FROM bitacora i
      WHERE i.empresa_id = $1 AND i.clase = 'nota' AND i.datos->>'asunto' = 'incidencia'
        AND i.datos->>'desde' <= $3 AND i.datos->>'hasta' >= $2
        AND ($4::int IS NULL OR i.empleado_id = $4)
        AND NOT EXISTS (
          SELECT 1 FROM bitacora c WHERE c.empresa_id = i.empresa_id AND c.clase = 'nota'
             AND c.datos->>'asunto' = 'incidencia_cancelada' AND (c.datos->>'incidencia_id')::int = i.id)
      ORDER BY i.id`,
    [empresaId, desde, hasta, empleadoId],
  );
  return rows.map(incidenciaDeFila);
}

/**
 * Una incidencia tal como se muestra. De una incapacidad nunca se muestra texto libre: las registradas antes del
 * catálogo podían traer un motivo y ese texto podría hablar de la salud del trabajador.
 */
function incidenciaDeFila(r) {
  const incapacidad = r.datos.tipo === 'incapacidad';
  return {
    id: r.id, empleado_id: r.empleado_id, tipo: r.datos.tipo, desde: r.datos.desde, hasta: r.datos.hasta,
    motivo: incapacidad ? null : r.datos.motivo ?? null,
    ...(incapacidad ? { tipo_incapacidad: r.datos.tipo_incapacidad ?? null, folio: r.datos.folio ?? null } : {}),
    registrado_por: r.datos.registrado_por ?? null, en: r.hora_servidor,
  };
}

/** Todas las incidencias de un rango, también las canceladas (con quién, cuándo y por qué). Para el expediente. */
export async function historialIncidencias(db, empresaId, desde, hasta, empleadoId) {
  const { rows } = await db.query(
    `SELECT i.id, i.empleado_id, i.hora_servidor, i.datos, c.id AS cancelada_id, c.hora_servidor AS cancelada_en, c.datos AS cancelacion
       FROM bitacora i
       LEFT JOIN bitacora c ON c.empresa_id = i.empresa_id AND c.clase = 'nota'
             AND c.datos->>'asunto' = 'incidencia_cancelada' AND (c.datos->>'incidencia_id')::int = i.id
      WHERE i.empresa_id = $1 AND i.clase = 'nota' AND i.datos->>'asunto' = 'incidencia'
        AND i.datos->>'desde' <= $3 AND i.datos->>'hasta' >= $2 AND i.empleado_id = $4
      ORDER BY i.datos->>'desde', i.id`,
    [empresaId, desde, hasta, empleadoId],
  );
  return rows.map((r) => ({
    ...incidenciaDeFila(r),
    cancelada: r.cancelada_id
      ? { evento: r.cancelada_id, en: r.cancelada_en, por: r.cancelacion.registrado_por ?? null, motivo: r.cancelacion.motivo ?? null }
      : null,
  }));
}

/** Primer día en que se le pueden marcar faltas: su ingreso, pero nunca antes de darlo de alta en el sistema. */
function inicioEnSistema(emp, zona) {
  const alta = emp.creado_en ? fechaLocal(emp.creado_en, zona) : null;
  return [emp.fecha_ingreso, alta].filter(Boolean).sort().at(-1) ?? null;
}

/** Minutos que se esperan sin registro antes de dar el día como «falta por validar». */
export const ESPERA_FALTA_MIN = 120;

/**
 * Días sin jornada que necesitan explicación o ya la tienen: incidencias registradas, festivos y faltas por validar.
 * Faltas por validar solo para presenciales con días de descanso definidos (sin ellos no se sabe qué días le tocan):
 * días pasados sin registro, y hoy cuando pasaron 2 horas de su hora de entrada.
 */
function ausenciasDe(emp, empresa, lunes, domingo, jornadas, incidencias, ahora) {
  const zona = empresa.zona_horaria;
  const hoy = fechaLocal(ahora, zona);
  const inicio = inicioEnSistema(emp, zona);
  const trabajados = new Set(jornadas.map((j) => j.fecha));
  const r = [];
  for (let d = lunes; d <= domingo && d <= hoy; d = sumarDias(d, 1)) {
    const inc = [...incidencias].reverse().find((i) => i.desde <= d && i.hasta >= d);
    // Un rango (p. ej. vacaciones del 22 al 31) no cuenta sus días de descanso ni festivos, salvo que haya trabajado.
    if (inc && (diaHabil(d, emp.dias_descanso) || trabajados.has(d))) {
      r.push({
        fecha: d, tipo: inc.tipo, incidencia: inc.id, motivo: inc.motivo, trabajo: trabajados.has(d),
        ...(inc.tipo === 'incapacidad' ? { tipo_incapacidad: inc.tipo_incapacidad, folio: inc.folio } : {}),
      });
      continue;
    }
    if (trabajados.has(d)) continue;
    const fest = festivo(d);
    if (fest) { r.push({ fecha: d, tipo: 'festivo', nombre: fest }); continue; }
    if (emp.modalidad !== 'presencial' || !emp.dias_descanso || !inicio || d < inicio || !diaHabil(d, emp.dias_descanso)) continue;
    if (d === hoy) {
      if (!emp.hora_entrada) continue;
      const [h, m] = emp.hora_entrada.split(':').map(Number);
      const limite = inicioDelDiaLocal(d, zona).getTime() + (h * 60 + m + ESPERA_FALTA_MIN) * 60000;
      if (ahora.getTime() < limite) continue;
    }
    r.push({ fecha: d, tipo: 'falta_por_validar' });
  }
  return r;
}

/** Cuántos días de cada tipo hubo en la semana (para nómina y el resumen). */
function contarAusencias(ausencias) {
  const n = (t) => ausencias.filter((a) => a.tipo === t).length;
  return {
    faltas: n('falta_injustificada'), faltasPorValidar: n('falta_por_validar'), faltasJustificadas: n('falta_justificada'),
    permisosSinGoce: n('permiso_sin_goce'), vacaciones: n('vacaciones'), incapacidad: n('incapacidad'), festivos: n('festivo'),
    permisosConGoce: n('permiso_con_goce'), comisiones: n('comision'), fallasTecnicas: n('falla_tecnica'),
  };
}

/**
 * Saldo de vacaciones de varios empleados a una fecha: Map empleado_id → detalle (null si no tiene fecha de ingreso).
 * Ganados por años cumplidos (LFT art. 76) + ajustes de RH − tomados − programados (días hábiles de sus vacaciones).
 */
export async function saldosVacaciones(db, empresa, empleados, hoy) {
  const conIngreso = empleados.filter((e) => e.fecha_ingreso);
  const resultado = new Map(empleados.map((e) => [e.id, null]));
  if (!conIngreso.length) return resultado;
  const desde = conIngreso.map((e) => e.fecha_ingreso).sort()[0];
  const unSolo = empleados.length === 1 ? empleados[0].id : null;
  const vacaciones = (await incidenciasDe(db, empresa.id, desde, '9999-12-31', unSolo)).filter((i) => i.tipo === 'vacaciones');
  const { rows: ajustes } = await db.query(
    `SELECT empleado_id, datos FROM bitacora WHERE empresa_id = $1 AND clase = 'nota' AND datos->>'asunto' = 'vacaciones_ajuste'
        AND ($2::int IS NULL OR empleado_id = $2)`,
    [empresa.id, unSolo],
  );
  for (const e of conIngreso) {
    let tomados = 0;
    let programados = 0;
    for (const v of vacaciones.filter((x) => x.empleado_id === e.id)) {
      const ini = v.desde < e.fecha_ingreso ? e.fecha_ingreso : v.desde;
      tomados += fechasHabiles(ini, v.hasta < hoy ? v.hasta : hoy, e.dias_descanso).length;
      const manana = sumarDias(hoy, 1);
      programados += fechasHabiles(ini > manana ? ini : manana, v.hasta, e.dias_descanso).length;
    }
    const ajuste = ajustes.filter((a) => a.empleado_id === e.id).reduce((n, a) => n + Number(a.datos.dias ?? 0), 0);
    const anios = aniosCumplidos(e.fecha_ingreso, hoy);
    const ganados = diasGanados(e.fecha_ingreso, hoy);
    resultado.set(e.id, {
      fecha_ingreso: e.fecha_ingreso, anios, ganados, ajuste, tomados, programados,
      disponibles: ganados + ajuste - tomados - programados,
      proximo: { fecha: aniversario(e.fecha_ingreso, anios + 1), dias: diasPorAnio(anios + 1) },
    });
  }
  return resultado;
}

/** Calcula la semana (lunes a domingo) de cada empleado indicado. */
export async function semanasDeEmpleados(db, empresa, empleados, lunes) {
  const domingo = sumarDias(lunes, 6);
  const unSolo = empleados.length === 1 ? empleados[0].id : null;
  const eventos = await eventosDeJornada(db, empresa, lunes, domingo, unSolo);
  const justificados = await justificacionesDe(db, empresa.id, lunes, domingo, unSolo);
  const incidencias = await incidenciasDe(db, empresa.id, lunes, domingo, unSolo);
  const ahora = new Date();
  // SIMULAR_ANIO permite enseñar en una demo cómo se verá la semana con el tope de otro año.
  const anio = Number(process.env.SIMULAR_ANIO) || Number(lunes.slice(0, 4));

  return empleados.map((emp) => {
    const propios = eventos.filter((e) => e.empleado_id === emp.id);
    const checadas = checadasEfectivas(propios);
    const { jornadas: todas, sueltas } = calcularJornadas(checadas, empresa.zona_horaria);
    const jornadas = todas.filter((j) => j.fecha >= lunes && j.fecha <= domingo).map((j) => ({
      ...j,
      retardo_min: minutosDeRetardo(j.entrada, j.fecha, emp.hora_entrada, empresa.tolerancia_retardo_min, empresa.zona_horaria),
      justificacion: justificados.get(`${emp.id}|${j.fecha}`) ?? null,
      dia_descanso: esDescanso(j.fecha, emp.dias_descanso),
      festivo: festivo(j.fecha),
    }));
    const semana = calcularSemana(jornadas, { anio, tipoJornada: emp.tipo_jornada });
    // Un retardo con permiso se sigue mostrando, pero no cuenta como incidencia.
    const conRetardo = jornadas.filter((j) => j.retardo_min && !j.justificacion);
    semana.retardos = conRetardo.length;
    semana.minutosRetardo = conRetardo.reduce((n, j) => n + j.retardo_min, 0);
    semana.retardosJustificados = jornadas.filter((j) => j.retardo_min && j.justificacion).length;
    semana.diasDescansoTrabajados = new Set(jornadas.filter((j) => j.dia_descanso).map((j) => j.fecha)).size;
    semana.diasDistintos = new Set(jornadas.map((j) => j.fecha)).size;
    semana.festivosTrabajados = new Set(jornadas.filter((j) => j.festivo).map((j) => j.fecha)).size;
    const ausencias = ausenciasDe(emp, empresa, lunes, domingo, jornadas, incidencias.filter((i) => i.empleado_id === emp.id), ahora);
    Object.assign(semana, contarAusencias(ausencias));
    const banderas = propios
      .filter((e) => fechaLocal(e.hora, empresa.zona_horaria) >= lunes && fechaLocal(e.hora, empresa.zona_horaria) <= domingo)
      .flatMap((e) => (e.datos.banderas ?? []).map((b) => ({ bandera: b, evento: e.id, hora: e.hora })));
    const aprobadas = propios.filter((e) => e.clase === 'correccion_aprobada');
    const corregidas = aprobadas.map((e) => e.id);
    const categorias = new Map(aprobadas.map((e) => [e.id, categoriaCorreccion(e.datos)]));
    const alternas = propios.filter((e) => e.clase === 'checada' && e.datos.alterno).map((e) => e.id);
    return { empleado: emp, lunes, domingo, jornadas, ausencias, sueltas, semana, alertas: alertasSemana(semana, emp.nombre), banderas, corregidas, categorias, alternas };
  });
}

/**
 * Porcentaje de trabajo fuera del centro de trabajo en las 4 semanas que terminan en `lunes`
 * (solo para quien tiene modalidad remota o registró tiempo remoto). Base para la NOM-037.
 */
export async function remotoUltimasSemanas(db, empresa, empleados, lunes, semanas = 4) {
  const acumulado = new Map();
  for (let i = semanas - 1; i >= 0; i--) {
    const l = sumarDias(lunes, -7 * i);
    for (const s of await semanasDeEmpleados(db, empresa, empleados, l)) {
      const a = acumulado.get(s.empleado.id) ?? { total: 0, porLugar: {}, dias: {} };
      a.total += s.semana.total;
      for (const [k, v] of Object.entries(s.semana.horasPorLugar)) a.porLugar[k] = (a.porLugar[k] ?? 0) + v;
      for (const [k, v] of Object.entries(s.semana.diasPorLugar)) a.dias[k] = (a.dias[k] ?? 0) + v;
      acumulado.set(s.empleado.id, a);
    }
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  const resultado = new Map();
  for (const emp of empleados) {
    const a = acumulado.get(emp.id);
    const remoto = LUGARES_REMOTOS.reduce((n, k) => n + (a?.porLugar[k] ?? 0), 0);
    if (!a || (remoto === 0 && !['home_office', 'hibrido'].includes(emp.modalidad))) continue;
    const porcentaje = a.total ? Math.round((remoto / a.total) * 100) : 0;
    resultado.set(emp.id, {
      semanas, desde: sumarDias(lunes, -7 * (semanas - 1)), hasta: sumarDias(lunes, 6),
      horas_totales: r2(a.total), horas_remotas: r2(remoto), porcentaje,
      horas_por_lugar: Object.fromEntries(Object.entries(a.porLugar).map(([k, v]) => [k, r2(v)])),
      dias: a.dias, aplica_nom037: porcentaje > UMBRAL_NOM037,
    });
  }
  return resultado;
}

export async function empleadosActivos(db, empresaId) {
  const { rows } = await db.query(
    `SELECT id, numero, nombre, curp, puesto, telefono, modalidad, tipo_jornada, hora_entrada, dias_descanso, fecha_ingreso, sin_evidencia, activo, creado_en,
            exento, motivo_exencion, registro_voluntario
       FROM empleados WHERE empresa_id = $1 AND activo ORDER BY nombre`,
    [empresaId],
  );
  return rows;
}

/** Última checada efectiva (en 36 h) para validar la secuencia. */
export async function ultimaChecada(db, empresaId, empleadoId) {
  const { rows } = await db.query(
    `SELECT id, clase, hora, datos FROM bitacora
      WHERE empresa_id = $1 AND empleado_id = $2 AND clase IN ('checada', 'correccion_aprobada')
        AND hora > now() - interval '36 hours'
      ORDER BY hora DESC, id DESC LIMIT 1`,
    [empresaId, empleadoId],
  );
  return rows[0] ?? null;
}

/** Última checada efectiva antes de un instante (los registros sin conexión llegan después de ocurrir). */
export async function ultimaChecadaAntes(db, empresaId, empleadoId, hora) {
  const { rows } = await db.query(
    `SELECT id, clase, hora, datos FROM bitacora
      WHERE empresa_id = $1 AND empleado_id = $2 AND clase IN ('checada', 'correccion_aprobada')
        AND hora <= $3::timestamptz AND hora > $3::timestamptz - interval '36 hours'
      ORDER BY hora DESC, id DESC LIMIT 1`,
    [empresaId, empleadoId, hora],
  );
  return rows[0] ?? null;
}

// ---------- Campo ----------

/** Sitios asignados al trabajador; si no tiene, todos los activos de la empresa (personal que se mueve). */
export async function sitiosDeEmpleado(db, empresaId, empleadoId) {
  const { rows } = await db.query(
    `SELECT s.id, s.nombre, s.lat, s.lng, s.radio_m, (es.empleado_id IS NOT NULL) AS asignado
       FROM sitios s LEFT JOIN empleado_sitios es ON es.sitio_id = s.id AND es.empleado_id = $2
      WHERE s.empresa_id = $1 AND s.activo ORDER BY s.nombre`,
    [empresaId, empleadoId],
  );
  const asignados = rows.filter((s) => s.asignado);
  return { sitios: asignados.length ? asignados : rows, asignados: asignados.length > 0 };
}

/**
 * ¿Su última respuesta fue firmar el convenio de CAMPO vigente? Sin eso no se guardan selfie ni ubicación:
 * haber firmado otro convenio (presencial, híbrido) no cubre esos datos.
 */
export async function tieneConvenioFirmado(db, empresaId, empleadoId) {
  const { rows: [e] } = await db.query(
    `SELECT r.clase, c.datos->>'version' AS version, c.datos->>'modalidad' AS modalidad
       FROM bitacora r JOIN bitacora c ON c.id = (r.datos->>'convenio_id')::int AND c.empresa_id = r.empresa_id
      WHERE r.empresa_id = $1 AND r.empleado_id = $2 AND r.clase IN ('convenio_firmado', 'convenio_rechazado')
      ORDER BY r.id DESC LIMIT 1`,
    [empresaId, empleadoId],
  );
  return e?.clase === 'convenio_firmado' && e.modalidad === 'campo' && VERSIONES_CAMPO_VIGENTES.includes(e.version);
}

/** Visita en curso: la última llegada (36 h) sin salida posterior. */
export async function visitaAbierta(db, empresaId, empleadoId) {
  const { rows: [e] } = await db.query(
    `SELECT id, hora, datos FROM bitacora WHERE empresa_id = $1 AND empleado_id = $2 AND clase = 'visita'
        AND datos->>'accion' IN ('llegada', 'salida') AND hora > now() - interval '36 hours'
      ORDER BY hora DESC, id DESC LIMIT 1`,
    [empresaId, empleadoId],
  );
  return e?.datos.accion === 'llegada' ? { id: e.id, hora: e.hora, lugar: e.datos.lugar_nombre, sitio_id: e.datos.sitio_id } : null;
}

export function secuenciaValida(ultimoTipo, tipo) {
  return (SIGUIENTES[ultimoTipo ?? null] ?? ['entrada']).includes(tipo);
}

export function tiposPermitidos(ultimoTipo) {
  return SIGUIENTES[ultimoTipo ?? null] ?? ['entrada'];
}

// ---------- Correcciones ----------

export const ORIGENES_CORRECCION = ['rh', 'kiosco', 'mi_checador'];

/** Hora local "HH:MM" de una fecha local → instante. */
export function instanteLocal(fecha, horaLocal, zona) {
  const [h, m] = horaLocal.split(':').map(Number);
  return new Date(inicioDelDiaLocal(fecha, zona).getTime() + (h * 60 + m) * 60000);
}

/**
 * Registra una solicitud de corrección (queda pendiente hasta que RH la apruebe o rechace).
 * La usan RH, el kiosco y Mi checador; `origen` deja constancia de quién la pidió y desde dónde.
 * Devuelve { id } o { status, error }.
 */
export async function solicitarCorreccion(db, empresaId, { empleadoId, reemplaza = null, tipo, hora, motivo, solicitadoPor, origen = 'rh', categoria }) {
  const horaProp = new Date(hora);
  if (!TIPOS_CHECADA.includes(tipo)) return { status: 400, error: 'Tipo inválido' };
  if (Number.isNaN(+horaProp)) return { status: 400, error: 'Hora inválida' };
  if (horaProp > new Date()) return { status: 400, error: 'No se pueden registrar horas futuras' };
  if (!motivo?.trim() || !solicitadoPor?.trim()) return { status: 400, error: 'motivo y solicitado_por son obligatorios' };
  if (motivo.trim().length > 500) return { status: 400, error: 'El motivo es demasiado largo (máximo 500 caracteres)' };
  if (categoria !== undefined && categoria !== null && categoria !== '' && !CATEGORIAS_CORRECCION[categoria]) return { status: 400, error: 'Categoría de corrección inválida' };
  if (categoria === 'olvido' && reemplaza) return { status: 400, error: 'Un olvido es un registro que no existe: no reemplaza a otro' };

  const { rows: [emp] } = await db.query(`SELECT id FROM empleados WHERE id = $1 AND empresa_id = $2`, [Number(empleadoId), empresaId]);
  if (!emp) return { status: 404, error: 'Empleado no encontrado' };
  if (reemplaza) {
    const { rows: [orig] } = await db.query(
      `SELECT id FROM bitacora WHERE id = $1 AND empresa_id = $2 AND empleado_id = $3 AND clase IN ('checada', 'correccion_aprobada')`,
      [Number(reemplaza), empresaId, emp.id],
    );
    if (!orig) return { status: 400, error: 'La checada a reemplazar no existe o no es de este empleado' };
    const pendiente = (await listarCorrecciones(db, empresaId, 'pendiente')).find((c) => c.original?.id === Number(reemplaza));
    if (pendiente) return { status: 409, error: 'Ya hay una revisión pendiente para este registro' };
  }
  const evento = await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: empresaId, empleado_id: emp.id, clase: 'correccion_solicitada', hora: horaProp,
    datos: {
      tipo, reemplaza: reemplaza ? Number(reemplaza) : null, motivo: motivo.trim(), solicitado_por: solicitadoPor.trim(), origen,
      categoria: categoriaCorreccion({ categoria, reemplaza, motivo: motivo.trim() }),
    },
  }));
  return { id: evento.id };
}

export async function listarCorrecciones(db, empresaId, estado) {
  const { rows } = await db.query(
    `SELECT s.id, s.empleado_id, e.nombre AS empleado, s.hora AS hora_propuesta, s.hora_servidor AS solicitada_en,
            s.datos, o.hora AS hora_original, o.datos->>'tipo' AS tipo_original,
            d.id AS decision_id, d.clase AS decision, d.hora_servidor AS decidida_en, d.datos AS datos_decision
       FROM bitacora s
       JOIN empleados e ON e.id = s.empleado_id
       LEFT JOIN bitacora o ON o.id = (s.datos->>'reemplaza')::int
       LEFT JOIN bitacora d ON d.empresa_id = s.empresa_id
             AND d.clase IN ('correccion_aprobada', 'correccion_rechazada')
             AND (d.datos->>'correccion_id')::int = s.id
      WHERE s.empresa_id = $1 AND s.clase = 'correccion_solicitada'
      ORDER BY s.id DESC`,
    [empresaId],
  );
  const lista = rows.map((r) => ({
    id: r.id,
    empleado_id: r.empleado_id,
    empleado: r.empleado,
    tipo: r.datos.tipo,
    hora_propuesta: r.hora_propuesta,
    motivo: r.datos.motivo,
    categoria: categoriaCorreccion(r.datos),
    solicitado_por: r.datos.solicitado_por,
    origen: r.datos.origen ?? 'rh',
    solicitada_en: r.solicitada_en,
    original: r.datos.reemplaza ? { id: r.datos.reemplaza, tipo: r.tipo_original, hora: r.hora_original } : null,
    estado: r.decision === 'correccion_aprobada' ? 'aprobada' : r.decision === 'correccion_rechazada' ? 'rechazada' : 'pendiente',
    decision: r.decision_id
      ? { evento: r.decision_id, por: r.datos_decision.decidido_por, en: r.decidida_en, comentario: r.datos_decision.comentario ?? null, justificada: r.datos_decision.justificada === true }
      : null,
  }));
  return estado ? lista.filter((c) => c.estado === estado) : lista;
}

// ---------- Firmas semanales ----------

/** Versión 1 (sin detalle por día): solo para comparar envíos anteriores. */
function resumenV1(s) {
  return {
    semana: s.lunes,
    domingo: s.domingo,
    dias: s.semana.dias,
    total: s.semana.total,
    ordinarias: s.semana.ordinarias,
    extra_dobles: s.semana.extraDobles,
    extra_triples: s.semana.extraTriples,
    jornadas_incompletas: s.semana.incompletas,
    tope_semanal: s.semana.regla.topeSemanal,
  };
}

const horaLocal = (d, zona) => (d ? new Date(d).toLocaleTimeString('en-GB', { timeZone: zona, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : null);

/** Versión con la que se envían los resúmenes nuevos. */
export const VERSION_RESUMEN = 3;

/**
 * Lo que el trabajador firma: totales y el detalle de cada día. Si un registro cambia, cambia su huella.
 * Versión 3 (lineamientos de la STPS): además, las incidencias de la semana y de qué tipo fue cada corrección.
 * Las versiones anteriores se arman igual que cuando se enviaron, para comparar su huella.
 */
export function armarResumen(s, zona, version = VERSION_RESUMEN) {
  const corregidas = new Set(s.corregidas ?? []);
  const alternas = new Set(s.alternas ?? []);
  const v3 = version >= 3;
  const r = {
    version: v3 ? 3 : 2,
    ...resumenV1(s),
    detalle: s.jornadas.map((j) => {
      const categorias = v3 ? [...new Set(j.checadas.filter((id) => corregidas.has(id)).map((id) => s.categorias?.get(id) ?? 'correccion'))].sort() : [];
      return {
        fecha: j.fecha, entrada: horaLocal(j.entrada, zona), salida: horaLocal(j.salida, zona),
        comida_min: j.minutosComida, trabajado_min: j.minutosTrabajados, retardo_min: j.retardo_min ?? null,
        incompleta: j.incompleta, corregida: j.checadas.some((id) => corregidas.has(id)),
        // Solo si lo hay: así no cambia la huella de las semanas ya enviadas sin permisos.
        ...(j.retardo_min && j.justificacion ? { retardo_con_permiso: true } : {}),
        ...(categorias.length ? { correcciones: categorias } : {}),
        // Capturado de la bitácora en papel (registro alterno); solo si lo hay, para no cambiar huellas anteriores.
        ...(v3 && j.checadas.some((id) => alternas.has(id)) ? { alterno: true } : {}),
      };
    }),
  };
  if (v3) {
    r.incidencias = (s.ausencias ?? []).filter((a) => TIPOS_INCIDENCIA[a.tipo]).map((a) => ({
      fecha: a.fecha, tipo: a.tipo, nombre: TIPOS_INCIDENCIA[a.tipo].nombre,
      ...(a.tipo === 'incapacidad'
        ? { tipo_incapacidad: a.tipo_incapacidad ?? null, folio: a.folio ?? null }
        : a.motivo ? { nota: a.motivo } : {}),
    }));
  }
  return r;
}
export const huellaResumen = (r) => sha256(jsonCanonico(r));
const resumenComo = (s, zona, guardado) => (guardado?.version >= 2 ? armarResumen(s, zona, guardado.version) : resumenV1(s));

/**
 * Marca las firmas cuya semana cambió después de enviarse (una corrección, un registro sin conexión que llegó tarde…).
 * La firma anterior se conserva; el estado avisa que hace falta una nueva.
 */
export function firmasConCambios(firmas, semanas, zona) {
  for (const s of semanas) {
    const f = firmas.get(s.empleado.id);
    if (!f || huellaResumen(resumenComo(s, zona, f.resumen)) === f.hash_resumen) continue;
    f.cambio = true;
    if (f.estado === 'firmada') f.estado = 'firmada_con_cambios';
    else if (f.estado === 'pendiente') f.estado = 'desactualizada';
  }
  return firmas;
}

/** Firmas de la semana, con los cambios ya detectados. */
export async function firmasDeSemana(db, empresa, empleados, lunes) {
  return firmasConCambios(await estadoFirmas(db, empresa.id, lunes), await semanasDeEmpleados(db, empresa, empleados, lunes), empresa.zona_horaria);
}

/** Una semana se envía a firmar cuando ya terminó. */
export const semanaTerminada = (empresa, lunes) => sumarDias(lunes, 6) < fechaLocal(new Date(), empresa.zona_horaria);

/** Estado de firma de la semana por empleado (se toma el último resumen enviado). */
export async function estadoFirmas(db, empresaId, lunes) {
  const { rows: resumenes } = await db.query(
    `SELECT id, empleado_id, hora_servidor, datos FROM bitacora
      WHERE empresa_id = $1 AND clase = 'resumen_enviado' AND datos->>'semana' = $2
      ORDER BY id`,
    [empresaId, lunes],
  );
  if (resumenes.length === 0) return new Map();
  const ids = resumenes.map((r) => r.id);
  const { rows: respuestas } = await db.query(
    `SELECT id, clase, hora_servidor, datos, (datos->>'resumen_id')::int AS resumen_id FROM bitacora
      WHERE empresa_id = $1 AND clase IN ('firma', 'objecion', 'recordatorio')
        AND (datos->>'resumen_id')::int = ANY($2::int[])
      ORDER BY id`,
    [empresaId, ids],
  );

  const porEmpleado = new Map();
  for (const r of resumenes) porEmpleado.set(r.empleado_id, r); // queda el último
  const estado = new Map();
  for (const [empleadoId, r] of porEmpleado) {
    const propias = respuestas.filter((x) => x.resumen_id === r.id);
    const firma = propias.find((x) => x.clase === 'firma');
    const objecion = propias.find((x) => x.clase === 'objecion');
    estado.set(empleadoId, {
      resumen_id: r.id,
      enviado_en: r.hora_servidor,
      resumen: r.datos.resumen,
      hash_resumen: r.datos.hash_resumen,
      estado: firma ? 'firmada' : objecion ? 'objetada' : 'pendiente',
      recordatorios: propias.filter((x) => x.clase === 'recordatorio').length,
      respondido_en: (firma ?? objecion)?.hora_servidor ?? null,
      canal: (firma ?? objecion)?.datos.canal ?? null,
      objecion: objecion?.datos.motivo ?? null,
      reenvios: resumenes.filter((x) => x.empleado_id === empleadoId).length - 1,
    });
  }
  return estado;
}

/** El resumen vigente y el hash del último código enviado para él. */
export async function resumenParaFirmar(db, resumenId) {
  const { rows: [resumen] } = await db.query(
    `SELECT id, empresa_id, empleado_id, hora_servidor, datos FROM bitacora WHERE id = $1 AND clase = 'resumen_enviado'`,
    [resumenId],
  );
  if (!resumen) return null;
  const { rows: posteriores } = await db.query(
    `SELECT id, clase, hora_servidor, datos FROM bitacora
      WHERE empresa_id = $1 AND (
        (clase IN ('firma', 'objecion', 'recordatorio') AND (datos->>'resumen_id')::int = $2)
        OR (clase = 'resumen_enviado' AND empleado_id = $3 AND datos->>'semana' = $4 AND id > $2))
      ORDER BY id`,
    [resumen.empresa_id, resumen.id, resumen.empleado_id, resumen.datos.semana],
  );
  const ultimoCodigo = [resumen, ...posteriores.filter((p) => p.clase === 'recordatorio')].at(-1);
  return {
    ...resumen,
    reemplazado: posteriores.some((p) => p.clase === 'resumen_enviado'),
    respondido: posteriores.find((p) => p.clase === 'firma' || p.clase === 'objecion') ?? null,
    codigo_sal: ultimoCodigo.datos.codigo_sal,
    codigo_hash: ultimoCodigo.datos.codigo_hash,
    codigo_expira: new Date(new Date(ultimoCodigo.hora_servidor).getTime() + 7 * 24 * 3600 * 1000),
  };
}

// ---------- Estado del día (vista «Hoy» de RH) ----------

/** Recordatorios que RH puede mandar desde «Hoy». El texto es lo que ve el trabajador en su celular. */
export const RECORDATORIOS_RH = {
  comida: 'Recursos Humanos te recuerda tomar tu comida (al menos 30 minutos) y registrar tu salida y tu regreso.',
  salida: 'Recursos Humanos te recuerda registrar tu salida si ya terminaste tu jornada.',
  entrada: 'Recursos Humanos te recuerda registrar tu entrada si ya estás trabajando.',
};

/**
 * Cómo va cada empleado activo hoy, sin abrir su ficha: estado, horas, comida y alertas.
 * Solo lee la bitácora; los recordatorios los manda RH (o el aviso automático de cada hora).
 */
export async function estadoDelDia(db, empresa, ahora = new Date()) {
  const zona = empresa.zona_horaria;
  const hoy = fechaLocal(ahora, zona);
  const empleados = await empleadosActivos(db, empresa.id);
  if (!empleados.length) return { hoy, ahora, empleados: [] };
  // La semana del día anterior también, para ver turnos nocturnos que empezaron ayer en otra semana.
  const lunes = lunesDe(hoy);
  const semanas = await semanasDeEmpleados(db, empresa, empleados, lunes);
  const previas = lunesDe(sumarDias(hoy, -1)) !== lunes ? await semanasDeEmpleados(db, empresa, empleados, lunesDe(sumarDias(hoy, -1))) : [];
  const { rows: ultimas } = await db.query(
    `SELECT DISTINCT ON (empleado_id) empleado_id, hora, datos FROM bitacora
      WHERE empresa_id = $1 AND clase IN ('checada', 'correccion_aprobada') AND hora > $2::timestamptz - interval '36 hours' AND hora <= $2
      ORDER BY empleado_id, hora DESC, id DESC`,
    [empresa.id, ahora],
  );
  const ultimaDe = new Map(ultimas.map((u) => [u.empleado_id, u]));
  const { rows: avisos } = await db.query(
    `SELECT DISTINCT ON (empleado_id, evento) empleado_id, evento, canal, estado, creado_en FROM mensajes
      WHERE empresa_id = $1 AND evento IN ('recordatorio_comida', 'recordatorio_salida', 'recordatorio_entrada', 'jornada_abierta', 'comida_no_registrada')
        AND (creado_en AT TIME ZONE $2)::date = $3::date
      ORDER BY empleado_id, evento, id DESC`,
    [empresa.id, zona, hoy],
  );
  const { rows: conPush } = await db.query(
    `SELECT DISTINCT empleado_id FROM dispositivos WHERE empresa_id = $1 AND revocado_en IS NULL AND push_suscripcion IS NOT NULL`,
    [empresa.id],
  );
  const notificaciones = new Set(conPush.map((x) => x.empleado_id));

  const filas = semanas.map((s) => {
    const emp = s.empleado;
    const todas = [...(previas.find((p) => p.empleado.id === emp.id)?.jornadas ?? []), ...s.jornadas];
    const j = [...todas].reverse().find((x) => x.incompleta || x.fecha === hoy) ?? null;
    const ultima = ultimaDe.get(emp.id);
    const tipo = j?.incompleta ? ultima?.datos.tipo : null;
    const descansaHoy = esDescanso(hoy, emp.dias_descanso);
    // Sin registros hoy: lo que diga su incidencia (vacaciones, incapacidad…), festivo, descanso o falta por validar.
    const ausencia = s.ausencias.find((a) => a.fecha === hoy) ?? null;
    const ESTADO_AUSENCIA = {
      vacaciones: 'vacaciones', incapacidad: 'incapacidad', falta_justificada: 'permiso', permiso_sin_goce: 'permiso', permiso_con_goce: 'permiso',
      comision: 'comision', falla_tecnica: 'falla_tecnica',
      falta_injustificada: 'falta', festivo: 'festivo', falta_por_validar: 'falta_por_validar',
    };
    const sinJornada = ausencia ? ESTADO_AUSENCIA[ausencia.tipo] : descansaHoy ? 'descanso' : 'sin_registro';
    const estado = !j ? sinJornada : !j.incompleta ? 'salio' : tipo === 'salida_comida' ? 'en_comida' : 'trabajando';
    // Tramo abierto: se suma desde la última checada hasta ahora.
    const abierto = estado === 'trabajando' && ultima ? Math.max(0, Math.round((ahora - new Date(ultima.hora)) / 60000)) : 0;
    const trabajadoMin = (j?.minutosTrabajados ?? 0) + abierto;
    const comidaMin = (j?.minutosComida ?? 0) + (estado === 'en_comida' && ultima ? Math.max(0, Math.round((ahora - new Date(ultima.hora)) / 60000)) : 0);
    const diariaMin = (JORNADA_DIARIA[emp.tipo_jornada] ?? 8) * 60;

    const alertas = [];
    if (estado === 'falta_por_validar') {
      alertas.push({ codigo: 'falta_por_validar', nivel: 'alta', texto: `Entra a las ${emp.hora_entrada} y lleva más de 2 h sin registro: falta por validar`, recordatorio: 'entrada', clasificar: true });
    }
    if (estado === 'sin_registro' && emp.hora_entrada) {
      const [h, m] = emp.hora_entrada.split(':').map(Number);
      const programada = inicioDelDiaLocal(hoy, zona).getTime() + (h * 60 + m) * 60000;
      const tarde = Math.floor((ahora - programada) / 60000);
      // Con días de descanso definidos, hoy le toca trabajar: la alerta sigue todo el día.
      // Sin días fijos (turnos rotativos) solo durante su jornada: después puede ser que hoy descanse.
      const vigente = emp.dias_descanso ? true : tarde < diariaMin;
      if (tarde > (empresa.tolerancia_retardo_min ?? 0) && vigente) alertas.push({ codigo: 'no_ha_llegado', nivel: 'media', texto: `Entra a las ${emp.hora_entrada} y no ha registrado entrada`, recordatorio: 'entrada' });
    }
    if (estado === 'trabajando' && comidaMin < COMIDA_MIN && trabajadoMin >= 4 * 60) {
      alertas.push({
        codigo: comidaMin ? 'comida_corta' : 'sin_comida', nivel: trabajadoMin >= 5 * 60 ? 'alta' : 'media',
        texto: comidaMin ? `Lleva ${Math.floor(trabajadoMin / 60)} h y su comida duró ${comidaMin} min` : `Lleva ${Math.floor(trabajadoMin / 60)} h sin salir a comer`,
        recordatorio: 'comida',
      });
    }
    if (descansaHoy && j) {
      alertas.push({ codigo: 'trabaja_en_descanso', nivel: 'media', texto: 'Hoy es su día de descanso: si trabaja, se le paga doble además de su salario' });
    }
    if (festivo(hoy) && j) {
      alertas.push({ codigo: 'trabaja_en_festivo', nivel: 'media', texto: `Hoy es festivo (${festivo(hoy)}): si trabaja, se le paga doble además de su salario` });
    }
    if (j && ausencia && ['vacaciones', 'incapacidad'].includes(ausencia.tipo)) {
      alertas.push({ codigo: 'registro_en_ausencia', nivel: 'media', texto: `Está registrado de ${ausencia.tipo} y checó: revisa si hay que cancelar la incidencia` });
    }
    if (j?.incompleta && trabajadoMin > diariaMin + 60) {
      alertas.push({ codigo: 'jornada_larga', nivel: trabajadoMin > diariaMin + 120 ? 'alta' : 'media', texto: `Lleva más de ${Math.floor(trabajadoMin / 60)} h: ¿olvidó registrar su salida?`, recordatorio: 'salida' });
    }

    const propios = avisos.filter((a) => a.empleado_id === emp.id);
    return {
      empleado: { id: emp.id, numero: emp.numero, nombre: emp.nombre, puesto: emp.puesto, modalidad: emp.modalidad, hora_entrada: emp.hora_entrada, dias_descanso: emp.dias_descanso, telefono: emp.telefono },
      estado,
      desde: estado === 'trabajando' || estado === 'en_comida' ? ultima?.hora ?? null : null,
      entrada: j?.entrada ?? null,
      salida: j && !j.incompleta ? j.salida : null,
      lugar: estado === 'trabajando' || estado === 'en_comida' ? lugarDe(ultima) : null,
      trabajado_min: trabajadoMin,
      comida_min: comidaMin,
      retardo_min: j?.retardo_min ?? null,
      retardo_con_permiso: !!(j?.retardo_min && j?.justificacion),
      ausencia: ausencia && { tipo: ausencia.tipo, incidencia: ausencia.incidencia ?? null, motivo: ausencia.motivo ?? ausencia.nombre ?? null },
      alertas,
      notificaciones: notificaciones.has(emp.id),
      // De RH (recordatorio_*) o automáticos de cada hora; «enviado» si salió por algún canal.
      avisos_hoy: propios.map((a) => ({ evento: a.evento, por_rh: a.evento.startsWith('recordatorio_'), enviado: a.estado === 'aceptado', canal: a.canal, en: a.creado_en })),
    };
  });
  const peso = (f) => (f.alertas.some((a) => a.nivel === 'alta') ? 0 : f.alertas.length ? 1 : { trabajando: 2, en_comida: 3, sin_registro: 4, salio: 5, permiso: 6, vacaciones: 6, incapacidad: 6, falta: 6, festivo: 7, descanso: 7 }[f.estado] ?? 4);
  filas.sort((a, b) => peso(a) - peso(b) || a.empleado.nombre.localeCompare(b.empleado.nombre, 'es'));
  return { hoy, ahora, empleados: filas };
}

/**
 * Registra una incidencia (falta, vacaciones, incapacidad, permiso) por un día o un rango. Dentro de una transacción.
 * No se puede encimar con otra vigente: primero se cancela la anterior. Devuelve { evento, dias } o { status, error }.
 */
export async function registrarIncidencia(tx, empresa, { empleadoId, tipo, desde, hasta, motivo, registradoPor, tipoIncapacidad, folio }) {
  const FECHA = /^\d{4}-\d{2}-\d{2}$/;
  hasta = hasta || desde;
  if (!TIPOS_INCIDENCIA[tipo]) return { status: 400, error: 'Tipo de incidencia inválido' };
  const real = (x) => FECHA.test(String(x)) && !Number.isNaN(Date.parse(`${x}T12:00:00Z`)) && new Date(`${x}T12:00:00Z`).toISOString().slice(0, 10) === x;
  if (!real(desde) || !real(hasta)) return { status: 400, error: 'Fechas inválidas' };
  if (hasta < desde) return { status: 400, error: 'La fecha final no puede ser antes de la inicial' };
  if (sumarDias(desde, 366) <= hasta) return { status: 400, error: 'El rango no puede pasar de un año' };
  const hoy = fechaLocal(new Date(), empresa.zona_horaria);
  if (tipo.startsWith('falta') && desde > hoy) return { status: 400, error: 'Una falta no se puede registrar por adelantado' };
  // De una incapacidad solo se guardan fechas, tipo y folio: el texto libre no se guarda (podría ser un diagnóstico).
  const m = tipo !== 'incapacidad' && typeof motivo === 'string' && motivo.trim() ? motivo.trim().slice(0, 500) : null;
  if (TIPOS_INCIDENCIA[tipo].pideNota && !m) return { status: 400, error: TIPOS_INCIDENCIA[tipo].pideNota };
  let incapacidad = {};
  if (tipo === 'incapacidad') {
    if (!TIPOS_INCAPACIDAD[tipoIncapacidad]) return { status: 400, error: 'Indica el tipo de incapacidad: enfermedad general, riesgo de trabajo o maternidad' };
    const f = normalizarFolio(folio);
    if (f === undefined) return { status: 400, error: 'El folio de la incapacidad solo lleva letras, números y guiones (4 a 20)' };
    incapacidad = { tipo_incapacidad: tipoIncapacidad, folio: f };
  }
  const { rows: [emp] } = await tx.query(
    `SELECT id, nombre, dias_descanso FROM empleados WHERE id = $1 AND empresa_id = $2`, [Number(empleadoId), empresa.id],
  );
  if (!emp) return { status: 404, error: 'Empleado no encontrado' };
  const encima = await incidenciasDe(tx, empresa.id, desde, hasta, emp.id);
  if (encima.length) {
    const o = encima[0];
    return { status: 409, error: `Ya tiene ${TIPOS_INCIDENCIA[o.tipo]?.nombre.toLowerCase() ?? o.tipo} del ${o.desde}${o.hasta !== o.desde ? ` al ${o.hasta}` : ''}. Cancélala primero si quieres cambiarla.` };
  }
  const dias = fechasHabiles(desde, hasta, emp.dias_descanso).length;
  if (!dias) return { status: 400, error: 'En esas fechas no tiene días hábiles (son de descanso o festivos)' };
  const evento = await agregarEvento(tx, {
    empresa_id: empresa.id, empleado_id: emp.id, clase: 'nota',
    datos: { asunto: 'incidencia', tipo, desde, hasta, dias_habiles: dias, motivo: m, ...incapacidad, registrado_por: registradoPor ?? 'RH' },
  });
  return { evento, dias };
}

// ---------- Mis registros (Mi checador y tablet) ----------

/**
 * Lo que el trabajador ve de sus últimos `dias` días: sus registros (con correcciones aplicadas), sus incidencias
 * y las aclaraciones que pidió. Es la base para pedir una aclaración dentro del plazo (lineamientos de la STPS).
 */
export async function registrosParaTrabajador(db, empresa, empleadoId, dias) {
  const z = empresa.zona_horaria;
  const hoy = fechaLocal(new Date(), z);
  const desde = sumarDias(hoy, -(dias - 1));
  const { rows } = await db.query(
    `SELECT id, clase, hora, datos FROM bitacora
      WHERE empresa_id = $1 AND empleado_id = $2 AND clase IN ('checada', 'correccion_aprobada') AND hora >= $3
      ORDER BY hora, id`,
    [empresa.id, empleadoId, inicioDelDiaLocal(desde, z)],
  );
  const reemplazadas = new Set(rows.filter((e) => e.clase === 'correccion_aprobada' && e.datos.reemplaza).map((e) => e.datos.reemplaza));
  const correcciones = (await listarCorrecciones(db, empresa.id)).filter((c) => c.empleado_id === empleadoId && new Date(c.solicitada_en) >= inicioDelDiaLocal(desde, z));
  const pendientePor = new Map(correcciones.filter((c) => c.estado === 'pendiente' && c.original).map((c) => [c.original.id, c]));
  const incidencias = await incidenciasDe(db, empresa.id, desde, hoy, empleadoId);
  return {
    desde, hoy, dias,
    registros: rows.filter((e) => !reemplazadas.has(e.id)).map((e) => ({
      id: e.id, tipo: e.datos.tipo, hora: e.hora, fecha: fechaLocal(e.hora, z), lugar: lugarDe(e),
      corregido: e.clase === 'correccion_aprobada', revision_pendiente: pendientePor.has(e.id),
      ...(e.datos.alterno ? { alterno: true } : {}), ...(e.datos.sin_conexion ? { sin_conexion: true } : {}),
    })),
    incidencias: incidencias.map((i) => ({
      tipo: i.tipo, nombre: TIPOS_INCIDENCIA[i.tipo]?.nombre ?? i.tipo, desde: i.desde, hasta: i.hasta,
      ...(i.tipo === 'incapacidad' ? { tipo_incapacidad: i.tipo_incapacidad, folio: i.folio } : i.motivo ? { nota: i.motivo } : {}),
    })),
    revisiones: correcciones.map((c) => ({
      id: c.id, tipo: c.tipo, hora_propuesta: c.hora_propuesta, motivo: c.motivo, estado: c.estado, categoria: c.categoria,
      original: c.original ? { tipo: c.original.tipo, hora: c.original.hora } : null, comentario: c.decision?.comentario ?? null,
      justificada: c.decision?.justificada ?? false,
    })),
  };
}

/**
 * El trabajador pide una aclaración de un registro suyo (reemplaza) o de uno que faltó (tipo y fecha), dentro del
 * plazo de `dias` días. La usan Mi checador y «Mis registros» de la tablet. Devuelve { id } o { status, error }.
 */
export async function pedirAclaracion(db, empresa, emp, { reemplaza = null, tipo, fecha, hora_local, motivo, categoria }, { dias, solicitadoPor, origen }) {
  const z = empresa.zona_horaria;
  const hl = normalizarHora(hora_local);
  if (hl == null) return { status: 400, error: 'Indica la hora correcta' };
  let dia = fecha;
  let tipoFinal = tipo;
  if (reemplaza) {
    const { rows: [orig] } = await db.query(
      `SELECT id, hora, datos FROM bitacora WHERE id = $1 AND empresa_id = $2 AND empleado_id = $3 AND clase IN ('checada', 'correccion_aprobada')`,
      [Number(reemplaza), empresa.id, emp.id],
    );
    if (!orig) return { status: 404, error: 'Registro no encontrado' };
    dia = fechaLocal(orig.hora, z);
    tipoFinal = orig.datos.tipo;
  }
  const hoy = fechaLocal(new Date(), z);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia)) || dia > hoy || dia < sumarDias(hoy, -(dias - 1))) {
    return { status: 400, error: `Solo puedes pedir revisión de los últimos ${dias} días. Para algo anterior, habla con RH.` };
  }
  return solicitarCorreccion(db, empresa.id, {
    empleadoId: emp.id, reemplaza, tipo: tipoFinal, hora: instanteLocal(dia, hl, z), motivo, solicitadoPor, origen, categoria,
  });
}
