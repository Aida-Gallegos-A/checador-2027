// Expediente en PDF para una inspección de la STPS o un procedimiento laboral.
// Reúne, para un trabajador y un periodo: convenio firmado, resúmenes semanales y su firma,
// cada registro con su evidencia (fotos verificadas contra su huella), correcciones con su historial
// y los hashes de cada evento para que un tercero pueda verificar la cadena.
import { CATEGORIAS_CORRECCION, TIPOS_INCAPACIDAD, TIPOS_INCIDENCIA } from './lib/incidencias.js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { dirAlmacen } from './lib/rutas.js';
import { agregarEvento, verificarCadena } from './lib/cadena.js';
import { nombreLegal } from './lib/fiscal.js';
import { inicioDelDiaLocal, LUGARES_REMOTOS, lugarDe, lunesDe, sumarDias, UMBRAL_NOM037 } from './lib/jornada.js';
import { estadoFirmas, firmasConCambios, historialIncidencias, listarCorrecciones, semanasDeEmpleados } from './servicios.js';
import { MOTIVOS_EXENCION } from './lib/tamano.js';

const C = { marca: '#123D33', acento: '#15805C', texto: '#18211E', tenue: '#5D6964', borde: '#DFE5E1', fondo: '#F3F6F4', critico: '#B42318', alerta: '#B45309' };
const MARGEN = 50;
/** Cómo se identificó al firmar: tablet con PIN y foto, o enlace con código. */
const COMO_FIRMO = (e) => (e.datos.canal === 'tablet'
  ? `en la tablet ${e.datos.centro ?? ''} con su PIN${e.datos.evidencia?.foto_sha256 ? ` y foto ${e.datos.evidencia.foto_sha256.slice(0, 12)}...` : ' (sin foto)'}`
  : e.datos.canal === 'enlace' ? `por enlace con su NIP de firma (IP ${e.datos.ip ?? '-'})`
  : e.datos.canal === 'app' ? `en Mi checador, desde su celular vinculado #${e.datos.dispositivo_id ?? '-'}${e.datos.dispositivo ? ` (${e.datos.dispositivo})` : ''}, con su NIP de firma (IP ${e.datos.ip ?? '-'})`
  : `con código (IP ${e.datos.ip ?? '-'})`);
const DONDE_RESPONDIO = { tablet: 'en la tablet', app: 'en Mi checador', enlace: 'por enlace con NIP', enlace_codigo: 'por enlace con código' };
const NIP_DONDE = { tablet: 'en la tablet con su PIN', app: 'en Mi checador', clave_temporal: 'con clave temporal de RH' };
const RECORDATORIO = { recordatorio_comida: 'tomar su comida', recordatorio_salida: 'registrar su salida', recordatorio_entrada: 'registrar su entrada' };
const CANAL_AVISO = { push: 'notificación de Mi checador', correo: 'correo', whatsapp_oficial: 'mensaje', whatsapp_manual: 'mensaje de RH', tablet: 'tablet' };
const canal = (c) => ({ whatsapp: 'mensaje', sms: 'SMS' }[c] ?? c ?? '-');
/**
 * Detalle de una incidencia, con «: » al frente si hay algo. De una incapacidad solo tipo y folio: un motivo de las
 * registradas antes del catálogo no se imprime (podría ser un diagnóstico).
 */
const detalleIncidencia = (d) => {
  if (d.tipo === 'incapacidad') {
    const partes = [TIPOS_INCAPACIDAD[d.tipo_incapacidad], d.folio ? `folio ${d.folio}` : d.tipo_incapacidad ? 'sin folio' : null].filter(Boolean);
    return partes.length ? `: ${partes.join(', ')}` : '';
  }
  return d.motivo ? `: "${d.motivo}"` : '';
};
const MODALIDAD = { presencial: 'Presencial', campo: 'Campo', home_office: 'Home office', hibrido: 'Híbrido (oficina y a distancia, sin días fijos)' };
const TIPO = { entrada: 'Entrada', salida_comida: 'Salida a comer', regreso_comida: 'Regreso de comer', salida: 'Salida' };
const BANDERA = {
  sin_foto: 'sin foto', hora_dispositivo_no_cuadra: 'reloj del dispositivo desfasado', secuencia_irregular: 'fuera de secuencia',
  fuera_de_zona: 'lejos del sitio esperado', sin_conexion: 'enviado sin conexión (hora del dispositivo)', sin_ubicacion: 'sin ubicación',
  gps_impreciso: 'GPS impreciso', sin_convenio: 'sin convenio firmado: no se guardó selfie ni ubicación', fuera_de_jornada: 'fuera de su jornada',
};

