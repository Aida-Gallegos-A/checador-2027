// Genera assets/checklist-registro-jornada-2027.pdf (el que se descarga desde el sitio).
// Uso, desde la raíz del proyecto:  node sitio/tools/checklist.mjs
import { createRequire } from 'node:module';
import { createWriteStream } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../server/package.json', import.meta.url));
const PDFDocument = require('pdfkit');
const SALIDA = fileURLToPath(new URL('../assets/checklist-registro-jornada-2027.pdf', import.meta.url));

const VERDE = '#123d33';
const ACENTO = '#15805c';
const ORO = '#b08a3e';
const TENUE = '#5d6964';

const SECCIONES = [
  ['Tu registro de jornada', [
    'Registras la entrada y la salida de cada trabajador, todos los días, en un medio electrónico (no en papel ni en una hoja de cálculo que cualquiera puede editar).',
    'El registro identifica a la persona que checa (PIN, foto o algo similar), no solo la hora.',
    'Las correcciones dejan rastro: quién la hizo, cuándo y por qué. El registro original no se borra.',
    'Incluyes a quien trabaja en home office, en campo o en turnos especiales.',
    'Queda registrada la comida o el descanso dentro de la jornada, cuando aplica.',
  ]],
  ['Documentos', [
    'Cada trabajador firmó un convenio o política de registro electrónico de jornada.',
    'Tienes aviso de privacidad para los datos que recabas al registrar (fotos, ubicación).',
    'Los contratos dicen el horario y el tipo de jornada (diurna, nocturna o mixta).',
    'Tu reglamento interior explica cómo se registran retardos, permisos y faltas.',
  ]],
  ['Horas y pago', [
    'Conoces tu tope semanal: 46 horas en 2027, 44 en 2028, 42 en 2029 y 40 en 2030, sin reducir salario.',
    'Separas horas ordinarias, extra dobles y extra triples con las reglas de cada año.',
    'Identificas los días de descanso y festivos trabajados, que se pagan aparte.',
    'Tu prenómina sale del registro de jornada, no de una lista aparte.',
  ]],
  ['Si llega una inspección o una demanda', [
    'Puedes sacar en minutos el registro de cualquier trabajador y periodo.',
    'Conservas los registros del último año y hasta un año después de que termine la relación laboral (art. 804 LFT).',
    'El trabajador confirmó sus horas (por ejemplo, con una firma semanal).',
    'Tienes evidencia de cómo se registró cada checada: foto, ubicación o dispositivo.',
  ]],
];

const doc = new PDFDocument({ size: 'LETTER', margins: { top: 54, bottom: 54, left: 60, right: 60 }, info: { Title: '¿Tu empresa está lista para el registro de jornada 2027?', Author: 'Codiwork · Pragassi' } });
doc.pipe(createWriteStream(SALIDA));
const ancho = doc.page.width - 120;

// Encabezado
doc.rect(0, 0, doc.page.width, 170).fill(VERDE);
doc.fillColor('#3dbb8b').font('Helvetica-Bold').fontSize(9).text('CHECKLIST · REFORMA A LA LEY FEDERAL DEL TRABAJO', 60, 50, { characterSpacing: 1.5 });
doc.rect(60, 68, 50, 3).fill(ORO);
doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(22).text('¿Tu empresa está lista para el registro de jornada 2027?', 60, 82, { width: ancho });
doc.fillColor('#d6e3de').font('Helvetica').fontSize(10.5)
  .text('Desde el 1 de enero de 2027 todo patrón debe llevar un registro electrónico de la jornada (art. 132, fr. XXXIV). Marca lo que ya tienes: cada casilla vacía es un pendiente.', 60, 140 - 4, { width: ancho });
doc.y = 200;

let n = 0;
for (const [titulo, puntos] of SECCIONES) {
  if (doc.y > doc.page.height - 200) doc.addPage();
  doc.moveDown(0.6);
  doc.fillColor(ORO).font('Helvetica-Bold').fontSize(9).text(String(SECCIONES.findIndex((s) => s[0] === titulo) + 1).padStart(2, '0'), 60);
  doc.fillColor(VERDE).font('Helvetica-Bold').fontSize(15).text(titulo, 60);
  doc.moveDown(0.5);
  for (const p of puntos) {
    n += 1;
    const alto = doc.font('Helvetica').fontSize(10.5).heightOfString(p, { width: ancho - 30 });
    if (doc.y + alto > doc.page.height - 70) doc.addPage();
    const y = doc.y;
    doc.lineWidth(1.2).roundedRect(60, y + 1, 12, 12, 2).stroke(ACENTO);
    doc.fillColor('#18211e').text(p, 90, y, { width: ancho - 30 });
    doc.moveDown(0.55);
  }
}

// Cierre
if (doc.y > doc.page.height - 190) doc.addPage();
doc.moveDown(1);
const y = doc.y;
doc.roundedRect(60, y, ancho, 96, 8).fill('#e3f1ea');
doc.fillColor(VERDE).font('Helvetica-Bold').fontSize(12.5).text(`¿Te faltó alguno de estos ${n} puntos? Codiwork te ayuda con casi todos.`, 78, y + 16, { width: ancho - 36 });
doc.fillColor('#18211e').font('Helvetica').fontSize(10)
  .text('Checadas en tablet o celular que nadie puede alterar, confirmación semanal del trabajador, expediente en PDF, convenio y aviso de privacidad, topes de horas por año y prenómina en Excel para tu contador. Prueba 14 días con tu propio personal.', 78, doc.y + 6, { width: ancho - 36 });
doc.fillColor(ACENTO).font('Helvetica-Bold').text('Escríbenos: soporte@pragassi.com', 78, doc.y + 6);

doc.page.margins.bottom = 0; // el pie va debajo del margen sin abrir otra página
doc.fillColor(TENUE).font('Helvetica').fontSize(8)
  .text('Este checklist es una guía general y no sustituye la asesoría legal. Codiwork es un producto de Pragassi Consultoría en Recursos Humanos y Capacitación Empresarial S.C.', 60, doc.page.height - 48, { width: ancho, align: 'center' });

doc.end();
console.log('Checklist generado:', SALIDA);
