// Reglas de incidencias: tipos, días festivos (LFT art. 74), vacaciones por antigüedad (LFT art. 76) y días hábiles.
// Solo cálculo puro: lo que se guarda vive en la bitácora (notas «incidencia», «incidencia_cancelada», «vacaciones_ajuste»).
import { diaDeSemana, diasDescanso, sumarDias } from './jornada.js';

/**
 * Catálogo de incidencias que RH puede registrar (lineamientos de la STPS). `pagado`: si ese día se paga;
 * `falta`: si cuenta como falta para nómina; `pideNota`: la descripción es obligatoria.
 * El olvido de registro y la corrección de un registro no van aquí: son correcciones (CATEGORIAS_CORRECCION).
 */
export const TIPOS_INCIDENCIA = {
  falta_injustificada: { nombre: 'Falta injustificada', pagado: false, falta: true },
  falta_justificada: { nombre: 'Falta justificada (con goce)', pagado: true, falta: false },
  permiso_con_goce: { nombre: 'Permiso con goce de sueldo', pagado: true, falta: false },
  permiso_sin_goce: { nombre: 'Permiso sin goce de sueldo', pagado: false, falta: false },
  vacaciones: { nombre: 'Vacaciones', pagado: true, falta: false },
  incapacidad: { nombre: 'Incapacidad (IMSS)', pagado: false, falta: false },
  comision: { nombre: 'Comisión de trabajo', pagado: true, falta: false, pideNota: 'Describe la comisión: a dónde fue o qué fue a hacer' },
  falla_tecnica: { nombre: 'Falla técnica del sistema de registro', pagado: true, falta: false, pideNota: 'Describe la falla: qué no funcionó y desde cuándo' },
};

/**
 * Tipos de incapacidad. De una incapacidad solo se guardan fechas, tipo y folio: nunca diagnóstico ni padecimiento.
 */
export const TIPOS_INCAPACIDAD = {
  enfermedad_general: 'Enfermedad general',
  riesgo_trabajo: 'Riesgo de trabajo',
  maternidad: 'Maternidad',
};

/** Folio del certificado de incapacidad: letras, números y guiones (4 a 20). null si viene vacío, undefined si no es válido. */
export function normalizarFolio(x) {
  if (x === undefined || x === null || String(x).trim() === '') return null;
  const f = String(x).toUpperCase().replace(/\s+/g, '');
  return /^[A-Z0-9-]{4,20}$/.test(f) ? f : undefined;
}

/** Categorías de una solicitud de corrección: el olvido y la corrección del catálogo, y la falla técnica. */
export const CATEGORIAS_CORRECCION = {
  olvido: 'Olvido de registro',
  correccion: 'Corrección de un registro',
  falla_tecnica: 'Falla técnica',
};

/** Motivo de la lista de la tablet y Mi checador que ya dice que fue una falla técnica. */
const MOTIVO_FALLA = 'La tablet estaba lenta o sin conexión';

/**
 * Categoría de una corrección. Si no la indicaron (o es de antes de existir): falla técnica si el motivo elegido lo
 * dice; si reemplaza un registro, corrección; si no, olvido (no había registro).
 */
export function categoriaCorreccion({ categoria, reemplaza, motivo } = {}) {
  if (CATEGORIAS_CORRECCION[categoria]) return categoria;
  if (typeof motivo === 'string' && motivo.startsWith(MOTIVO_FALLA)) return 'falla_tecnica';
  return reemplaza ? 'correccion' : 'olvido';
}

// ---------- Días festivos obligatorios (LFT art. 74) ----------

