// Lectura de la plantilla de empleados (Excel o CSV) y generación de archivos para descargar.
import readXlsxFile from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';

const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Encabezados aceptados para cada campo (ya normalizados: sin acentos, minúsculas).
const ENCABEZADOS = {
  numero: ['numero', 'no', 'num', 'numero de empleado', 'no de empleado', 'no empleado', 'num empleado', 'clave', 'clave empleado', 'id', 'nomina', 'numero nomina'],
  nombre: ['nombre', 'nombre completo', 'empleado', 'trabajador', 'colaborador'],
  curp: ['curp', 'clave unica', 'clave unica de registro de poblacion'],
  puesto: ['puesto', 'cargo', 'area', 'posicion'],
  telefono: ['telefono', 'celular', 'whatsapp', 'tel', 'movil', 'telefono whatsapp', 'telefono celular'],
  modalidad: ['modalidad', 'tipo', 'esquema', 'modalidad de trabajo', 'tipo de trabajo'],
  jornada: ['jornada', 'tipo de jornada', 'turno'],
  pin: ['pin', 'nip', 'clave kiosco', 'pin kiosco'],
  hora_entrada: ['hora de entrada', 'hora entrada', 'entrada', 'horario', 'horario de entrada'],
};

function campoDe(encabezado) {
  const n = normal(encabezado);
  if (!n) return null;
  for (const [campo, opciones] of Object.entries(ENCABEZADOS)) if (opciones.includes(n)) return campo;
  // Tolerante: "Nombre del empleado", "Teléfono celular", etc.
  for (const [campo, opciones] of Object.entries(ENCABEZADOS)) if (opciones.some((o) => o.length > 3 && n.startsWith(o))) return campo;
  return null;
}

/** Celda → texto. Las fechas o números raros se convierten a texto tal cual. */
// Excel guarda una hora sola (8:00) como fecha del 30/12/1899: se convierte a "08:00".
const celda = (v) => (v === null || v === undefined ? ''
  : v instanceof Date ? (v.getUTCFullYear() < 1901 ? v.toISOString().slice(11, 16) : v.toISOString().slice(0, 10))
    : String(v).trim());

/**
 * Lee un archivo .xlsx o .csv y devuelve las filas con los campos reconocidos.
 * Busca la fila de encabezados en las primeras 10 (por si el archivo trae un título arriba).
 */
export async function leerArchivoEmpleados(archivo) {
  const nombre = archivo.name.toLowerCase();
  let filas;
  if (nombre.endsWith('.csv') || nombre.endsWith('.txt')) {
    filas = parsearCsv(await archivo.text());
  } else if (nombre.endsWith('.xlsx')) {
    const hojas = await readXlsxFile(archivo);
    const hoja = hojas.find((h) => normal(h.sheet) === 'empleados') ?? hojas[0];
    filas = hoja?.data ?? [];
  } else if (nombre.endsWith('.xls')) {
    throw new Error('Ese es el formato viejo de Excel (.xls). Ábrelo en Excel y guárdalo como .xlsx o .csv.');
  } else {
    throw new Error('Sube un archivo .xlsx o .csv');
  }

  let inicio = -1;
  let mapa = null;
  for (let i = 0; i < Math.min(filas.length, 10); i++) {
    const m = (filas[i] ?? []).map(campoDe);
    if (m.includes('numero') && m.includes('nombre')) { inicio = i; mapa = m; break; }
  }
  if (inicio < 0) {
    throw new Error('No encontramos las columnas "Número" y "Nombre". Usa la plantilla o revisa que los encabezados estén en la primera fila.');
  }

  const columnas = [...new Set(mapa.filter(Boolean))];
  const datos = [];
  for (let i = inicio + 1; i < filas.length; i++) {
    const fila = filas[i] ?? [];
    if (fila.every((c) => celda(c) === '')) continue; // renglones vacíos
    const obj = { fila: i + 1 };
    mapa.forEach((campo, j) => { if (campo && obj[campo] === undefined) obj[campo] = celda(fila[j]); });
    datos.push(obj);
  }
  return { filas: datos, columnas };
}

