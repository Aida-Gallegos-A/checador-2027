// Constancia de Situación Fiscal (CSF) del SAT: saca los datos para facturar del texto del PDF.
// Solo texto: aquí no se abre ningún PDF (eso lo hace leerPdf.js en el navegador), así se puede probar en Node.

// Catálogo c_RegimenFiscal del SAT (CFDI 4.0). `busca`: cómo aparece el régimen en la constancia.
export const REGIMENES = [
  { clave: '601', nombre: 'General de Ley Personas Morales', busca: /general de ley personas morales/ },
  { clave: '603', nombre: 'Personas Morales con Fines no Lucrativos', busca: /fines no lucrativos/ },
  { clave: '605', nombre: 'Sueldos y Salarios e Ingresos Asimilados a Salarios', busca: /sueldos y salarios/ },
  { clave: '606', nombre: 'Arrendamiento', busca: /arrendamiento/ },
  { clave: '607', nombre: 'Régimen de Enajenación o Adquisición de Bienes', busca: /enajenacion o adquisicion de bienes/ },
  { clave: '608', nombre: 'Demás ingresos', busca: /demas ingresos/ },
  { clave: '610', nombre: 'Residentes en el Extranjero sin Establecimiento Permanente en México', busca: /residentes en el extranjero/ },
  { clave: '611', nombre: 'Ingresos por Dividendos (socios y accionistas)', busca: /dividendos/ },
  { clave: '612', nombre: 'Personas Físicas con Actividades Empresariales y Profesionales', busca: /actividades empresariales y profesionales/ },
  { clave: '614', nombre: 'Ingresos por intereses', busca: /ingresos por intereses/ },
  { clave: '615', nombre: 'Régimen de los ingresos por obtención de premios', busca: /obtencion de premios/ },
  { clave: '616', nombre: 'Sin obligaciones fiscales', busca: /sin obligaciones fiscales/ },
  { clave: '620', nombre: 'Sociedades Cooperativas de Producción que optan por diferir sus ingresos', busca: /cooperativas de produccion/ },
  { clave: '621', nombre: 'Incorporación Fiscal', busca: /incorporacion fiscal/ },
  { clave: '622', nombre: 'Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras', busca: /agricolas, ganaderas/ },
  { clave: '623', nombre: 'Opcional para Grupos de Sociedades', busca: /grupos de sociedades/ },
  { clave: '624', nombre: 'Coordinados', busca: /coordinados/ },
  { clave: '625', nombre: 'Actividades Empresariales con ingresos a través de Plataformas Tecnológicas', busca: /plataformas tecnologicas/ },
  { clave: '626', nombre: 'Régimen Simplificado de Confianza', busca: /simplificado de confianza/ },
];

export const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

// Etiquetas de la constancia (sin acentos). El valor de cada una llega hasta la siguiente etiqueta.
const ETIQUETAS = [
  'RFC:', 'CURP:', 'Nombre (s):', 'Primer Apellido:', 'Segundo Apellido:', 'Denominacion/Razon Social:', 'Regimen Capital:',
  'Nombre Comercial:', 'Fecha inicio de operaciones:', 'Estatus en el padron:', 'Fecha de ultimo cambio de estado:',
  'Datos del domicilio registrado', 'Codigo Postal:', 'Tipo de Vialidad:', 'Nombre de Vialidad:', 'Numero Exterior:',
  'Numero Interior:', 'Nombre de la Colonia:', 'Nombre de la Localidad:', 'Nombre del Municipio o Demarcacion Territorial:',
  'Nombre de la Entidad Federativa:', 'Entre Calle:', 'Y Calle:', 'Correo Electronico:', 'Tel. Fijo Lada:', 'Tel. Movil Lada:',
  'Numero:', 'Estado de la vialidad:', 'Actividades Economicas:', 'Regimenes:', 'Obligaciones:', 'Pagina [', 'Cadena Original Sello:',
  'Sello Digital:', 'Datos de Identificacion del Contribuyente', 'Datos de Ubicacion',
];

