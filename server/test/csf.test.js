// Lectura de la Constancia de Situación Fiscal: se arma un PDF con el formato del SAT (datos inventados)
// y se pasa por pdf.js, igual que en el navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { leerTextoCsf } from '../../web/src/csf.js';
import { leerFiscales, nombreLegal } from '../src/lib/fiscal.js';

function pdfDe(lineas) {
  return new Promise((ok) => {
    const doc = new PDFDocument({ size: 'LETTER' });
    const partes = [];
    doc.on('data', (p) => partes.push(p));
    doc.on('end', () => ok(new Uint8Array(Buffer.concat(partes))));
    doc.fontSize(9);
    for (const l of lineas) doc.text(l);
    doc.end();
  });
}

async function textoDePdf(datos) {
  const pdf = await getDocument({ data: datos, useSystemFonts: false, disableFontFace: true }).promise;
  const partes = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    partes.push(items.map((i) => i.str + (i.hasEOL ? '\n' : ' ')).join(''));
  }
  return partes.join('\n');
}

const MORAL = [
  'CÉDULA DE IDENTIFICACIÓN FISCAL',
  'TRT150101AB3',
  'Registro Federal de Contribuyentes',
  'TALLER RUIZ Y ASOCIADOS',
  'Nombre, denominación o razón social',
  'idCIF: 15010123456',
  'VALIDA TU INFORMACIÓN FISCAL',
  'CONSTANCIA DE SITUACIÓN FISCAL',
  'Lugar y Fecha de Emisión',
  'CUAUHTEMOC , CIUDAD DE MEXICO A 05 DE DICIEMBRE DE 2026',
  'Datos de Identificación del Contribuyente:',
  'RFC: TRT150101AB3',
  'Denominación/Razón Social: TALLER RUIZ Y ASOCIADOS',
  'Régimen Capital: SOCIEDAD ANONIMA DE CAPITAL VARIABLE',
  'Nombre Comercial: TALLER RUIZ',
  'Fecha inicio de operaciones: 01 DE ENERO DE 2015',
  'Estatus en el padrón: ACTIVO',
  'Fecha de último cambio de estado: 01 DE ENERO DE 2015',
  'Datos del domicilio registrado',
  'Código Postal:06600 Tipo de Vialidad: CALLE',
  'Nombre de Vialidad: LONDRES Número Exterior: 45',
  'Número Interior: 3 Nombre de la Colonia: JUAREZ',
  'Nombre de la Localidad: Nombre del Municipio o Demarcación Territorial: CUAUHTEMOC',
  'Nombre de la Entidad Federativa: CIUDAD DE MEXICO Entre Calle: HAMBURGO',
  'Y Calle: LIVERPOOL',
  'Actividades Económicas:',
  'Orden Actividad Económica Porcentaje Fecha Inicio Fecha Fin',
  '1 Reparación mecánica en general de automóviles y camiones 100 01/01/2015',
  'Regímenes:',
  'Régimen Fecha Inicio Fecha Fin',
  'Régimen General de Ley Personas Morales 01/01/2015',
  'Obligaciones:',
  'Descripción de la Obligación Descripción Vencimiento Fecha Inicio Fecha Fin',
  'Página [1] de [2]',
];

test('CSF de persona moral: RFC, nombre, régimen, C.P. y domicilio', async () => {
  const d = leerTextoCsf(await textoDePdf(await pdfDe(MORAL)));
  assert.equal(d.rfc, 'TRT150101AB3');
  assert.equal(d.persona, 'moral');
  assert.equal(d.nombre, 'TALLER RUIZ Y ASOCIADOS');
  assert.equal(d.regimen_capital, 'SOCIEDAD ANONIMA DE CAPITAL VARIABLE');
  assert.deepEqual(d.regimenes, ['601']);
  assert.equal(d.codigo_postal, '06600');
  assert.equal(d.domicilio, 'CALLE LONDRES 45 INT. 3, COL. JUAREZ, CUAUHTEMOC, CIUDAD DE MEXICO, C.P. 06600');
  assert.equal(d.estatus, 'ACTIVO');
  assert.equal(d.id_cif, '15010123456');
});

test('CSF de persona física con dos regímenes y Ñ en el nombre', () => {
  const texto = [
    'CONSTANCIA DE SITUACIÓN FISCAL', 'Datos de Identificación del Contribuyente:',
    'RFC: PEÑA800101AB1', 'CURP: PEXA800101HDFXXX09', 'Nombre (s): JOSÉ', 'Primer Apellido: PEÑA', 'Segundo Apellido: NUÑEZ',
    'Fecha inicio de operaciones: 01 DE MARZO DE 2010', 'Estatus en el padrón: ACTIVO',
    'Datos del domicilio registrado', 'Código Postal: 44100 Tipo de Vialidad: AVENIDA (AV.) Nombre de Vialidad: JUAREZ Número Exterior: 100',
    'Número Interior: Nombre de la Colonia: CENTRO Nombre de la Localidad: GUADALAJARA',
    'Nombre del Municipio o Demarcación Territorial: GUADALAJARA Nombre de la Entidad Federativa: JALISCO Entre Calle: Y Calle:',
    'Regímenes:', 'Régimen Fecha Inicio Fecha Fin',
    'Régimen Simplificado de Confianza 01/01/2022', 'Régimen de Sueldos y Salarios e Ingresos Asimilados a Salarios 01/03/2010',
    'Obligaciones:',
  ].join('\n');
  const d = leerTextoCsf(texto);
  assert.equal(d.rfc, 'PEÑA800101AB1');
  assert.equal(d.persona, 'fisica');
  assert.equal(d.nombre, 'JOSE PEÑA NUÑEZ');
  assert.equal(d.regimen_capital, null);
  assert.deepEqual(d.regimenes, ['626', '605']);
  assert.equal(d.domicilio, 'AVENIDA (AV.) JUAREZ 100, COL. CENTRO, GUADALAJARA, JALISCO, C.P. 44100');
});

test('un PDF que no es constancia no se lee', () => {
  assert.equal(leerTextoCsf('Factura 123 · Total $500.00'), null);
});

test('datos fiscales: obligatorios en el alta y validados', () => {
  assert.match(leerFiscales({}, {}, { obligatorios: true }).error, /RFC es obligatorio/);
  assert.match(leerFiscales({ rfc: 'TRT150101AB3' }, {}, { obligatorios: true }).error, /régimen fiscal/);
  assert.match(leerFiscales({ rfc: 'XX1', regimen_fiscal: '601', codigo_postal: '06600' }).error, /RFC inválido/);
  assert.match(leerFiscales({ rfc: 'TRT150101AB3', regimen_fiscal: '999', codigo_postal: '06600' }).error, /Régimen/);
  assert.match(leerFiscales({ rfc: 'TRT150101AB3', regimen_fiscal: '601', codigo_postal: '6600' }).error, /5 dígitos/);
  const { datos } = leerFiscales({ rfc: ' trt150101ab3 ', regimen_fiscal: '601', codigo_postal: '06600', regimen_capital: 'sa de cv' }, {}, { obligatorios: true });
  assert.equal(datos.rfc, 'TRT150101AB3');
  assert.equal(nombreLegal({ nombre: 'TALLER RUIZ', ...datos }), 'TALLER RUIZ, SA DE CV');
  // Persona física: no lleva régimen de capital.
  assert.equal(leerFiscales({ rfc: 'PEÑA800101AB1', regimen_capital: 'X' }).datos.regimen_capital, null);
});
