// Motor de jornada: convierte checadas en jornadas y semanas, con el tope legal de cada año.
// Las reglas son datos (no código) para poder ajustarlas cuando la STPS publique sus lineamientos.

/** Tope semanal y máximo de horas extra por semana según la reforma a la LFT. */
export const REGLAS_POR_ANIO = {
  2026: { topeSemanal: 48, extraMaxSemanal: 9 },
  2027: { topeSemanal: 46, extraMaxSemanal: 9 },
  2028: { topeSemanal: 44, extraMaxSemanal: 10 },
  2029: { topeSemanal: 42, extraMaxSemanal: 11 },
  2030: { topeSemanal: 40, extraMaxSemanal: 12 },
};

/** Jornada diaria máxima (horas) por tipo, art. 61 LFT. */
export const JORNADA_DIARIA = { diurna: 8, nocturna: 7, mixta: 7.5 };

export function reglaDelAnio(anio) {
  const anios = Object.keys(REGLAS_POR_ANIO).map(Number);
  const a = Math.min(Math.max(anio, Math.min(...anios)), Math.max(...anios));
  return { anio, ...REGLAS_POR_ANIO[a] };
}

// ---------- Fechas (siempre en la zona horaria de la empresa) ----------

/** 'YYYY-MM-DD' de un instante en la zona horaria dada. */
export function fechaLocal(instante, zona = 'America/Mexico_City') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(instante));
}

