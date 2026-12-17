// Registro alterno (lineamientos de la STPS, fase 6): sin luz o con la tablet descompuesta, en la entrada se usa una
// bitácora en papel. RH la captura después con la foto o el escaneo de la hoja firmada. Cada hora capturada es una
// checada marcada como alterna (origen «papel», categoría falla técnica) con la fecha y hora en que se llenó la hoja;
// la de captura es la hora del servidor. Aparece en la firma semanal del trabajador para que la confirme u objete.
// Con más de DIAS_MAX_ALTERNO días de atraso solo la captura un administrador, escribiendo por qué la autoriza.
import PDFDocument from 'pdfkit';
import { agregarEvento } from './lib/cadena.js';
import { guardarEvidencia } from './lib/almacen.js';
import { fechaLocal, normalizarHora, sumarDias } from './lib/jornada.js';
import { marcaVoluntario, noRegistra } from './cumplimiento.js';
import { instanteLocal, secuenciaValida, ultimaChecadaAntes } from './servicios.js';

export const DIAS_MAX_ALTERNO = 15;
export const ORDEN_ALTERNO = ['entrada', 'salida_comida', 'regreso_comida', 'salida'];
const HORAS_MAX_HOJA = 18; // de la primera a la última hora de una persona en una hoja
const NOMBRE_TIPO = { entrada: 'entrada', salida_comida: 'salida a comer', regreso_comida: 'regreso de comer', salida: 'salida' };
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaReal = (x) => FECHA.test(String(x)) && new Date(`${x}T12:00:00Z`).toISOString().slice(0, 10) === x;
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const texto = (v, max) => String(v ?? '').trim().slice(0, max);
const falla = (status, error, extra = {}) => ({ status, error, ...extra });

/**
 * Captura un día de la bitácora en papel para un trabajador.
 * b: { empleado_id, fecha, entrada?, salida_comida?, regreso_comida?, salida?, generado_en ('YYYY-MM-DDTHH:MM' local),
 *      motivo, evidencia (data URL de imagen o PDF), autorizacion? }
 * Devuelve { eventos, nota, dias_atraso } o { status, error }.
 */