export async function generarExpediente(db, empresa, { empleadoId, desde, hasta, generadoPor }) {
  const zona = empresa.zona_horaria;
  const { rows: [emp] } = await db.query(
    `SELECT e.id, e.numero, e.nombre, e.curp, e.puesto, e.exento, e.motivo_exencion, e.detalle_exencion, e.registro_voluntario, e.telefono, e.modalidad, e.tipo_jornada, e.hora_entrada, e.dias_descanso, e.fecha_ingreso, e.activo, e.creado_en,
            c.nombre AS centro, c.registro_patronal AS registro_centro
       FROM empleados e LEFT JOIN centros c ON c.id = e.centro_id AND c.empresa_id = e.empresa_id
      WHERE e.id = $1 AND e.empresa_id = $2`,
    [empleadoId, empresa.id],
  );
  if (!emp) return null;

  const ini = inicioDelDiaLocal(desde, zona);
  const fin = inicioDelDiaLocal(sumarDias(hasta, 1), zona);
  const fechaHora = (d) => new Date(d).toLocaleString('es-MX', { timeZone: zona, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const hora = (d) => new Date(d).toLocaleTimeString('es-MX', { timeZone: zona, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const fecha = (d) => new Date(d).toLocaleDateString('es-MX', { timeZone: zona, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  const fechaCorta = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });

  // ---------- Datos ----------
  const cadena = await verificarCadena(db, empresa.id);

  const { rows: eventos } = await db.query(
    `SELECT id, clase, hora, hora_servidor, datos, prev_hash, hash FROM bitacora
      WHERE empresa_id = $1 AND empleado_id = $2 AND (
        (clase IN ('checada', 'correccion_aprobada', 'visita') AND hora >= $3 AND hora < $4)
        OR (clase NOT IN ('checada', 'correccion_aprobada', 'visita') AND hora_servidor >= $3 AND hora_servidor < $4))
      ORDER BY id`,
    [empresa.id, emp.id, ini, fin],
  );
  const checadas = eventos.filter((e) => e.clase === 'checada' || e.clase === 'correccion_aprobada').sort((a, b) => new Date(a.hora) - new Date(b.hora));
  const reemplazadaPor = new Map(eventos.filter((e) => e.clase === 'correccion_aprobada' && e.datos.reemplaza).map((e) => [e.datos.reemplaza, e.id]));

  // Convenio: siempre se incluye el más reciente, aunque se haya firmado antes del periodo.
  const { rows: convEventos } = await db.query(
    `SELECT id, clase, hora_servidor, datos, hash FROM bitacora
      WHERE empresa_id = $1 AND empleado_id = $2
        AND (clase IN ('convenio_enviado', 'convenio_firmado', 'convenio_rechazado') OR (clase = 'recordatorio' AND datos ? 'convenio_id'))
      ORDER BY id`,
    [empresa.id, emp.id],
  );
  // Capacitación y contrato (lineamientos de la STPS): siempre se incluyen, aunque sean de antes del periodo.
  const { rows: capEventos } = await db.query(
    `SELECT id, clase, hora_servidor, datos, hash FROM bitacora
      WHERE empresa_id = $1 AND clase = 'nota' AND (
        (empleado_id = $2 AND datos->>'asunto' IN ('capacitacion', 'contrato_ajustado'))
        OR (datos->>'asunto' = 'capacitacion_presencial' AND datos->'asistentes' @> to_jsonb($2::int)))
      ORDER BY id`,
    [empresa.id, emp.id],
  );
  const firmaConvenio = [...convEventos].reverse().find((e) => e.clase === 'convenio_firmado');
  const convenio = firmaConvenio
    ? convEventos.find((e) => e.id === firmaConvenio.datos.convenio_id)
    : [...convEventos].reverse().find((e) => e.clase === 'convenio_enviado');
  const respuestaConvenio = convenio && convEventos.find((e) => e.datos.convenio_id === convenio.id && e.clase !== 'recordatorio');
  const recordatoriosConvenio = convenio ? convEventos.filter((e) => e.clase === 'recordatorio' && e.datos.convenio_id === convenio.id) : [];

  const semanas = [];
  for (let l = lunesDe(desde); l <= hasta; l = sumarDias(l, 7)) {
    const [s] = await semanasDeEmpleados(db, empresa, [emp], l);
    const firma = firmasConCambios(await estadoFirmas(db, empresa.id, l), [s], empresa.zona_horaria).get(emp.id) ?? null;
    semanas.push({ ...s, firma });
  }
  const totales = semanas.reduce((t, s) => ({
    dias: t.dias + s.semana.dias, total: t.total + s.semana.total, ordinarias: t.ordinarias + s.semana.ordinarias,
    dobles: t.dobles + s.semana.extraDobles, triples: t.triples + s.semana.extraTriples,
  }), { dias: 0, total: 0, ordinarias: 0, dobles: 0, triples: 0 });
  const r2 = (n) => Math.round(n * 100) / 100;

  // Lugar de trabajo en el periodo (base para la NOM-037).
  const porLugar = {};
  const diasLugar = {};
  for (const s of semanas) {
    for (const [k, v] of Object.entries(s.semana.horasPorLugar ?? {})) porLugar[k] = (porLugar[k] ?? 0) + v;
    for (const [k, v] of Object.entries(s.semana.diasPorLugar ?? {})) diasLugar[k] = (diasLugar[k] ?? 0) + v;
  }
  const horasRemotas = LUGARES_REMOTOS.reduce((n, k) => n + (porLugar[k] ?? 0), 0);
  const pctRemoto = totales.total ? Math.round((horasRemotas / totales.total) * 100) : 0;
  const muestraLugar = ['home_office', 'hibrido'].includes(emp.modalidad) || horasRemotas > 0;
  const LUGAR = { oficina: 'centro de trabajo', casa: 'domicilio', otro: 'otro lugar', campo: 'campo', sin_dato: 'sin dato' };
  const DIA = { oficina: 'en el centro de trabajo', remoto: 'a distancia', mixto: 'mixtos', campo: 'en campo', sin_dato: 'sin dato' };
  const textoLugar = Object.entries(porLugar).filter(([, v]) => v > 0).map(([k, v]) => `${r2(v)} h ${LUGAR[k] ?? k}`).join(' · ');
  const textoDias = Object.entries(diasLugar)
    .map(([k, v]) => (k === 'mixto' ? `${v} ${v === 1 ? 'mixto' : 'mixtos'}` : `${v} ${DIA[k] ?? k}`)).join(' · ');

  const correcciones = (await listarCorrecciones(db, empresa.id))
    .filter((c) => c.empleado_id === emp.id
      && ((new Date(c.hora_propuesta) >= ini && new Date(c.hora_propuesta) < fin) || (new Date(c.solicitada_en) >= ini && new Date(c.solicitada_en) < fin)))
    .reverse();
  const incidencias = await historialIncidencias(db, empresa.id, desde, hasta, emp.id);

  const dirFotos = path.join(dirAlmacen(), 'fotos');
  const fotos = checadas
    .filter((e) => e.datos.evidencia?.foto_archivo)
    .map((e) => {
      const ruta = path.join(dirFotos, path.basename(e.datos.evidencia.foto_archivo));
      if (!existsSync(ruta)) return { evento: e, estado: 'no_encontrada' };
      const bytes = readFileSync(ruta);
      const integra = createHash('sha256').update(bytes).digest('hex') === e.datos.evidencia.foto_sha256;
      return { evento: e, estado: integra ? 'integra' : 'alterada', bytes };
    });
  const estadoFoto = new Map(fotos.map((f) => [f.evento.id, f.estado]));

  // ---------- PDF ----------
  const generado = new Date();
  const doc = new PDFDocument({
    size: 'LETTER', margins: { top: MARGEN, bottom: MARGEN + 10, left: MARGEN, right: MARGEN }, bufferPages: true,
    info: { Title: `Expediente de jornada - ${emp.nombre}`, Author: empresa.nombre, Subject: `Registro de jornada ${desde} a ${hasta}`, Creator: 'Codiwork' },
  });
  const partes = [];
  doc.on('data', (b) => partes.push(b));
  const terminado = new Promise((ok) => doc.on('end', ok));
  const ancho = doc.page.width - MARGEN * 2;

  const espacio = (alto) => { if (doc.y + alto > doc.page.height - MARGEN - 20) doc.addPage(); };
  const titulo = (num, texto) => {
    doc.addPage();
    doc.fillColor(C.acento).font('Helvetica-Bold').fontSize(9).text(`SECCIÓN ${num}`, { characterSpacing: 1 });
    doc.fillColor(C.marca).font('Helvetica-Bold').fontSize(18).text(texto).moveDown(0.6);
  };
  const subtitulo = (t) => { espacio(40); doc.moveDown(0.5).fillColor(C.marca).font('Helvetica-Bold').fontSize(12).text(t).moveDown(0.3); };
  const parrafo = (t, opc = {}) => { doc.fillColor(opc.color ?? C.texto).font(opc.negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(opc.tam ?? 9.5).text(t, { align: 'left', lineGap: 2 }); };
  const nota = (t, color = C.tenue) => { doc.fillColor(color).font('Helvetica-Oblique').fontSize(8.5).text(t, { lineGap: 1.5 }).moveDown(0.4); };

  /** Tabla con salto de página y encabezado repetido. cols: [{t, w, mono?}] (w en fracción del ancho). */
  function tabla(cols, filas, { tam = 8.5 } = {}) {
    const anchos = cols.map((c) => c.w * ancho);
    const pad = 4;
    const altoFila = (celdas, negrita) => Math.max(...celdas.map((v, i) => {
      doc.font(negrita ? 'Helvetica-Bold' : cols[i].mono ? 'Courier' : 'Helvetica').fontSize(tam);
      return doc.heightOfString(String(v ?? ''), { width: anchos[i] - pad * 2 });
    })) + pad * 2;
    const dibujar = (celdas, { encabezado = false, fondo = null, color = C.texto } = {}) => {
      const h = altoFila(celdas, encabezado);
      if (doc.y + h > doc.page.height - MARGEN - 20) { doc.addPage(); if (!encabezado) dibujar(cols.map((c) => c.t), { encabezado: true }); }
      const y = doc.y;
      if (encabezado) doc.rect(MARGEN, y, ancho, h).fill(C.marca);
      else if (fondo) doc.rect(MARGEN, y, ancho, h).fill(fondo);
      let x = MARGEN;
      celdas.forEach((v, i) => {
        doc.fillColor(encabezado ? '#FFFFFF' : (typeof color === 'function' ? color(i) : color))
          .font(encabezado ? 'Helvetica-Bold' : cols[i].mono ? 'Courier' : 'Helvetica').fontSize(tam)
          .text(String(v ?? ''), x + pad, y + pad, { width: anchos[i] - pad * 2 });
        x += anchos[i];
      });
      doc.moveTo(MARGEN, y + h).lineTo(MARGEN + ancho, y + h).lineWidth(0.5).strokeColor(C.borde).stroke();
      doc.x = MARGEN;
      doc.y = y + h;
    };
    dibujar(cols.map((c) => c.t), { encabezado: true });
    filas.forEach((f, i) => {
      const celdas = Array.isArray(f) ? f : f.celdas;
      dibujar(celdas, { fondo: f.fondo ?? (i % 2 ? C.fondo : null), color: f.color ?? C.texto });
    });
    doc.moveDown(0.6);
  }

  const claveValor = (pares) => {
    for (const [k, v] of pares) {
      espacio(16);
      const y = doc.y;
      doc.fillColor(C.tenue).font('Helvetica').fontSize(9).text(k, MARGEN, y, { width: 140 });
      doc.fillColor(C.texto).font('Helvetica-Bold').fontSize(9.5).text(String(v ?? '-'), MARGEN + 150, y, { width: ancho - 150 });
      doc.x = MARGEN;
      doc.moveDown(0.25);
    }
  };

  // ---------- Portada ----------
  doc.rect(0, 0, doc.page.width, 150).fill(C.marca);
  doc.fillColor('#9FDCC2').font('Helvetica-Bold').fontSize(9).text('EXPEDIENTE DE REGISTRO DE JORNADA', MARGEN, 48, { characterSpacing: 1.2 });
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(24).text(emp.nombre, MARGEN, 66, { width: ancho });
  doc.font('Helvetica').fontSize(11).text(`Periodo: ${fechaCorta(desde)} al ${fechaCorta(hasta)}`, MARGEN, 100);
  doc.fontSize(8.5).fillColor('#CFE9DE').text('Art. 132, fracción XXXIV, de la Ley Federal del Trabajo', MARGEN, 118);
  doc.y = 175;
  doc.x = MARGEN;

  claveValor([
    ['Empresa (patrón)', nombreLegal(empresa)],
    ['RFC', empresa.rfc ?? 'No capturado'],
    ['Registro patronal IMSS', emp.registro_centro ?? empresa.registro_patronal ?? 'No capturado'],
    ['Domicilio', empresa.domicilio ?? 'No capturado'],
    ['Trabajador', emp.nombre],
    ['CURP', emp.curp ?? 'No capturada'],
    ['Número de empleado', emp.numero],
    ['Puesto o categoría', emp.puesto ?? 'No capturado'],
    ...(emp.centro ? [['Centro de trabajo', emp.centro]] : []),
    ['Registro electrónico', emp.exento
      ? `Exento (${emp.motivo_exencion === 'otro' ? emp.detalle_exencion : MOTIVOS_EXENCION[emp.motivo_exencion] ?? emp.motivo_exencion}); ${emp.registro_voluntario ? 'registra de forma voluntaria' : 'no registra'}`
      : 'Obligatorio'],
    ['Modalidad', MODALIDAD[emp.modalidad]],
    ['Tipo de jornada', emp.tipo_jornada],
    ['Estado', emp.activo ? 'Activo' : 'Baja'],
    ['Generado', `${fechaHora(generado)} por ${generadoPor}`],
  ]);

  doc.moveDown(0.8);
  const yInt = doc.y;
  doc.rect(MARGEN, yInt, ancho, 78).fill(cadena.integra ? '#E3F1EA' : '#FDECEA');
  doc.fillColor(cadena.integra ? C.acento : C.critico).font('Helvetica-Bold').fontSize(11)
    .text(cadena.integra ? 'Bitácora íntegra: ningún registro fue alterado, borrado ni reordenado' : 'ATENCIÓN: la verificación de la bitácora encontró alteraciones', MARGEN + 12, yInt + 10, { width: ancho - 24 });
  doc.fillColor(C.texto).font('Helvetica').fontSize(8.5)
    .text(`Se verificaron ${cadena.total} eventos de la empresa el ${fechaHora(generado)}; cada evento contiene el hash SHA-256 del anterior; cualquier cambio directo en la base de datos rompe la cadena.`, MARGEN + 12, yInt + 28, { width: ancho - 24 })
    .font('Courier').fontSize(7).text(`Último hash de la cadena: ${cadena.ultimo_hash}`, MARGEN + 12, yInt + 56, { width: ancho - 24 });
  doc.x = MARGEN;
  doc.y = yInt + 92;
  if (!cadena.integra) cadena.problemas.slice(0, 10).forEach((p) => nota(`Evento ${p.id}: ${p.problema}`, C.critico));

  subtitulo('Resumen del periodo');
  const firmadas = semanas.filter((s) => s.firma?.estado === 'firmada').length;
  tabla(
    [{ t: 'Días trabajados', w: 0.16 }, { t: 'Horas totales', w: 0.16 }, { t: 'Ordinarias', w: 0.16 }, { t: 'Extra dobles', w: 0.16 }, { t: 'Extra triples', w: 0.16 }, { t: 'Semanas firmadas', w: 0.2 }],
    [[totales.dias, r2(totales.total), r2(totales.ordinarias), r2(totales.dobles), r2(totales.triples), `${firmadas} de ${semanas.length}`]],
    { tam: 10 },
  );
  claveValor([
    ['Convenio de registro', respuestaConvenio?.clase === 'convenio_firmado' ? `Firmado el ${fechaHora(respuestaConvenio.hora_servidor)}` : respuestaConvenio?.clase === 'convenio_rechazado' ? 'El trabajador manifestó no estar de acuerdo' : convenio ? 'Enviado, pendiente de firma' : 'No enviado'],
    ['Registros en el periodo', `${checadas.length} (${checadas.filter((c) => c.clase === 'correccion_aprobada').length} por corrección aprobada)`],
    ['Correcciones', `${correcciones.length} solicitadas`],
    ['Fotografías', fotos.length ? `${fotos.filter((f) => f.estado === 'integra').length} de ${fotos.length} verificadas contra su huella` : 'No aplica'],
    ...(muestraLugar ? [['Trabajo a distancia', `${pctRemoto}% del tiempo (${pctRemoto > UMBRAL_NOM037 ? 'le aplica la NOM-037' : 'no supera el umbral de la NOM-037'})`]] : []),
  ]);
  doc.moveDown(0.5);
  nota('Contenido: 1. Convenio y aviso de privacidad · 2. Resumen semanal y firmas · 3. Registro diario con evidencia · 4. Correcciones e incidencias · '
    + `5. Constancias de envío y firma${muestraLugar ? ' · 6. Trabajo a distancia (NOM-037)' : ''} · Anexo A. Textos firmados · Anexo B. Verificación de eventos.`);

  // ---------- 1. Convenio ----------
  titulo(1, 'Convenio de registro electrónico y aviso de privacidad');
  if (!convenio) {
    parrafo('No se ha enviado el convenio de registro electrónico a este trabajador.', { color: C.critico, negrita: true });
  } else {
    claveValor([
      ['Versión de los documentos', convenio.datos.version],
      ['Enviado', `${fechaHora(convenio.hora_servidor)} por ${canal(convenio.datos.canal)} al ${convenio.datos.telefono ?? '-'} (evento ${convenio.id})`],
      ['Recordatorios', recordatoriosConvenio.length ? recordatoriosConvenio.map((r) => fechaHora(r.hora_servidor)).join('; ') : 'Ninguno'],
      ['Respuesta', respuestaConvenio
        ? `${respuestaConvenio.clase === 'convenio_firmado' ? 'FIRMADO' : 'NO ACEPTADO'} el ${fechaHora(respuestaConvenio.hora_servidor)} (evento ${respuestaConvenio.id})`
        : 'Pendiente'],
      ...(respuestaConvenio?.clase === 'convenio_firmado' ? [['Método de firma', respuestaConvenio.datos.canal === 'tablet' ? `En la tablet ${respuestaConvenio.datos.centro ?? ''}, con su PIN${respuestaConvenio.datos.evidencia?.foto_sha256 ? ' y foto' : ''}; aceptó cada documento` : `Código de 6 dígitos; IP ${respuestaConvenio.datos.ip ?? '-'}`]] : []),
      ...(respuestaConvenio?.clase === 'convenio_rechazado' ? [['Motivo expresado', respuestaConvenio.datos.motivo]] : []),
      ['Hash de los documentos', convenio.datos.hash_documentos],
    ]);
    doc.moveDown(0.5);
    tabla(
      [{ t: 'Documento', w: 0.4 }, { t: 'Versión', w: 0.15 }, { t: 'Huella SHA-256 del texto', w: 0.45, mono: true }],
      convenio.datos.documentos.map((d) => [d.titulo, d.version, d.hash]),
      { tam: 8 },
    );
    nota('El texto íntegro que recibió y firmó el trabajador está en el Anexo A. Su huella coincide con la registrada en la bitácora al momento del envío.');
  }

  // ---------- 2. Semanas ----------
  titulo(2, 'Resumen semanal y confirmación del trabajador');
  parrafo(`Topes aplicados: jornada máxima semanal y horas extra por semana según el año (reforma LFT). Ordinario diario: ${emp.tipo_jornada === 'nocturna' ? '7' : emp.tipo_jornada === 'mixta' ? '7.5' : '8'} h.`);
  doc.moveDown(0.4);
  const ESTADO_F = { firmada: 'Firmada', pendiente: 'Pendiente', objetada: 'Objetada', firmada_con_cambios: 'Firmada; después hubo cambios', desactualizada: 'Pendiente; después hubo cambios' };
  tabla(
    [{ t: 'Semana', w: 0.2 }, { t: 'Días', w: 0.07 }, { t: 'Total', w: 0.09 }, { t: 'Ordin.', w: 0.09 }, { t: 'Dobles', w: 0.09 }, { t: 'Triples', w: 0.09 }, { t: 'Tope', w: 0.08 }, { t: 'Confirmación del trabajador', w: 0.29 }],
    semanas.map((s) => ({
      celdas: [
        `${fechaCorta(s.lunes)} al ${fechaCorta(s.domingo)}`, s.semana.dias, s.semana.total, s.semana.ordinarias, s.semana.extraDobles, s.semana.extraTriples,
        `${s.semana.regla.topeSemanal} h`,
        s.firma ? `${ESTADO_F[s.firma.estado]}${s.firma.respondido_en ? ` ${fechaHora(s.firma.respondido_en)}` : ''}${DONDE_RESPONDIO[s.firma.canal] ? ` (${DONDE_RESPONDIO[s.firma.canal]})` : ''}${s.firma.recordatorios ? ` · ${s.firma.recordatorios} recordatorio(s)` : ''}${s.firma.objecion ? `\nObjeción: "${s.firma.objecion}"` : ''}` : 'No enviado',
      ],
      color: (i) => (i === 5 && s.semana.extraTriples > 0 ? C.critico : i === 7 && s.firma?.estado === 'objetada' ? C.alerta : C.texto),
    })),
    { tam: 8 },
  );
  if (semanas.some((s) => s.semana.incompletas)) nota('Hay jornadas sin salida registrada; no se cuentan horas después del último registro hasta que se apruebe una corrección.', C.alerta);

  // ---------- 3. Registro diario ----------
  titulo(3, 'Registro diario con evidencia');
  parrafo('Hora asignada por el servidor del sistema (no por el dispositivo), salvo los registros señalados "sin conexión": en ellos es la hora del teléfono, ajustada con el desfase medido al enviarse. Los registros reemplazados por una corrección se conservan y se señalan.');
  doc.moveDown(0.4);
  const evidencia = (e) => {
    const ev = e.datos.evidencia ?? {};
    const partes2 = [];
    if (e.clase === 'correccion_aprobada') partes2.push(`Corrección #${e.datos.correccion_id}: pidió ${e.datos.solicitado_por}, aprobó ${e.datos.decidido_por}${e.datos.comentario ? ` ("${e.datos.comentario}")` : ''}`);
    if (ev.foto_sha256) partes2.push(`Foto ${ev.foto_sha256.slice(0, 12)}... (${{ integra: 'verificada', alterada: 'NO COINCIDE', no_encontrada: 'archivo no localizado' }[estadoFoto.get(e.id)] ?? ''})`);
    if (ev.gps) partes2.push(`GPS ${ev.gps.lat}, ${ev.gps.lng} (+/- ${ev.gps.precision_m ?? '?'} m)`);
    if (ev.sitio) partes2.push(ev.sitio.dentro ? `En ${ev.sitio.nombre}` : `A ${ev.sitio.distancia_m} m de ${ev.sitio.nombre}`);
    if (e.datos.sin_conexion) partes2.push(`Registrado sin conexión; recibido ${fechaHora(e.datos.recibido_en)}`);
    if (e.datos.alterno) {
      const c = e.datos.captura ?? {};
      partes2.push(`Bitácora en papel (falla técnica: ${c.motivo ?? '-'}). Hoja llenada ${fechaHora(c.generado_en)}; capturada ${fechaHora(e.hora_servidor)} por ${c.capturado_por ?? '-'}`
        + `${c.autorizado_por ? `, con ${c.dias_atraso} días de atraso, autorizó ${c.autorizado_por} ("${c.autorizacion}")` : ''}`);
    }
    if (ev.ip) partes2.push(`IP ${ev.ip}${ev.dispositivo ? ` · ${ev.dispositivo}` : ''}`);
    if (e.datos.hora_dispositivo) partes2.push(`Hora del dispositivo ${hora(e.datos.hora_dispositivo)}`);
    if ((e.datos.banderas ?? []).length) partes2.push(`Revisar: ${e.datos.banderas.map((b) => BANDERA[b] ?? b).join(', ')}`);
    if (reemplazadaPor.has(e.id)) partes2.push(`REEMPLAZADO por el evento ${reemplazadaPor.get(e.id)}`);
    return partes2.join('\n') || '-';
  };
  const LUGAR_CORTO = { oficina: 'Oficina', casa: 'Casa', otro: 'Otro lugar', campo: 'Campo', sin_dato: '' };
  const ORIGEN = { kiosco: 'Kiosco', app: 'App', web: 'Web', demo: 'Demo', papel: 'Papel (alterno)' };
  tabla(
    [{ t: 'Fecha', w: 0.17 }, { t: 'Hora', w: 0.13 }, { t: 'Registro', w: 0.13 }, { t: muestraLugar ? 'Origen / lugar' : 'Origen', w: 0.11 }, { t: 'Evidencia', w: 0.38 }, { t: 'Evento', w: 0.08 }],
    checadas.map((e) => ({
      celdas: [
        fecha(e.hora), hora(e.hora), TIPO[e.datos.tipo] ?? e.datos.tipo,
        (e.clase === 'correccion_aprobada' ? 'Corrección' : ORIGEN[e.datos.origen] ?? e.datos.origen ?? '-')
          + (muestraLugar ? `\n${LUGAR_CORTO[lugarDe(e)] ?? ''}` : ''),
        evidencia(e), e.id,
      ],
      color: reemplazadaPor.has(e.id) ? C.tenue : (e.datos.banderas ?? []).length ? C.alerta : C.texto,
    })),
    { tam: 7.8 },
  );
  if (checadas.length === 0) parrafo('Sin registros en el periodo.', { color: C.tenue });

  if (fotos.some((f) => f.bytes)) {
    subtitulo('Fotografías tomadas al registrar');
    nota('Cada fotografía se guarda con su huella SHA-256 en la bitácora al momento del registro. "Verificada" significa que el archivo actual es idéntico al original.');
    const porFila = 4;
    const w = (ancho - (porFila - 1) * 10) / porFila;
    const h = w * 0.75;
    let col = 0;
    for (const f of fotos.filter((x) => x.bytes)) {
      if (col === 0) espacio(h + 34);
      const x = MARGEN + col * (w + 10);
      const y = doc.y;
      try { doc.image(f.bytes, x, y, { fit: [w, h], align: 'center', valign: 'center' }); } catch { doc.rect(x, y, w, h).fill(C.fondo); }
      doc.rect(x, y, w, h).lineWidth(0.5).strokeColor(C.borde).stroke();
      doc.fillColor(f.estado === 'integra' ? C.texto : C.critico).font('Helvetica').fontSize(7)
        .text(`${fecha(f.evento.hora)} ${hora(f.evento.hora)}\n${TIPO[f.evento.datos.tipo]} · ${f.estado === 'integra' ? 'verificada' : 'NO COINCIDE'} · ev. ${f.evento.id}`, x, y + h + 3, { width: w });
      col += 1;
      if (col === porFila) { col = 0; doc.x = MARGEN; doc.y = y + h + 30; } else { doc.y = y; }
    }
    if (col !== 0) { doc.x = MARGEN; doc.y += h + 30; }
  }

  const visitas = eventos.filter((e) => e.clase === 'visita').sort((a, b) => new Date(a.hora) - new Date(b.hora));
  if (visitas.length) {
    subtitulo('Visitas y rondines');
    tabla(
      [{ t: 'Fecha y hora', w: 0.2 }, { t: 'Registro', w: 0.14 }, { t: 'Lugar', w: 0.24 }, { t: 'Evidencia', w: 0.34 }, { t: 'Evento', w: 0.08 }],
      visitas.map((e) => ({
        celdas: [
          fechaHora(e.hora), { llegada: 'Llegada', salida: 'Salida', punto: 'Punto de rondín' }[e.datos.accion],
          [e.datos.lugar_nombre, e.datos.punto_nombre, e.datos.nota].filter(Boolean).join('\n'), evidencia(e), e.id,
        ],
        color: (e.datos.banderas ?? []).length ? C.alerta : C.texto,
      })),
      { tam: 7.8 },
    );
  }

  // ---------- 4. Correcciones ----------
  titulo(4, 'Correcciones e incidencias');
  parrafo('Ningún registro se borra ni se edita. Una corrección se agrega encima con quién la pidió, quién la decidió, cuándo y por qué.');
  doc.moveDown(0.4);
  if (correcciones.length === 0) parrafo('No hubo correcciones en el periodo.', { color: C.tenue });
  else {
    tabla(
      [{ t: 'Solicitud', w: 0.27 }, { t: 'Registro original', w: 0.2 }, { t: 'Corrección', w: 0.2 }, { t: 'Decisión', w: 0.33 }],
      correcciones.map((c) => ({
        celdas: [
          `#${c.id} · ${CATEGORIAS_CORRECCION[c.categoria]}\n${fechaHora(c.solicitada_en)}\nPidió: ${c.solicitado_por}\nMotivo: "${c.motivo}"`,
          c.original ? `${TIPO[c.original.tipo]}\n${fecha(c.original.hora)} ${hora(c.original.hora)}\n(evento ${c.original.id})` : 'No existía (registro faltante)',
          `${TIPO[c.tipo]}\n${fecha(c.hora_propuesta)} ${hora(c.hora_propuesta)}`,
          c.decision ? `${c.estado === 'aprobada' ? 'APROBADA' : 'RECHAZADA'} por ${c.decision.por}\n${fechaHora(c.decision.en)}${c.decision.comentario ? `\n"${c.decision.comentario}"` : ''}\n(evento ${c.decision.evento})` : 'Pendiente de decisión',
        ],
        color: (i) => (i === 3 && c.estado === 'rechazada' ? C.critico : C.texto),
      })),
      { tam: 7.8 },
    );
  }

  subtitulo('Incidencias del periodo');
  parrafo('Faltas, permisos, vacaciones, incapacidades, comisiones y fallas técnicas. Una incidencia no se borra: si se cancela, queda con quién la canceló, cuándo y por qué. De una incapacidad solo se registran fechas, tipo y folio.');
  doc.moveDown(0.4);
  if (incidencias.length === 0) parrafo('No hubo incidencias en el periodo.', { color: C.tenue });
  else {
    tabla(
      [{ t: 'Incidencia', w: 0.27 }, { t: 'Fechas', w: 0.2 }, { t: 'Detalle', w: 0.25 }, { t: 'Estado', w: 0.28 }],
      incidencias.map((i) => ({
        celdas: [
          `${TIPOS_INCIDENCIA[i.tipo]?.nombre ?? i.tipo}\n(evento ${i.id})`,
          i.desde === i.hasta ? fechaCorta(i.desde) : `${fechaCorta(i.desde)} al ${fechaCorta(i.hasta)}`,
          detalleIncidencia(i).replace(/^: /, '') || '-',
          i.cancelada
            ? `CANCELADA por ${i.cancelada.por ?? 'RH'}\n${fechaHora(i.cancelada.en)}${i.cancelada.motivo ? `\n"${i.cancelada.motivo}"` : ''}\n(evento ${i.cancelada.evento})`
            : `Vigente · registró ${i.registrado_por ?? 'RH'}\n${fechaHora(i.en)}`,
        ],
        color: (k) => (k === 3 && i.cancelada ? C.tenue : C.texto),
      })),
      { tam: 7.8 },
    );
  }

  // ---------- 5. Constancias ----------
  titulo(5, 'Constancias de envío, recordatorios y respuestas');
  const DESCR = {
    resumen_enviado: (e) => `Resumen semana ${fechaCorta(e.datos.semana)} generado${e.datos.canal ? ` y enviado por ${canal(e.datos.canal)}` : ''}: ${e.datos.resumen?.ordinarias} h ord., ${e.datos.resumen?.extra_dobles} dobles, ${e.datos.resumen?.extra_triples} triples`,
    recordatorio: (e) => (e.datos.convenio_id ? `Recordatorio ${e.datos.numero} del convenio` : `Recordatorio ${e.datos.numero} del resumen semanal (evento ${e.datos.resumen_id})`),
    firma: (e) => `Confirmó su semana del ${fechaCorta(e.datos.semana)} ${COMO_FIRMO(e)}`,
    objecion: (e) => `Objetó su semana del ${fechaCorta(e.datos.semana)}${e.datos.canal === 'tablet' ? ` en la tablet ${e.datos.centro ?? ''}` : e.datos.canal === 'enlace' ? ' por enlace con su NIP' : e.datos.canal === 'app' ? ' en Mi checador' : ''}: "${e.datos.motivo}"`,
    convenio_enviado: (e) => `Convenio versión ${e.datos.version} listo para firmar`,
    convenio_firmado: (e) => `Firmó el convenio ${COMO_FIRMO(e)}`,
    convenio_rechazado: (e) => `No aceptó el convenio: "${e.datos.motivo}"`,
    correccion_solicitada: (e) => `Solicitud de corrección #${e.id} por ${e.datos.solicitado_por}`,
    correccion_rechazada: (e) => (e.datos.justificada
      ? `Corrección #${e.datos.correccion_id}: ${e.datos.decidido_por} conservó la hora real y registró el permiso`
      : `Corrección #${e.datos.correccion_id} rechazada por ${e.datos.decidido_por}${e.datos.comentario ? `: "${e.datos.comentario}"` : ''}`),
    nota: (e) => ({ alta_empleado: 'Alta en el sistema', cambio_empleado: 'Cambio de datos', baja_empleado: 'Baja', reactivacion_empleado: 'Reactivación', cambio_pin: 'Cambio de PIN', expediente_generado: `Expediente generado (${e.datos.desde} a ${e.datos.hasta}) por ${e.datos.generado_por}`, aviso_mostrado: `Se le mostró en la tablet: ${e.datos.evento === 'convenio_por_firmar' ? 'convenio' : 'semana'} por firmar`, incidencia: `${TIPOS_INCIDENCIA[e.datos.tipo]?.nombre ?? e.datos.tipo} ${e.datos.desde === e.datos.hasta ? `el ${fechaCorta(e.datos.desde)}` : `del ${fechaCorta(e.datos.desde)} al ${fechaCorta(e.datos.hasta)} (${e.datos.dias_habiles} días hábiles)`}${detalleIncidencia(e.datos)} (registró ${e.datos.registrado_por})`, incidencia_cancelada: `${e.datos.registrado_por} canceló la incidencia del evento ${e.datos.incidencia_id}${e.datos.motivo ? `: "${e.datos.motivo}"` : ''}`, vacaciones_ajuste: `${e.datos.registrado_por} ajustó su saldo de vacaciones de ${e.datos.antes} a ${e.datos.despues} días${e.datos.motivo ? `: "${e.datos.motivo}"` : ''}`, retardo_justificado: `Retardo del ${fechaCorta(e.datos.fecha)} con permiso: "${e.datos.motivo}" (autorizó ${e.datos.autorizado_por}${e.datos.registrado_por && e.datos.registrado_por !== e.datos.autorizado_por ? `; registró ${e.datos.registrado_por}` : ''}). La hora real se conserva`, nip_creado: `Creó su NIP de firma (${NIP_DONDE[e.datos.canal] ?? 'con clave temporal de RH'})`, nip_cambiado: `Cambió su NIP de firma (${NIP_DONDE[e.datos.canal] ?? e.datos.canal})`, nip_bloqueado: `NIP de firma bloqueado ${e.datos.minutos} min ${e.datos.canal === 'tablet' ? `en las tablets (intentos en ${e.datos.centro ?? 'la tablet'})` : 'en Mi checador'} por intentos incorrectos`, registros_consultados: `Consultó «Mis registros» (últimos ${e.datos.dias} días) en la tablet con su PIN y NIP`, capacitacion: `Constancia de capacitación: confirmó «${e.datos.frase}» ${e.datos.canal === 'tablet' ? 'en la tablet con su PIN' : 'en Mi checador con su NIP'} (guía ${e.datos.version_guia})`, capacitacion_presencial: `Asistió a la capacitación presencial del ${fechaCorta(e.datos.fecha)} impartida por ${e.datos.instructor}${e.datos.evidencia ? ' (lista de asistencia guardada)' : ''}; registró ${e.datos.registrado_por}`, contrato_ajustado: e.datos.ajustado ? `Contrato ajustado al registro electrónico, fecha ${fechaCorta(e.datos.fecha)}${e.datos.evidencia ? ' (archivo guardado)' : ''}; registró ${e.datos.registrado_por}` : `${e.datos.registrado_por} marcó su contrato como pendiente de ajustar`, registro_alterno: `${e.datos.registrado_por} capturó la bitácora en papel del ${fechaCorta(e.datos.fecha)} (${e.datos.motivo})`, vinculacion_qr_creada: `${e.datos.registrado_por} le mostró un QR para vincular su celular`, dispositivo_vinculado: `Vinculó su celular #${e.datos.dispositivo_id}${e.datos.descripcion ? ` (${e.datos.descripcion})` : ''} ${e.datos.metodo === 'qr' ? 'con el QR de RH' : 'con código'} (IP ${e.datos.ip ?? '-'})`, dispositivo_desvinculado: `Celular #${e.datos.dispositivo_id} desvinculado ${{ rh: `por RH (${e.datos.registrado_por ?? '-'})`, nuevo_celular: 'al vincular otro celular', trabajador: 'por el trabajador' }[e.datos.por] ?? ''}`, notificaciones_activadas: `Activó las notificaciones en su celular #${e.datos.dispositivo_id}`, nip_restablecido: `RH (${e.datos.registrado_por}) restableció su NIP de firma`, enlace_creado: `Enlace de firma generado por ${e.datos.registrado_por} (vence ${fechaCorta(String(e.datos.expira).slice(0, 10))})`, enlace_compartido: `${e.datos.registrado_por} compartió el enlace de firma (${e.datos.medio === 'whatsapp' ? 'por mensaje desde su teléfono' : 'copiado'})`, enlace_bloqueado: `Enlace de firma bloqueado ${e.datos.minutos} min por NIP incorrectos`, enlace_cancelado: 'Enlace de firma cancelado por 10 NIP incorrectos', aviso_pospuesto: `Eligió firmar más tarde (${e.datos.evento === 'convenio_por_firmar' ? 'convenio' : 'semana'})`, aviso_enviado: `${RECORDATORIO[e.datos.evento] ? `${e.datos.registrado_por ?? 'RH'} le recordó ${RECORDATORIO[e.datos.evento]}` : `Aviso "${e.datos.evento}"`}: ${e.datos.resultado === 'enviado' ? `enviado por ${CANAL_AVISO[e.datos.canal] ?? e.datos.canal}` : e.datos.resultado === 'sin_canal' ? 'no tenía notificaciones activas' : 'pendiente; se muestra al registrar'}` }[e.datos.asunto] ?? e.datos.asunto),
  };
  const constancias = [...new Map([...eventos, ...convEventos, ...capEventos].map((e) => [e.id, e])).values()]
    .filter((e) => DESCR[e.clase] && e.clase !== 'checada' && e.clase !== 'correccion_aprobada')
    .sort((a, b) => a.id - b.id);
  if (constancias.length === 0) parrafo('Sin constancias en el periodo.', { color: C.tenue });
  else {
    tabla(
      [{ t: 'Fecha y hora (servidor)', w: 0.24 }, { t: 'Constancia', w: 0.64 }, { t: 'Evento', w: 0.12 }],
      constancias.map((e) => [fechaHora(e.hora_servidor), DESCR[e.clase](e), e.id]),
      { tam: 8 },
    );
  }

  // ---------- 6. NOM-037 ----------
  if (muestraLugar) {
    titulo(6, 'Trabajo a distancia (NOM-037-STPS-2023)');
    parrafo(emp.modalidad === 'hibrido'
      ? 'Modalidad híbrida sin días fijos: en el centro de trabajo registra en el kiosco con foto; fuera de él, desde su dispositivo vinculado con Iniciar, Pausa y Terminar, declarando si está en su domicilio o en otro lugar. Se guarda la dirección IP y el tipo de dispositivo; no se registra la ubicación exacta del domicilio ni se monitorea la pantalla.'
      : 'El registro de este trabajador se realiza desde la web o el celular con las acciones Iniciar, Pausa y Terminar. Se guarda la dirección IP y el tipo de dispositivo; no se registra la ubicación exacta del domicilio ni se monitorea la pantalla.');
    doc.moveDown(0.4);
    claveValor([
      ['Tiempo fuera del centro', `${pctRemoto}% del tiempo laborado en el periodo (${r2(horasRemotas)} de ${r2(totales.total)} h)`],
      ['Distribución', textoLugar || '-'],
      ['Días', textoDias || '-'],
      ['NOM-037', pctRemoto > UMBRAL_NOM037
        ? `APLICA: supera el ${UMBRAL_NOM037}% de trabajo a distancia (art. 330-A LFT)`
        : `No aplica en este periodo: no supera el ${UMBRAL_NOM037}% de trabajo a distancia`],
    ]);
    doc.moveDown(0.4);
    nota('Pendiente en el sistema: padrón de teletrabajadores, inventario de equipo con firma, autoverificación del lugar de trabajo y cuestionario de riesgos psicosociales. Mientras tanto, integrar esa documentación por separado.', C.alerta);
  }

  // ---------- Anexo A ----------
  if (convenio) {
    doc.addPage();
    doc.fillColor(C.acento).font('Helvetica-Bold').fontSize(9).text('ANEXO A', { characterSpacing: 1 });
    doc.fillColor(C.marca).font('Helvetica-Bold').fontSize(18).text('Textos enviados al trabajador').moveDown(0.3);
    nota(`Texto exacto guardado en la bitácora (evento ${convenio.id}) al momento del envío.`);
    for (const d of convenio.datos.documentos) {
      subtitulo(d.titulo);
      doc.fillColor(C.tenue).font('Courier').fontSize(7).text(`SHA-256: ${d.hash}`).moveDown(0.3);
      doc.fillColor(C.texto).font('Helvetica').fontSize(8.5).text(d.texto, { lineGap: 1.5, align: 'justify' });
    }
  }

  // ---------- Anexo B ----------
  doc.addPage();
  doc.fillColor(C.acento).font('Helvetica-Bold').fontSize(9).text('ANEXO B', { characterSpacing: 1 });
  doc.fillColor(C.marca).font('Helvetica-Bold').fontSize(18).text('Verificación de eventos').moveDown(0.3);
  parrafo('Cada evento se identifica con su número y su hash SHA-256, calculado sobre su contenido y el hash del evento anterior de la empresa. '
    + 'Un perito puede recalcular la cadena completa a partir de la base de datos: si algún evento hubiera sido modificado, eliminado o reordenado, '
    + 'su hash o el del siguiente dejaría de coincidir.');
  doc.moveDown(0.4);
  const todos = [...new Map([...eventos, ...convEventos].map((e) => [e.id, e])).values()].sort((a, b) => a.id - b.id);
  tabla(
    [{ t: 'Evento', w: 0.08 }, { t: 'Tipo', w: 0.17 }, { t: 'Hora del servidor', w: 0.21 }, { t: 'Hash SHA-256', w: 0.54, mono: true }],
    todos.map((e) => [e.id, e.clase.replaceAll('_', ' '), fechaHora(e.hora_servidor), e.hash]),
    { tam: 6.5 },
  );

  // ---------- Pie de página ----------
  const rango = doc.bufferedPageRange();
  for (let i = rango.start; i < rango.start + rango.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - MARGEN + 12;
    doc.page.margins.bottom = 0;
    doc.fillColor(C.tenue).font('Helvetica').fontSize(7)
      .text(`${empresa.nombre} · Expediente de ${emp.nombre} · ${fechaCorta(desde)} al ${fechaCorta(hasta)} · Codiwork`, MARGEN, y, { width: ancho * 0.8, lineBreak: false })
      .text(`Página ${i + 1} de ${rango.count}`, MARGEN, y, { width: ancho, align: 'right', lineBreak: false });
  }

  doc.end();
  await terminado;
  const buffer = Buffer.concat(partes);
  const huella = createHash('sha256').update(buffer).digest('hex');

  // Constancia de que este PDF exacto se generó (su huella permite comprobar después que no se modificó).
  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: empresa.id, empleado_id: emp.id, clase: 'nota',
    datos: { asunto: 'expediente_generado', desde, hasta, generado_por: generadoPor, pdf_sha256: huella, paginas: rango.count, eventos_incluidos: todos.length },
  }));

  const slug = emp.nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
  return { buffer, huella, nombreArchivo: `expediente-${emp.numero}-${slug}-${desde}-a-${hasta}.pdf` };
}