/** CSV con comillas; detecta coma o punto y coma (Excel en español suele usar ;). */
export function parsearCsv(texto) {
  texto = texto.replace(/^﻿/, '');
  const primera = texto.split(/\r?\n/, 1)[0] ?? '';
  const sep = (primera.match(/;/g)?.length ?? 0) > (primera.match(/,/g)?.length ?? 0) ? ';' : ',';
  const filas = [];
  let fila = [];
  let campo = '';
  let comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') comillas = false;
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === sep) { fila.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo); filas.push(fila); fila = []; campo = '';
    } else campo += c;
  }
  if (campo !== '' || fila.length) { fila.push(campo); filas.push(fila); }
  return filas;
}

// ---------- Descargas ----------

const titulo = (value) => ({ value, fontWeight: 'bold', backgroundColor: '#123D33', textColor: '#FFFFFF' });
// Formato "@" = texto en Excel: así "005" no se convierte en 5 al escribirlo.
const txt = (value) => ({ value: value ?? '', type: String, format: '@' });

export async function descargarPlantilla() {
  const encabezados = ['Número', 'Nombre', 'CURP', 'Puesto', 'Teléfono', 'Modalidad', 'Jornada', 'PIN', 'Hora de entrada'];
  // CURP ficticias, solo para mostrar el formato.
  const ejemplos = [
    ['005', 'Laura Méndez Ruiz', 'MERL900101MDFNZR07', 'Guardia', '55 1234 5678', 'Campo', 'Diurna', '', ''],
    ['006', 'Carlos Ortiz Peña', 'OIPC850315HJCRXR02', 'Almacenista', '5598765432', 'Presencial', 'Nocturna', '', '22:00'],
    ['007', 'Sofía Herrera Gil', 'HEGS920720MNLRLF04', 'Analista', '+52 33 1111 2222', 'Home office', 'Diurna', '', '09:00'],
  ];
  const instrucciones = [
    [titulo('Cómo llenar la plantilla')],
    ['1. Una fila por trabajador, en la hoja "Empleados". Borra las filas de ejemplo.'],
    ['2. Obligatorios: Número, Nombre, CURP, Puesto y Modalidad. La CURP y el puesto los piden los lineamientos de la STPS para el registro electrónico de jornada. Si el trabajador ya existe, puedes dejarlos vacíos y no se tocan.'],
    ['3. Modalidad: Presencial (oficina, planta, tienda), Campo (guardias, choferes, técnicos), Home office, o Híbrido (unos días en oficina y otros a distancia, sin días fijos).'],
    ['4. Jornada: Diurna (8 h), Nocturna (7 h) o Mixta (7.5 h). Si la dejas vacía se toma Diurna.'],
    ['5. Teléfono: celular a 10 dígitos. Opcional.'],
    ['6. PIN: 4 dígitos para el kiosco. Déjalo vacío y el sistema genera uno distinto para cada quien.'],
    ['7. Si un número de empleado ya existe, se actualizan sus datos (su PIN no cambia).'],
    ['8. Para que no se pierdan los ceros a la izquierda (005), las columnas Número y PIN de esta plantilla ya son de texto.'],
    ['9. Hora de entrada: a qué hora entra (por ejemplo 08:00 o 22:00). Con ella se marcan los retardos según la tolerancia de tu empresa. Déjala vacía si no tiene horario fijo.'],
  ];
  await writeXlsxFile([
    {
      sheet: 'Empleados',
      data: [encabezados.map(titulo), ...ejemplos.map((f) => f.map(txt)), ...Array.from({ length: 200 }, () => [txt(''), null, txt(''), null, txt(''), null, null, txt(''), txt('')])],
      columns: [{ width: 12 }, { width: 32 }, { width: 22 }, { width: 20 }, { width: 18 }, { width: 16 }, { width: 12 }, { width: 8 }, { width: 16 }],
      stickyRowsCount: 1,
    },
    { sheet: 'Instrucciones', data: instrucciones, columns: [{ width: 110 }] },
  ]).toFile('plantilla-empleados.xlsx');
}