export function sumarDias(fecha, dias) {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Lunes de la semana a la que pertenece una fecha 'YYYY-MM-DD'. */
export function lunesDe(fecha) {
  const dia = new Date(`${fecha}T00:00:00Z`).getUTCDay(); // 0 = domingo
  return sumarDias(fecha, dia === 0 ? -6 : 1 - dia);
}

/**
 * Instante UTC en que empieza una fecha local. Sirve para consultar rangos en la base.
 * Se resuelve probando el desfase de la zona en ese día (México ya no tiene horario de verano,
 * pero así funciona para cualquier zona).
 */
export function inicioDelDiaLocal(fecha, zona = 'America/Mexico_City') {
  const guess = new Date(`${fecha}T00:00:00Z`);
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(guess);
  const p = Object.fromEntries(partes.map((x) => [x.type, x.value]));
  const comoLocal = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(guess.getTime() - (comoLocal - guess.getTime()));
}

const horas = (min) => Math.round((min / 60) * 100) / 100;

// ---------- Retardos ----------

/** "9", "9:5", "09:05", "9:05 am", "21:30", fracción de día de Excel (0.375) → "HH:MM". Vacío → null, inválido → undefined. */
export function normalizarHora(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  if (typeof v === 'number' && v >= 0 && v < 1) {
    const min = Math.round(v * 1440);
    return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  }
  const m = /^(\d{1,2})(?::(\d{1,2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?$/i.exec(String(v).trim());
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ampm = m[3]?.toLowerCase().replace(/[.\s]/g, '');
  if (ampm && (h < 1 || h > 12)) return undefined;
  if (ampm === 'pm' && h < 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return undefined;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

// ---------- Días de descanso ----------

/**
 * Normaliza los días de descanso: arreglo de números (0 = domingo … 6 = sábado) o texto "0,6" → "0,6" ordenado.
 * Vacío o null → null (sin días fijos). Algo inválido → undefined.
 */
export function normalizarDescanso(v) {
  if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) return null;
  const lista = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : null;
  if (!lista) return undefined;
  const nums = lista.map((x) => (typeof x === 'string' ? x.trim() : x)).map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 6)) return undefined;
  return [...new Set(nums)].sort((a, b) => a - b).join(',');
}

/** Días de descanso guardados → Set de números, o null si no tiene días fijos. */
export const diasDescanso = (texto) => (texto ? new Set(texto.split(',').map(Number)) : null);

/** Día de la semana (0 = domingo) de una fecha local "AAAA-MM-DD". */
export const diaDeSemana = (fecha) => new Date(`${fecha}T12:00:00Z`).getUTCDay();

/** ¿Esa fecha es día de descanso del empleado? Sin días fijos → false. */
export const esDescanso = (fecha, texto) => diasDescanso(texto)?.has(diaDeSemana(fecha)) ?? false;

/**
 * Minutos de retardo de una entrada, contados desde la hora de entrada programada.
 * Llegar dentro de la tolerancia (p. ej. 15 min) no es retardo → null. Sin horario fijo → null.
 */
export function minutosDeRetardo(entrada, fecha, horaEntrada, tolerancia, zona = 'America/Mexico_City') {
  if (!horaEntrada || !entrada) return null;
  const [h, m] = horaEntrada.split(':').map(Number);
  const programada = inicioDelDiaLocal(fecha, zona).getTime() + (h * 60 + m) * 60000;
  const tarde = Math.floor((new Date(entrada).getTime() - programada) / 60000);
  return tarde > (tolerancia ?? 0) ? tarde : null;
}

// ---------- Checadas efectivas ----------

/**
 * A partir de eventos de bitácora (`checada` y `correccion_aprobada`) obtiene las checadas que cuentan.
 * Una corrección con `reemplaza` sustituye a esa checada; sin `reemplaza`, agrega una que faltaba.
 * Los originales nunca se borran de la bitácora: solo dejan de contar para el cálculo.
 */
export function checadasEfectivas(eventos) {
  const reemplazadas = new Set(
    eventos.filter((e) => e.clase === 'correccion_aprobada' && e.datos.reemplaza).map((e) => e.datos.reemplaza),
  );
  return eventos
    .filter((e) => e.clase === 'checada' || e.clase === 'correccion_aprobada')
    .filter((e) => !reemplazadas.has(e.id))
    .map((e) => ({
      id: e.id,
      tipo: e.datos.tipo,
      hora: new Date(e.hora),
      origen: e.clase === 'correccion_aprobada' ? 'correccion' : e.datos.origen,
      banderas: e.datos.banderas ?? [],
      corregida: e.clase === 'correccion_aprobada',
      lugar: lugarDe(e),
    }))
    .sort((a, b) => a.hora - b.hora);
}

/**
 * Dónde se trabajó: 'oficina' (kiosco del centro de trabajo), 'casa' u 'otro' (remoto, cuenta para la NOM-037),
 * 'campo' (app en ruta o con clientes: no es teletrabajo) o 'sin_dato'.
 */
export function lugarDe(e) {
  if (e.datos?.lugar) return e.datos.lugar;
  const origen = e.datos?.origen;
  if (origen === 'kiosco') return 'oficina';
  if (origen === 'web') return 'casa';
  if (origen === 'app') return 'campo';
  return 'sin_dato';
}

export const LUGARES_REMOTOS = ['casa', 'otro'];

// ---------- Jornadas ----------

/**
 * Agrupa checadas ordenadas en jornadas. La jornada pertenece al día local de su entrada
 * (un turno nocturno que cruza la medianoche cuenta para el día en que empezó).
 * Una jornada sin salida queda `incompleta`: nunca se cierra sola con una hora inventada.
 */
export function calcularJornadas(checadas, zona = 'America/Mexico_City') {
  const jornadas = [];
  const sueltas = [];
  let actual = null;

  const cerrar = (incidencia) => {
    if (incidencia) actual.incidencias.push(incidencia);
    jornadas.push(finalizar(actual));
    actual = null;
  };

  for (const c of checadas) {
    const t = c.hora.getTime();
    switch (c.tipo) {
      case 'entrada':
        if (actual) cerrar('entrada_sin_salida');
        actual = {
          fecha: fechaLocal(c.hora, zona), entrada: c.hora, salida: null,
          msTrabajados: 0, msComida: 0, inicioTramo: t, inicioComida: null, lugarTramo: c.lugar, msPorLugar: {},
          incidencias: [], checadas: [c.id],
        };
        break;
      case 'salida_comida':
        if (!actual || actual.inicioComida !== null) { sueltas.push({ checada: c.id, incidencia: 'salida_comida_sin_jornada' }); break; }
        actual.checadas.push(c.id);
        sumarTramo(actual, t);
        actual.inicioTramo = null;
        actual.inicioComida = t;
        break;
      case 'regreso_comida':
        if (!actual || actual.inicioComida === null) { sueltas.push({ checada: c.id, incidencia: 'regreso_comida_sin_salida' }); break; }
        actual.checadas.push(c.id);
        actual.msComida += t - actual.inicioComida;
        actual.inicioComida = null;
        actual.inicioTramo = t;
        actual.lugarTramo = c.lugar;
        break;
      case 'salida':
        if (!actual) { sueltas.push({ checada: c.id, incidencia: 'salida_sin_entrada' }); break; }
        actual.checadas.push(c.id);
        if (actual.inicioComida !== null) {
          actual.msComida += t - actual.inicioComida;
          actual.incidencias.push('salio_sin_regresar_de_comida');
        } else {
          sumarTramo(actual, t);
        }
        actual.salida = c.hora;
        actual.inicioTramo = null;
        actual.inicioComida = null;
        cerrar();
        break;
      default:
        sueltas.push({ checada: c.id, incidencia: 'tipo_desconocido' });
    }
  }
  if (actual) {
    actual.incidencias.push('sin_salida');
    jornadas.push(finalizar(actual));
  }
  return { jornadas, sueltas };
}

function sumarTramo(j, t) {
  const ms = t - j.inicioTramo;
  j.msTrabajados += ms;
  const lugar = j.lugarTramo ?? 'sin_dato';
  j.msPorLugar[lugar] = (j.msPorLugar[lugar] ?? 0) + ms;
}

function finalizar(j) {
  const incompleta = j.salida === null;
  return {
    fecha: j.fecha,
    entrada: j.entrada,
    salida: j.salida,
    // Si está incompleta solo cuentan los tramos cerrados; el resto lo resuelve una corrección.
    minutosTrabajados: Math.round(j.msTrabajados / 60000),
    minutosComida: Math.round(j.msComida / 60000),
    minutosPorLugar: Object.fromEntries(Object.entries(j.msPorLugar).map(([k, v]) => [k, Math.round(v / 60000)])),
    incompleta,
    incidencias: j.incidencias,
    checadas: j.checadas,
  };
}

// ---------- Comida ----------

export const COMIDA_MIN = 30;
const JORNADA_CON_COMIDA_MIN = 6 * 60;

/** Jornadas terminadas de 6 h o más sin comida registrada o con menos de 30 min: RH debe revisarlas. */
export function comidasPorRevisar(jornadas) {
  return jornadas.filter((j) => !j.incompleta && j.minutosTrabajados + j.minutosComida >= JORNADA_CON_COMIDA_MIN && j.minutosComida < COMIDA_MIN);
}

/** Avisos para el trabajador al abrir Mi checador. Solo recuerdan: nada se registra ni se cierra solo. */
export function avisosJornada(jornada, { ahora, enPausa, diariaMin }) {
  if (!jornada?.incompleta) return [];
  const desde = (ahora - new Date(jornada.entrada)) / 60000;
  const avisos = [];
  if (desde > diariaMin + 120) avisos.push('jornada_abierta');
  if (!enPausa && desde >= 5 * 60 && jornada.minutosComida < COMIDA_MIN) avisos.push(jornada.minutosComida ? 'comida_corta' : 'sin_comida');
  return avisos;
}

// ---------- Semana ----------

/**
 * Separa horas ordinarias, extra dobles y extra triples.
 * - Ordinario diario: hasta la jornada máxima del tipo (8 h diurna, 7 h nocturna, 7.5 h mixta).
 * - Ordinario semanal: lo anterior, con tope en el máximo semanal del año.
 * - Todo lo demás es extra: dobles hasta el máximo semanal de extra del año; lo que pase, triples.
 * La regla del año se toma del lunes de la semana.
 */
export function calcularSemana(jornadas, { anio, tipoJornada = 'diurna' }) {
  const regla = reglaDelAnio(anio);
  const diariaMin = (JORNADA_DIARIA[tipoJornada] ?? 8) * 60;

  let totalMin = 0;
  let ordinariasDiariasMin = 0;
  for (const j of jornadas) {
    totalMin += j.minutosTrabajados;
    ordinariasDiariasMin += Math.min(j.minutosTrabajados, diariaMin);
  }
  const ordinariasMin = Math.min(ordinariasDiariasMin, regla.topeSemanal * 60);
  const extraMin = totalMin - ordinariasMin;
  const doblesMin = Math.min(extraMin, regla.extraMaxSemanal * 60);
  const triplesMin = extraMin - doblesMin;

  const porLugar = {};
  for (const j of jornadas) for (const [k, v] of Object.entries(j.minutosPorLugar ?? {})) porLugar[k] = (porLugar[k] ?? 0) + v;
  const remotoMin = LUGARES_REMOTOS.reduce((n, k) => n + (porLugar[k] ?? 0), 0);

  return {
    regla,
    dias: jornadas.length,
    total: horas(totalMin),
    ordinarias: horas(ordinariasMin),
    extraDobles: horas(doblesMin),
    extraTriples: horas(triplesMin),
    incompletas: jornadas.filter((j) => j.incompleta).length,
    horasPorLugar: Object.fromEntries(Object.entries(porLugar).map(([k, v]) => [k, horas(v)])),
    porcentajeRemoto: totalMin ? Math.round((remotoMin / totalMin) * 100) : 0,
    diasPorLugar: contarDias(jornadas),
  };
}

/** Días según dónde se trabajó la mayor parte; 'mixto' si hubo tramos remotos y en oficina. */
function contarDias(jornadas) {
  const dias = {};
  for (const j of jornadas) {
    const p = j.minutosPorLugar ?? {};
    const remoto = LUGARES_REMOTOS.some((k) => p[k] > 0);
    const oficina = (p.oficina ?? 0) > 0;
    const tipo = remoto && oficina ? 'mixto' : remoto ? 'remoto' : oficina ? 'oficina' : Object.keys(p)[0] ?? 'sin_dato';
    dias[tipo] = (dias[tipo] ?? 0) + 1;
  }
  return dias;
}

/** NOM-037-STPS-2023: aplica a quien trabaja más del 40% de su tiempo fuera del centro de trabajo. */
export const UMBRAL_NOM037 = 40;

/** Alertas para actuar antes de incumplir. */
export function alertasSemana(semana, nombre = 'El trabajador') {
  const { regla } = semana;
  const extra = semana.extraDobles + semana.extraTriples;
  const alertas = [];
  if (semana.extraTriples > 0) {
    alertas.push({ nivel: 'critica', codigo: 'extra_triple', mensaje: `${nombre} rebasó ${regla.extraMaxSemanal} h extra: ${semana.extraTriples} h se pagan triples` });
  } else if (extra >= regla.extraMaxSemanal - 1 && extra > 0) {
    alertas.push({ nivel: 'alta', codigo: 'extra_cerca_maximo', mensaje: `${nombre} ya trae ${extra} h extra de ${regla.extraMaxSemanal} permitidas` });
  }
  if (semana.total >= regla.topeSemanal - 2 && semana.total <= regla.topeSemanal) {
    alertas.push({ nivel: 'media', codigo: 'cerca_tope', mensaje: `${nombre} lleva ${semana.total} de ${regla.topeSemanal} h esta semana` });
  }
  if (semana.diasDescansoTrabajados > 0) {
    alertas.push({ nivel: 'alta', codigo: 'trabajo_en_descanso', mensaje: `${nombre} trabajó ${semana.diasDescansoTrabajados === 1 ? 'en su día' : `${semana.diasDescansoTrabajados} de sus días`} de descanso: se paga doble además de su salario (LFT art. 73)` });
  }
  if (semana.festivosTrabajados > 0) {
    alertas.push({ nivel: 'alta', codigo: 'trabajo_en_festivo', mensaje: `${nombre} trabajó en ${semana.festivosTrabajados === 1 ? 'un día festivo' : `${semana.festivosTrabajados} días festivos`}: se paga doble además de su salario (LFT art. 75)` });
  }
  if (semana.faltasPorValidar > 0) {
    alertas.push({ nivel: 'media', codigo: 'faltas_por_validar', mensaje: `${nombre} tiene ${semana.faltasPorValidar === 1 ? 'un día' : `${semana.faltasPorValidar} días`} sin registro por validar: ¿falta, permiso, vacaciones o incapacidad?` });
  }
  if ((semana.diasDistintos ?? semana.dias) >= 7) {
    alertas.push({ nivel: 'alta', codigo: 'sin_descanso', mensaje: `${nombre} trabajó los 7 días de la semana: la ley pide al menos un día de descanso por cada seis trabajados (LFT art. 69)` });
  }
  if (semana.incompletas > 0) {
    alertas.push({ nivel: 'media', codigo: 'salida_faltante', mensaje: `${nombre} tiene ${semana.incompletas} jornada(s) sin salida registrada` });
  }
  return alertas;
}