// Quita acentos para comparar, pero conserva la Ñ (va en RFC y nombres).
function sinAcentos(texto) {
  return texto.normalize('NFD').replace(/([nN])̃/g, '$1\u0000').replace(/[̀-ͯ]/g, '').replace(/\u0000/g, '̃').normalize('NFC');
}

function valores(texto) {
  const bajo = texto.toLowerCase();
  const posiciones = [];
  for (const etiqueta of ETIQUETAS) {
    const e = etiqueta.toLowerCase();
    for (let i = bajo.indexOf(e); i !== -1; i = bajo.indexOf(e, i + 1)) posiciones.push({ etiqueta, inicio: i, fin: i + e.length });
  }
  posiciones.sort((a, b) => a.inicio - b.inicio);
  const dato = {};
  posiciones.forEach((p, n) => {
    if (dato[p.etiqueta] !== undefined) return; // la primera aparición manda
    const hasta = posiciones.slice(n + 1).find((q) => q.inicio >= p.fin)?.inicio ?? texto.length;
    dato[p.etiqueta] = texto.slice(p.fin, hasta).trim();
  });
  return dato;
}

const unir = (...partes) => partes.map((x) => x?.trim()).filter(Boolean).join(' ');

/**
 * Lee el texto de una CSF. Devuelve null si no parece una constancia.
 * { rfc, nombre, regimen_capital, regimenes: [clave], codigo_postal, domicilio, estatus, id_cif, persona: 'moral'|'fisica' }
 */
export function leerTextoCsf(textoPdf) {
  const texto = sinAcentos(String(textoPdf)).replace(/\s+/g, ' ');
  const v = valores(texto);
  const rfc = (v['RFC:']?.match(/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}/i)?.[0]
    ?? texto.match(/\b[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}\b/)?.[0])?.toUpperCase();
  if (!rfc || !/situacion fiscal|identificacion fiscal|datos de identificacion del contribuyente/i.test(texto)) return null;

  const moral = rfc.length === 12;
  const nombre = moral ? v['Denominacion/Razon Social:'] : unir(v['Nombre (s):'], v['Primer Apellido:'], v['Segundo Apellido:']);

  const cp = v['Codigo Postal:']?.match(/\d{5}/)?.[0] ?? null;
  const exterior = v['Numero Exterior:'];
  const interior = v['Numero Interior:'];
  const calle = unir(v['Tipo de Vialidad:'], v['Nombre de Vialidad:'], exterior, interior && `INT. ${interior}`);
  const colonia = v['Nombre de la Colonia:'] && `COL. ${v['Nombre de la Colonia:']}`;
  const domicilio = [calle, colonia, v['Nombre de la Localidad:'], v['Nombre del Municipio o Demarcacion Territorial:'],
    v['Nombre de la Entidad Federativa:'], cp && `C.P. ${cp}`].map((x) => x?.trim()).filter(Boolean)
    .filter((x, i, l) => l.indexOf(x) === i).join(', ');

  // Regímenes: en su sección; si la constancia no la separa, en todo el texto.
  const seccion = (v['Regimenes:'] ?? texto).toLowerCase();
  const regimenes = REGIMENES
    .map((r) => ({ clave: r.clave, en: seccion.search(r.busca) }))
    .filter((r) => r.en !== -1)
    .sort((a, b) => a.en - b.en)
    .map((r) => r.clave);

  return {
    rfc,
    persona: moral ? 'moral' : 'fisica',
    nombre: nombre || null,
    regimen_capital: moral ? (v['Regimen Capital:'] || null) : null,
    regimenes,
    codigo_postal: cp,
    domicilio: domicilio || null,
    estatus: v['Estatus en el padron:']?.split(' ')[0] || null,
    id_cif: texto.match(/idCIF:?\s*(\d{6,})/i)?.[1] ?? null,
  };
}