export async function capturarRegistroAlterno(db, empresa, b = {}, usuario) {
  const zona = empresa.zona_horaria;
  const { rows: [emp] } = await db.query(
    `SELECT id, nombre, centro_id, exento, registro_voluntario, activo FROM empleados WHERE id = $1 AND empresa_id = $2`,
    [Number(b.empleado_id) || 0, empresa.id],
  );
  if (!emp) return falla(404, 'Trabajador no encontrado');
  if (noRegistra(emp)) return falla(422, `${emp.nombre} está exento y no lleva registro de jornada.`);

  const hoy = fechaLocal(new Date(), zona);
  if (!fechaReal(b.fecha)) return falla(400, 'Escribe la fecha de la hoja');
  if (b.fecha > hoy) return falla(400, 'La fecha no puede ser futura');

  // Horas en orden; si una es menor que la anterior, cae al día siguiente (turno que cruza la medianoche).
  const horas = [];
  let dia = b.fecha;
  let previa = null;
  for (const tipo of ORDEN_ALTERNO) {
    const h = normalizarHora(b[tipo]);
    if (h === undefined) return falla(400, `La hora de ${NOMBRE_TIPO[tipo]} no es válida (por ejemplo 09:00)`);
    if (h === null) continue;
    if (previa !== null && h <= previa) {
      if (dia !== b.fecha) return falla(400, 'Las horas no siguen un orden posible: revisa la hoja');
      dia = sumarDias(dia, 1);
    }
    previa = h;
    horas.push({ tipo, hora_local: h, instante: instanteLocal(dia, h, zona) });
  }
  if (!horas.length) return falla(400, 'Captura al menos una hora de la hoja');
  if (horas.at(-1).instante - horas[0].instante > HORAS_MAX_HOJA * 3600000) return falla(400, 'Las horas no siguen un orden posible: revisa la hoja');
  if (horas.at(-1).instante > new Date()) return falla(400, 'Hay una hora que todavía no pasa');

  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(String(b.generado_en ?? ''));
  if (!m || !fechaReal(m[1])) return falla(400, 'Escribe la fecha y hora en que se llenó la hoja');
  const generado = instanteLocal(m[1], m[2], zona);
  if (generado > new Date()) return falla(400, 'La fecha en que se llenó la hoja no puede ser futura');
  if (m[1] < sumarDias(b.fecha, -1)) return falla(400, 'La hoja no puede ser de antes del día que registra');

  const motivo = texto(b.motivo, 300);
  if (!motivo) return falla(400, 'Escribe qué falló (sin luz, tablet descompuesta, sin internet…)');

  const diasAtraso = diasEntre(b.fecha, hoy);
  let autorizacion = null;
  if (diasAtraso > DIAS_MAX_ALTERNO) {
    if (usuario.rol !== 'admin') {
      return falla(403, `Esta hoja tiene ${diasAtraso} días de atraso. Pasados ${DIAS_MAX_ALTERNO} días solo un administrador puede capturarla.`, { requiere_autorizacion: true });
    }
    autorizacion = texto(b.autorizacion, 500);
    if (autorizacion.length < 10) {
      return falla(400, `Esta hoja tiene ${diasAtraso} días de atraso: escribe por qué autorizas capturarla.`, { requiere_autorizacion: true });
    }
  }

  // Lo que ya está registrado ese día no se duplica: si está mal, se corrige con una corrección.
  const { rows: existentes } = await db.query(
    `SELECT id, hora, datos FROM bitacora WHERE empresa_id = $1 AND empleado_id = $2 AND clase IN ('checada', 'correccion_aprobada')
        AND hora >= $3 AND hora < $4`,
    [empresa.id, emp.id, instanteLocal(b.fecha, '00:00', zona), instanteLocal(sumarDias(dia, 1), '00:00', zona)],
  );
  for (const h of horas) {
    const ya = existentes.find((e) => e.datos.tipo === h.tipo);
    if (ya) {
      const cuando = new Date(ya.hora).toLocaleTimeString('es-MX', { timeZone: zona, hour: '2-digit', minute: '2-digit' });
      return falla(409, `${emp.nombre} ya tiene ${NOMBRE_TIPO[h.tipo]} registrada ese día (${cuando}). Si está mal, usa una corrección.`);
    }
  }

  const evidencia = await guardarEvidencia(b.evidencia);
  if (!evidencia) return falla(400, 'Sube la foto o el escaneo (PDF) de la hoja firmada, de hasta 2.5 MB');

  const captura = {
    generado_en: generado.toISOString(), motivo, capturado_por: usuario.nombre, dias_atraso: diasAtraso,
    ...(autorizacion ? { autorizado_por: usuario.nombre, autorizacion } : {}),
  };
  return db.transaction(async (tx) => {
    const eventos = [];
    for (const h of horas) {
      const ultima = await ultimaChecadaAntes(tx, empresa.id, emp.id, h.instante);
      const banderas = secuenciaValida(ultima?.datos.tipo, h.tipo) ? [] : ['secuencia_irregular'];
      const e = await agregarEvento(tx, {
        empresa_id: empresa.id, empleado_id: emp.id, clase: 'checada', hora: h.instante,
        datos: {
          tipo: h.tipo, origen: 'papel', lugar: 'oficina', alterno: true, categoria: 'falla_tecnica', centro_id: emp.centro_id ?? null,
          ...marcaVoluntario(emp), captura, evidencia, banderas,
        },
      });
      eventos.push({ id: e.id, tipo: h.tipo, hora: e.hora });
    }
    const nota = await agregarEvento(tx, {
      empresa_id: empresa.id, empleado_id: emp.id, clase: 'nota',
      datos: {
        asunto: 'registro_alterno', fecha: b.fecha, eventos: eventos.map((e) => e.id), ...captura,
        evidencia_sha256: evidencia.foto_sha256, registrado_por: usuario.nombre,
      },
    });
    return { eventos, nota: nota.id, dias_atraso: diasAtraso, empleado: { id: emp.id, nombre: emp.nombre } };
  });
}

