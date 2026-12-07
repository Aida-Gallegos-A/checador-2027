// Datos para facturar a la empresa cliente (CFDI 4.0): RFC, régimen fiscal y código postal del domicilio fiscal.

// Claves del catálogo c_RegimenFiscal del SAT (los nombres están en web/src/csf.js).
export const REGIMENES_FISCALES = ['601', '603', '605', '606', '607', '608', '610', '611', '612', '614', '615', '616',
  '620', '621', '622', '623', '624', '625', '626'];
export const RFC_VALIDO = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

const limpio = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Lee del cuerpo los datos fiscales; los que no vienen se quedan como en `previo`.
 * Devuelve { error } o { datos: { rfc, regimen_fiscal, codigo_postal, regimen_capital, correo_facturacion } }.
 * obligatorios: exige RFC, régimen y C.P. (alta de empresa).
 */
export function leerFiscales(b, previo = {}, { obligatorios = false } = {}) {
  const tomar = (k, f = (x) => x) => (b[k] !== undefined ? f(limpio(b[k])) : previo[k] ?? null);
  const datos = {
    rfc: tomar('rfc', (v) => v?.toUpperCase().replace(/\s+/g, '') ?? null),
    regimen_fiscal: tomar('regimen_fiscal'),
    codigo_postal: tomar('codigo_postal'),
    regimen_capital: tomar('regimen_capital', (v) => v?.toUpperCase() ?? null),
    correo_facturacion: tomar('correo_facturacion', (v) => v?.toLowerCase() ?? null),
  };
  if (obligatorios) {
    if (!datos.rfc) return { error: 'El RFC es obligatorio: sin él no se le puede facturar' };
    if (!datos.regimen_fiscal) return { error: 'Elige el régimen fiscal (viene en la Constancia de Situación Fiscal)' };
    if (!datos.codigo_postal) return { error: 'Escribe el código postal del domicilio fiscal' };
  }
  if (datos.rfc && !RFC_VALIDO.test(datos.rfc)) return { error: 'RFC inválido: son 12 caracteres para persona moral o 13 para persona física' };
  if (datos.regimen_fiscal && !REGIMENES_FISCALES.includes(datos.regimen_fiscal)) return { error: 'Régimen fiscal inválido' };
  if (datos.codigo_postal && !/^\d{5}$/.test(datos.codigo_postal)) return { error: 'El código postal son 5 dígitos' };
  if (datos.correo_facturacion && !/^\S+@\S+\.\S+$/.test(datos.correo_facturacion)) return { error: 'Correo para facturas inválido' };
  if (datos.rfc?.length === 13) datos.regimen_capital = null; // persona física: no tiene régimen de capital
  return { datos };
}

/** Nombre legal completo para documentos: «TALLER RUIZ, SOCIEDAD ANONIMA DE CAPITAL VARIABLE». */
export const nombreLegal = (empresa) => (empresa.regimen_capital ? `${empresa.nombre}, ${empresa.regimen_capital}` : empresa.nombre);
