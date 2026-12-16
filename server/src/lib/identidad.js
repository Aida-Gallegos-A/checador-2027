// Datos de identificación que pide la STPS para el registro electrónico de jornada (lineamientos del DOF, 16-dic-2026):
// CURP del trabajador y registro patronal IMSS de la empresa o de cada centro de trabajo.

// Claves de entidad federativa de la CURP (RENAPO). NE = nacido en el extranjero.
const ENTIDADES = new Set([
  'AS', 'BC', 'BS', 'CC', 'CL', 'CM', 'CS', 'CH', 'DF', 'DG', 'GT', 'GR', 'HG', 'JC', 'MC', 'MN', 'MS', 'NT',
  'NL', 'OC', 'PL', 'QT', 'QR', 'SP', 'SL', 'SR', 'TC', 'TS', 'TL', 'VZ', 'YN', 'ZS', 'NE',
]);
const DICCIONARIO = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';
// 4 letras, fecha AAMMDD, sexo (H, M o X), entidad, 3 consonantes internas, diferenciador de siglo y dígito verificador.
const FORMATO_CURP = /^[A-ZÑ]{4}\d{6}[HMX][A-Z]{2}[B-DF-HJ-NP-TV-ZÑ]{3}[A-Z0-9]\d$/;

/** Dígito verificador de los primeros 17 caracteres (algoritmo de RENAPO). */
export function digitoCurp(curp17) {
  let suma = 0;
  for (let i = 0; i < 17; i++) suma += DICCIONARIO.indexOf(curp17[i]) * (18 - i);
  return (10 - (suma % 10)) % 10;
}

/** Mayúsculas y sin espacios ni guiones. null si viene vacía. */
export function normalizarCurp(v) {
  const t = String(v ?? '').toUpperCase().replace(/[\s-]+/g, '');
  return t || null;
}

/** null si la CURP es válida; si no, el motivo en palabras sencillas. */
export function errorCurp(curp) {
  if (curp.length !== 18) return 'La CURP tiene 18 caracteres';
  if (!FORMATO_CURP.test(curp)) return 'La CURP no tiene el formato correcto: revísala contra su constancia de CURP';
  const mes = Number(curp.slice(6, 8));
  const dia = Number(curp.slice(8, 10));
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return 'La fecha de nacimiento dentro de la CURP no es válida';
  if (!ENTIDADES.has(curp.slice(11, 13))) return 'La entidad de nacimiento dentro de la CURP no es válida';
  if (digitoCurp(curp) !== Number(curp[17])) return 'El último dígito de la CURP no corresponde: revisa que esté bien escrita';
  return null;
}

/**
 * Registro patronal IMSS: 11 caracteres, una letra o número seguido de 10 dígitos (se aceptan espacios y guiones).
 * Devuelve null si viene vacío, undefined si no es válido.
 */
export function normalizarRegistroPatronal(v) {
  const t = String(v ?? '').toUpperCase().replace(/[\s-]+/g, '');
  if (!t) return null;
  return /^[A-Z0-9]\d{10}$/.test(t) ? t : undefined;
}

export const ERROR_REGISTRO_PATRONAL = 'Registro patronal inválido: son 11 caracteres, una letra o número y 10 dígitos (por ejemplo Y5412345109)';