/** Registros alternos capturados en un periodo, para la lista de RH. */
export async function registrosAlternos(db, empresaId, desde) {
  const { rows } = await db.query(
    `SELECT b.id, b.empleado_id, e.nombre, b.hora_servidor, b.datos FROM bitacora b JOIN empleados e ON e.id = b.empleado_id
      WHERE b.empresa_id = $1 AND b.clase = 'nota' AND b.datos->>'asunto' = 'registro_alterno' AND b.datos->>'fecha' >= $2
      ORDER BY b.id DESC LIMIT 200`,
    [empresaId, desde],
  );
  return rows.map((r) => ({
    id: r.id, empleado_id: r.empleado_id, empleado: r.nombre, fecha: r.datos.fecha, capturado_en: r.hora_servidor,
    generado_en: r.datos.generado_en, motivo: r.datos.motivo, capturado_por: r.datos.capturado_por, dias_atraso: r.datos.dias_atraso,
    autorizado_por: r.datos.autorizado_por ?? null, eventos: r.datos.eventos,
  }));
}

// ---------- Formato en papel para imprimir ----------
const C = { marca: '#123D33', texto: '#18211E', tenue: '#5D6964', borde: '#9AA5A0' };

/** PDF de la bitácora en papel para tener en la entrada: un renglón por trabajador del centro y renglones en blanco. */
export async function formatoPapel(db, empresa, { centroId = null, fecha = null } = {}) {
  const { rows: [centro] } = centroId
    ? await db.query(`SELECT id, nombre, registro_patronal FROM centros WHERE id = $1 AND empresa_id = $2`, [centroId, empresa.id])
    : { rows: [null] };
  if (centroId && !centro) return null;
  const { rows } = await db.query(
    `SELECT numero, nombre, exento, registro_voluntario FROM empleados WHERE empresa_id = $1 AND activo ${centro ? 'AND centro_id = $2' : ''}
      ORDER BY nombre`,
    centro ? [empresa.id, centro.id] : [empresa.id],
  );
  const personas = rows.filter((e) => !noRegistra(e));
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', layout: 'landscape', margin: 32, info: { Title: 'Bitácora de jornada en papel', Author: 'Codiwork' } });
    const partes = [];
    doc.on('data', (x) => partes.push(x));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);
    const ancho = doc.page.width - 64;
    const COLS = [['Núm.', 0.06], ['Nombre', 0.24], ['Entrada', 0.09], ['Salida a comer', 0.1], ['Regreso', 0.09], ['Salida', 0.09], ['Firma del trabajador', 0.33]];
    const ALTO = 22;

    const encabezado = () => {
      doc.fillColor(C.marca).font('Helvetica-Bold').fontSize(14).text('Bitácora de registro de jornada en papel (registro alterno)', 32, 32);
      doc.fillColor(C.texto).font('Helvetica').fontSize(8.5)
        .text(`${empresa.nombre} · RFC ${empresa.rfc ?? '-'} · Registro patronal ${centro?.registro_patronal ?? empresa.registro_patronal ?? '-'}${centro ? ` · Centro de trabajo: ${centro.nombre}` : ''}`);
      doc.moveDown(0.3).fontSize(9)
        .text(`Fecha: ${fecha ?? '______ / ______ / __________'}        Hora en que se empezó a usar esta hoja: ______ : ______        Responsable: ________________________________`);
      doc.moveDown(0.3)
        .text('Motivo:   ( ) Sin luz      ( ) Tablet descompuesta      ( ) Sin internet      ( ) Otro: ______________________________________');
      doc.moveDown(0.5);
      let x = 32;
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(8);
      for (const [t, a] of COLS) { doc.rect(x, y, a * ancho, ALTO).stroke(C.borde); doc.fillColor(C.texto).text(t, x + 3, y + 7, { width: a * ancho - 6, lineBreak: false }); x += a * ancho; }
      doc.y = y + ALTO;
    };
    const renglon = (num, nombre) => {
      if (doc.y + ALTO > doc.page.height - 70) { doc.addPage(); encabezado(); }
      let x = 32;
      const y = doc.y;
      doc.font('Helvetica').fontSize(8.5);
      COLS.forEach(([, a], i) => {
        doc.rect(x, y, a * ancho, ALTO).stroke(C.borde);
        const v = i === 0 ? num : i === 1 ? nombre : '';
        if (v) doc.fillColor(C.texto).text(v, x + 3, y + 7, { width: a * ancho - 6, lineBreak: false, ellipsis: true });
        x += a * ancho;
      });
      doc.y = y + ALTO;
    };

    encabezado();
    for (const p of personas) renglon(p.numero ?? '', p.nombre);
    for (let i = 0; i < 5; i += 1) renglon('', '');
    if (doc.y > doc.page.height - 110) doc.addPage();
    doc.moveDown(0.8).font('Helvetica').fontSize(8).fillColor(C.tenue)
      .text('Cada persona anota su hora y firma. Escribe la hora como la marca el reloj de la entrada, con horas y minutos (por ejemplo 08:05).', 32)
      .text(`Al terminar, toma una foto o escanea esta hoja y entrégala a Recursos Humanos: la captura en Codiwork en un plazo máximo de ${DIAS_MAX_ALTERNO} días.`)
      .text('Cada trabajador verá estas horas en su resumen semanal para confirmarlas u objetarlas.')
      .moveDown(0.4).fillColor(C.texto)
      .text('Leyenda para el trabajador: [TEXTO LEGAL PENDIENTE – ABOGADO]')
      .moveDown(1)
      .text('Nombre y firma del responsable: ______________________________________', 32);
    doc.end();
  });
}