// ---------- Prenómina para el contador ----------

const fechaLarga = (f) => (f ? new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
const fechaDia = (f) => (f ? new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const num = (value) => (value === '' || value == null ? null : { value: Number(value), type: Number });
const negrita = (value) => ({ value, fontWeight: 'bold' });
const aviso = (value) => ({ value, fontWeight: 'bold', textColor: '#9A3412' });

/** Columnas de la hoja Prenómina: [encabezado, campo, ancho, es número]. */
const COLUMNAS_PRENOMINA = [
  ['Número', 'numero', 10, false], ['Nombre', 'nombre', 30, false], ['Puesto', 'puesto', 18, false], ['Registro de jornada', 'registro', 16, false], ['Fecha de ingreso', 'fecha_ingreso', 14, false],
  ['Días del periodo', 'dias_periodo', 10, true], ['Días a pagar', 'dias_a_pagar', 10, true], ['Días trabajados', 'dias_trabajados', 10, true],
  ['Horas trabajadas', 'horas_trabajadas', 10, true],
  ['Faltas injustificadas', 'faltas_injustificadas', 11, true], ['Permisos sin goce', 'permisos_sin_goce', 10, true], ['Días de incapacidad', 'incapacidad', 11, true],
  ['Faltas justificadas (con goce)', 'faltas_justificadas', 12, true], ['Permisos con goce', 'permisos_con_goce', 10, true],
  ['Días en comisión', 'comisiones', 10, true], ['Días con falla técnica', 'fallas_tecnicas', 11, true],
  ['Días de vacaciones', 'vacaciones', 11, true], ['Festivos descansados', 'festivos_descansados', 11, true],
  ['Horas extra dobles', 'extra_dobles', 10, true], ['Horas extra triples', 'extra_triples', 10, true],
  ['Domingos trabajados', 'domingos_trabajados', 11, true], ['Descansos trabajados', 'descansos_trabajados', 11, true], ['Festivos trabajados', 'festivos_trabajados', 11, true],
  ['Retardos', 'retardos', 9, true], ['Minutos de retardo', 'minutos_retardo', 10, true],
  ['Faltas por validar', 'faltas_por_validar', 10, true], ['Vacaciones disponibles', 'vacaciones_disponibles', 12, true],
];

export async function descargarPrenomina(p) {
  const periodo = `del ${fechaLarga(p.desde)} al ${fechaLarga(p.hasta)}`;
  const encabezado = [
    [negrita(`Prenómina · ${p.empresa.nombre}${p.empresa.rfc ? ` · RFC ${p.empresa.rfc}` : ''}`)],
    [`Periodo ${periodo} (${p.dias} días)`],
    p.en_curso ? [aviso('El periodo aún no termina: los días que faltan todavía no tienen registros.')] : [`Generado el ${fechaLarga(p.generado_en.slice(0, 10))}`],
    p.por_revisar.length ? [aviso(`Hay ${p.por_revisar.length} pendiente(s) por revisar antes de pagar: ver la hoja «Por revisar».`)] : ['Sin pendientes por revisar.'],
    [],
  ];
  const hojas = [
    {
      sheet: 'Prenómina',
      data: [
        ...encabezado,
        COLUMNAS_PRENOMINA.map(([t]) => titulo(t)),
        ...p.empleados.map((e) => COLUMNAS_PRENOMINA.map(([, campo, , esNum]) => (esNum ? num(e[campo]) : txt(e[campo])))),
      ],
      columns: COLUMNAS_PRENOMINA.map(([, , width]) => ({ width })),
      stickyRowsCount: encabezado.length + 1,
    },
    {
      sheet: 'Movimientos',
      data: [
        [negrita(`Movimientos ${periodo}`)],
        [],
        ['Número', 'Nombre', 'Fecha', 'Movimiento', 'Con goce de sueldo', 'Detalle'].map(titulo),
        ...p.movimientos.map((m) => [txt(m.numero), txt(m.nombre), txt(fechaDia(m.fecha)), txt(m.tipo), txt(m.goce), txt(m.detalle)]),
        ...(p.movimientos.length ? [] : [['Sin movimientos en el periodo.']]),
      ],
      columns: [{ width: 10 }, { width: 30 }, { width: 18 }, { width: 44 }, { width: 12 }, { width: 44 }],
      stickyRowsCount: 3,
    },
    {
      sheet: 'Por revisar',
      data: [
        [negrita('Revisa esto en Codiwork antes de pagar')],
        [],
        ['Número', 'Nombre', 'Fecha', 'Qué falta'].map(titulo),
        ...p.por_revisar.map((x) => [txt(x.numero), txt(x.nombre), txt(fechaDia(x.fecha)), txt(x.asunto)]),
        ...(p.por_revisar.length ? [] : [['Nada pendiente.']]),
      ],
      columns: [{ width: 10 }, { width: 30 }, { width: 18 }, { width: 70 }],
    },
    {
      sheet: 'Notas',
      data: [
        [negrita('Cómo leer esta prenómina')],
        ['Codiwork no calcula importes: aquí van los días, horas y movimientos para que el contador aplique sueldos, primas y descuentos.'],
        [],
        [negrita('Días')],
        ['Días del periodo: días de calendario del periodo (desde su fecha de ingreso si entró a la mitad). Incluye descansos y festivos, que se pagan.'],
        ['Días a pagar: días del periodo menos faltas injustificadas, permisos sin goce y días de incapacidad.'],
        ['Incapacidad: la paga el IMSS con su subsidio, no la empresa; por eso se resta. Revisa con el contador si tu empresa completa el sueldo.'],
        ['Faltas por validar: días sin registro que RH aún no clasifica. No se restan: clasifícalos en Codiwork (pestaña Hoy o la ficha del empleado) y vuelve a descargar.'],
        ['Séptimo día: si tu política descuenta el día de descanso proporcional por faltas, el contador lo aplica con la columna de faltas injustificadas.'],
        [],
        [negrita('Pagos adicionales (LFT)')],
        ['Horas extra dobles y triples (arts. 67 y 68): calculadas por semana completa (lunes a domingo), porque el límite es semanal. Se incluyen las semanas que terminan dentro del periodo:'],
        ...p.semanas_horas_extra.map((s) => [`   · del ${fechaLarga(s.desde)} al ${fechaLarga(s.hasta)}`]),
        ...(p.semanas_horas_extra.length ? [] : [['   · ninguna semana termina dentro de este periodo; sus horas extra van en el siguiente.']]),
        ['Domingos trabajados: prima dominical de al menos 25% del salario diario (art. 71).'],
        ['Descansos trabajados: su día de descanso se paga doble además de su salario (art. 73).'],
        ['Festivos trabajados: se pagan doble además de su salario (art. 75). Festivos descansados: se pagan normal.'],
        ['Vacaciones: se pagan normal; la prima vacacional es de al menos 25% (art. 80). Vacaciones disponibles = saldo al cierre del periodo.'],
        [],
        [negrita('Respaldo')],
        ['Cada checada e incidencia está en la bitácora de Codiwork, que no se puede editar. Ante cualquier duda, el detalle de cada trabajador y su semana firmada están en el panel de RH.'],
      ],
      columns: [{ width: 130 }],
    },
  ];
  await writeXlsxFile(hojas).toFile(`prenomina-${p.desde}-al-${p.hasta}.xlsx`);
}

export async function descargarPines(creados, empresa = '') {
  await writeXlsxFile([
    {
      sheet: 'PINs',
      data: [
        [titulo('Número'), titulo('Nombre'), titulo('PIN')],
        ...creados.map((c) => [txt(c.numero), txt(c.nombre), txt(c.pin)]),
        [],
        [`Confidencial${empresa ? ` · ${empresa}` : ''}. Entrega a cada trabajador solo su PIN y destruye esta lista después.`],
      ],
      columns: [{ width: 12 }, { width: 34 }, { width: 10 }],
    },
  ]).toFile(`pines-empleados-${new Date().toISOString().slice(0, 10)}.xlsx`);
}