/** Día del mes del n-ésimo lunes (n = 1, 3…) de un mes (1 = enero). */
function enesimoLunes(anio, mes, n) {
  const primero = new Date(Date.UTC(anio, mes - 1, 1)).getUTCDay();
  const primerLunes = 1 + ((8 - primero) % 7);
  return primerLunes + 7 * (n - 1);
}
const f = (anio, mes, dia) => `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;

/**
 * Festivos de un año: Map fecha → nombre. No incluye los días de elecciones (fracc. IX): dependen de cada estado
 * y año, y RH los puede registrar como permiso con goce.
 */
export function festivosDelAnio(anio) {
  const m = new Map([
    [f(anio, 1, 1), 'Año Nuevo'],
    [f(anio, 2, enesimoLunes(anio, 2, 1)), 'Día de la Constitución'],
    [f(anio, 3, enesimoLunes(anio, 3, 3)), 'Natalicio de Benito Juárez'],
    [f(anio, 5, 1), 'Día del Trabajo'],
    [f(anio, 9, 16), 'Día de la Independencia'],
    [f(anio, 11, enesimoLunes(anio, 11, 3)), 'Día de la Revolución'],
    [f(anio, 12, 25), 'Navidad'],
  ]);
  // Cada seis años, el 1 de octubre: transmisión del Poder Ejecutivo Federal (2024, 2030…).
  if ((anio - 2024) % 6 === 0) m.set(f(anio, 10, 1), 'Transmisión del Poder Ejecutivo Federal');
  return m;
}

/** Nombre del festivo de una fecha "AAAA-MM-DD", o null. */
export const festivo = (fecha) => festivosDelAnio(Number(fecha.slice(0, 4))).get(fecha) ?? null;

// ---------- Días hábiles de un empleado ----------

/**
 * ¿Le toca trabajar ese día? No si es su descanso ni festivo. Sin días de descanso fijos se toma el domingo
 * (LFT art. 69: «procurará que el día de descanso semanal sea el domingo»).
 */
export function diaHabil(fecha, textoDescanso) {
  if (festivo(fecha)) return false;
  const descanso = diasDescanso(textoDescanso) ?? new Set([0]);
  return !descanso.has(diaDeSemana(fecha));
}

/** Fechas hábiles entre dos fechas (incluidas). */
export function fechasHabiles(desde, hasta, textoDescanso) {
  const r = [];
  for (let d = desde; d <= hasta; d = sumarDias(d, 1)) if (diaHabil(d, textoDescanso)) r.push(d);
  return r;
}

// ---------- Vacaciones (LFT art. 76, reforma 2023) ----------

/** Días de vacaciones que corresponden al cumplir n años de servicio. */
export function diasPorAnio(n) {
  if (n < 1) return 0;
  if (n <= 5) return 10 + 2 * n; // 12, 14, 16, 18, 20
  return 22 + 2 * Math.floor((n - 6) / 5); // 6-10: 22, 11-15: 24, 16-20: 26…
}

/** Años de servicio cumplidos a una fecha. */
export function aniosCumplidos(ingreso, fecha) {
  if (!ingreso || fecha < ingreso) return 0;
  const [ai, mi, di] = ingreso.split('-').map(Number);
  const [af, mf, df] = fecha.split('-').map(Number);
  return af - ai - (mf < mi || (mf === mi && df < di) ? 1 : 0);
}

/** Fecha en que cumple n años (el 29 de febrero se toma como 28 en años no bisiestos). */
export function aniversario(ingreso, n) {
  const [a, m, d] = ingreso.split('-').map(Number);
  const anio = a + n;
  const ultimo = new Date(Date.UTC(anio, m, 0)).getUTCDate();
  return f(anio, m, Math.min(d, ultimo));
}

/** Días ganados por todos los años cumplidos. */
export function diasGanados(ingreso, fecha) {
  let total = 0;
  for (let n = 1; n <= aniosCumplidos(ingreso, fecha); n++) total += diasPorAnio(n);
  return total;
}

/**
 * Días hábiles (lunes a viernes, sin festivos) que pasaron después de `desde` y hasta `hasta`, incluida.
 * Para medir cuánto lleva una aclaración sin respuesta.
 */
export function diasHabilesEntre(desde, hasta) {
  let n = 0;
  for (let d = sumarDias(desde, 1); d <= hasta; d = sumarDias(d, 1)) {
    const dow = diaDeSemana(d);
    if (dow !== 0 && dow !== 6 && !festivo(d)) n++;
  }
  return n;
}