const MOTIVO_NO_APLICADO = {
  pin_desconocido: 'el PIN no corresponde a nadie activo',
  no_registra: 'la persona está exenta y no registra',
  vencido: 'llegó con más de 7 días de atraso',
};
/** Registros que la tablet guardó sin conexión y no se pudieron aplicar (últimos 14 días): RH decide qué hacer. */
export async function alertasSinConexion(db, empresaId, zona = 'America/Mexico_City') {
  const { rows } = await db.query(
    `SELECT b.empleado_id, e.nombre, b.datos FROM bitacora b LEFT JOIN empleados e ON e.id = b.empleado_id
      WHERE b.empresa_id = $1 AND b.clase = 'nota' AND b.datos->>'asunto' = 'sin_conexion_no_aplicado'
        AND b.hora_servidor > now() - interval '14 days'
      ORDER BY b.id`,
    [empresaId],
  );
  return rows.map((r) => ({
    nivel: 'media', codigo: 'sin_conexion_no_aplicado', empleado_id: r.empleado_id,
    mensaje: `La tablet envió un registro de ${NOMBRE_TIPO[r.datos.tipo] ?? r.datos.tipo} hecho sin conexión el `
      + `${new Date(r.datos.hora_dispositivo).toLocaleString('es-MX', { timeZone: zona, dateStyle: 'short', timeStyle: 'short' })} (hora de la tablet) que no se aplicó: `
      + `${MOTIVO_NO_APLICADO[r.datos.motivo] ?? r.datos.motivo}${r.nombre ? ` (${r.nombre})` : ''}. Si era de alguien, captúralo como corrección.`,
  }));
}
