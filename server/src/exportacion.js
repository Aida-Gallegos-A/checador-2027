// Exportación del registro de jornada (lineamientos de la STPS): JSON, CSV (jornadas, incidencias e historial de
// cambios) y PDF, con filtros por centro de trabajo, trabajador y periodo; y el «Documento para la autoridad»: un ZIP
// con todo eso y un manifiesto SHA-256 de cada archivo, que queda registrado en la bitácora.
// Siempre es de una sola empresa: la de la sesión. El formato está documentado en docs/exportacion.md.
import { createHash } from 'node:crypto';
import PDFDocument from 'pdfkit';
import { agregarEvento, verificarCadena } from './lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, JORNADA_DIARIA, lunesDe, sumarDias } from './lib/jornada.js';
import { CATEGORIAS_CORRECCION, TIPOS_INCAPACIDAD, TIPOS_INCIDENCIA } from './lib/incidencias.js';
import { MOTIVOS_EXENCION } from './lib/tamano.js';
import { csv } from './respaldos.js';
import { estadoFirmas, historialIncidencias, semanasDeEmpleados } from './servicios.js';
import { crearZip } from './lib/zip.js';

/** Versión del formato. Cambia el número mayor si se quita o cambia un campo; el menor si solo se agregan. */
export const SCHEMA_VERSION = '1.1';
export const PERIODO_MAX_DIAS = 400;

const sha = (b) => createHash('sha256').update(b).digest('hex');
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaReal = (x) => FECHA.test(String(x)) && new Date(`${x}T12:00:00Z`).toISOString().slice(0, 10) === x;

/** Cambios de datos que van al historial: los hechos desde el inicio del periodo hasta que se genera. */
const CAMBIOS = ['alta_empleado', 'cambio_empleado', 'baja_empleado', 'reactivacion_empleado', 'cambio_empresa', 'cambio_centro', 'cambio_tamano', 'vacaciones_ajuste'];

/**
 * Lee y valida los filtros. Devuelve { filtros } o { status, error }. Centro y trabajador tienen que ser de la empresa.
 */
export async function leerFiltros(db, empresa, q = {}) {
  const { desde, hasta } = q;
  if (!fechaReal(desde) || !fechaReal(hasta) || desde > hasta) return { status: 400, error: 'Indica el periodo: desde y hasta (AAAA-MM-DD)' };
  if (sumarDias(desde, PERIODO_MAX_DIAS) < hasta) return { status: 400, error: `El periodo máximo es de ${PERIODO_MAX_DIAS} días` };
  const filtros = { desde, hasta, centro: null, empleado: null };
  if (q.centro_id !== undefined && q.centro_id !== '' && q.centro_id !== null) {
    const { rows: [c] } = await db.query(`SELECT id, nombre, registro_patronal FROM centros WHERE id = $1 AND empresa_id = $2`, [Number(q.centro_id), empresa.id]);
    if (!c) return { status: 404, error: 'Centro de trabajo no encontrado' };
    filtros.centro = c;
  }
  if (q.empleado_id !== undefined && q.empleado_id !== '' && q.empleado_id !== null) {
    const { rows: [e] } = await db.query(`SELECT id, nombre FROM empleados WHERE id = $1 AND empresa_id = $2`, [Number(q.empleado_id), empresa.id]);
    if (!e) return { status: 404, error: 'Trabajador no encontrado' };
    filtros.empleado = e;
  }
  return { filtros };
}

/** Todo lo exportable del periodo, ya filtrado. Es la base de los cuatro formatos. */
export async function datosExportacion(db, empresa, filtros) {
  const z = empresa.zona_horaria;
  const { desde, hasta } = filtros;
  const ini = inicioDelDiaLocal(desde, z);
  const fin = inicioDelDiaLocal(sumarDias(hasta, 1), z);
  const local = (h) => (h ? new Date(h).toLocaleString('sv-SE', { timeZone: z }) : null);
  const horaHM = (h) => (h ? new Date(h).toLocaleTimeString('en-GB', { timeZone: z, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : null);

  // Trabajadores: activos, o dados de baja que tengan registros en el periodo.
  const { rows: todos } = await db.query(
    `SELECT e.id, e.numero, e.nombre, e.curp, e.puesto, e.modalidad, e.tipo_jornada, e.hora_entrada, e.dias_descanso, e.fecha_ingreso, e.creado_en, e.activo,
            e.exento, e.motivo_exencion, e.registro_voluntario, e.centro_id, c.nombre AS centro, c.registro_patronal AS registro_centro,
            EXISTS (SELECT 1 FROM bitacora b WHERE b.empresa_id = e.empresa_id AND b.empleado_id = e.id AND b.clase IN ('checada', 'correccion_aprobada') AND b.hora >= $2 AND b.hora < $3) AS con_registros
       FROM empleados e LEFT JOIN centros c ON c.id = e.centro_id AND c.empresa_id = e.empresa_id
      WHERE e.empresa_id = $1 ORDER BY e.numero, e.nombre`,
    [empresa.id, ini, fin],
  );
  const empleados = todos.filter((e) => (e.activo || e.con_registros)
    && (!filtros.centro || e.centro_id === filtros.centro.id)
    && (!filtros.empleado || e.id === filtros.empleado.id));
  const ids = empleados.map((e) => e.id);

  // Semanas que cubren el periodo; de cada una se toman solo los días dentro del periodo.
  const lunesLista = [];
  for (let l = lunesDe(desde); l <= hasta; l = sumarDias(l, 7)) lunesLista.push(l);
  const trabajadores = empleados.map((e) => ({
    id: e.id, numero: e.numero, nombre: e.nombre, curp: e.curp ?? null, puesto: e.puesto ?? null,
    centro: e.centro ?? null, registro_patronal: e.registro_centro ?? empresa.registro_patronal ?? null,
    modalidad: e.modalidad, tipo_jornada: e.tipo_jornada, activo: e.activo,
    registro: e.exento ? 'voluntario' : 'obligatorio',
    exencion: e.exento ? { motivo: e.motivo_exencion, nombre: MOTIVOS_EXENCION[e.motivo_exencion] ?? e.motivo_exencion, registra: e.registro_voluntario } : null,
    jornadas: [], semanas: [],
  }));
  const porId = new Map(trabajadores.map((t) => [t.id, t]));
  for (const lunes of lunesLista) {
    if (!empleados.length) break;
    const semanas = await semanasDeEmpleados(db, empresa, empleados, lunes);
    const firmas = await estadoFirmas(db, empresa.id, lunes);
    for (const s of semanas) {
      const t = porId.get(s.empleado.id);
      const diariaMin = (JORNADA_DIARIA[s.empleado.tipo_jornada] ?? 8) * 60;
      const dentro = (f) => f >= desde && f <= hasta;
      const ausencia = new Map(s.ausencias.filter((a) => TIPOS_INCIDENCIA[a.tipo] || a.tipo === 'falta_por_validar').map((a) => [a.fecha, a]));
      for (const j of s.jornadas.filter((x) => dentro(x.fecha))) {
        const cats = [...new Set(j.checadas.filter((id) => s.categorias?.has(id)).map((id) => s.categorias.get(id)))];
        t.jornadas.push({
          fecha: j.fecha, inicio: horaHM(j.entrada), termino: j.incompleta ? null : horaHM(j.salida),
          descanso_min: j.minutosComida, trabajado_min: j.minutosTrabajados,
          ordinarias_min: Math.min(j.minutosTrabajados, diariaMin), excedente_diario_min: Math.max(0, j.minutosTrabajados - diariaMin),
          retardo_min: j.retardo_min ?? null, retardo_con_permiso: Boolean(j.retardo_min && j.justificacion),
          incompleta: j.incompleta, correcciones: cats, incidencia: ausencia.get(j.fecha)?.tipo ?? null,
          dia_descanso: Boolean(j.dia_descanso), festivo: j.festivo ?? null,
        });
      }
      for (const a of [...ausencia.values()].filter((x) => dentro(x.fecha) && !x.trabajo)) {
        t.jornadas.push({
          fecha: a.fecha, inicio: null, termino: null, descanso_min: 0, trabajado_min: 0, ordinarias_min: 0, excedente_diario_min: 0,
          retardo_min: null, retardo_con_permiso: false, incompleta: false, correcciones: [], incidencia: a.tipo, dia_descanso: false, festivo: null,
        });
      }
      const f = firmas.get(s.empleado.id);
      t.semanas.push({
        lunes, domingo: s.domingo, completa_en_periodo: lunes >= desde && s.domingo <= hasta,
        dias: s.semana.dias, horas_totales: s.semana.total, horas_ordinarias: s.semana.ordinarias,
        extra_dobles: s.semana.extraDobles, extra_triples: s.semana.extraTriples, tope_semanal: s.semana.regla.topeSemanal,
        firma: f ? { estado: f.estado, respondido_en: local(f.respondido_en), canal: f.canal ?? null } : { estado: 'sin_enviar' },
      });
    }
  }
  for (const t of trabajadores) t.jornadas.sort((a, b) => a.fecha.localeCompare(b.fecha));

  // Registros tal como están en la bitácora (las correcciones dicen a quién reemplazan).
  const { rows: eventos } = ids.length ? await db.query(
    `SELECT id, empleado_id, clase, hora, hora_servidor, datos, hash FROM bitacora
      WHERE empresa_id = $1 AND empleado_id = ANY($2::int[]) AND clase IN ('checada', 'correccion_aprobada') AND hora >= $3 AND hora < $4
      ORDER BY hora, id`,
    [empresa.id, ids, ini, fin],
  ) : { rows: [] };
  const registros = eventos.map((e) => ({
    evento: e.id, trabajador_id: e.empleado_id, tipo: e.datos.tipo, hora_local: local(e.hora), hora_servidor: local(e.hora_servidor),
    origen: e.clase === 'correccion_aprobada' ? 'correccion' : e.datos.origen ?? null, reemplaza_a: e.datos.reemplaza ?? null,
    lugar: e.datos.lugar ?? null, banderas: e.datos.banderas ?? [], huella: e.hash,
    // 1.1: cómo llegó el registro cuando no fue en línea.
    sin_conexion: e.datos.sin_conexion === true, hora_dispositivo: e.datos.hora_dispositivo ? local(new Date(e.datos.hora_dispositivo)) : null,
    alterno: e.datos.alterno ? {
      motivo: e.datos.captura?.motivo ?? null, hoja_llenada: e.datos.captura?.generado_en ? local(new Date(e.datos.captura.generado_en)) : null,
      capturado_por: e.datos.captura?.capturado_por ?? null, dias_atraso: e.datos.captura?.dias_atraso ?? null,
      autorizado_por: e.datos.captura?.autorizado_por ?? null, evidencia_sha256: e.datos.evidencia?.foto_sha256 ?? null,
    } : null,
  }));

  // Incidencias, también las canceladas. De una incapacidad: fechas, tipo y folio, nada más.
  const incidencias = [];
  for (const id of ids) {
    for (const i of await historialIncidencias(db, empresa.id, desde, hasta, id)) {
      incidencias.push({
        evento: i.id, trabajador_id: id, tipo: i.tipo, nombre: TIPOS_INCIDENCIA[i.tipo]?.nombre ?? i.tipo, desde: i.desde, hasta: i.hasta,
        nota: i.motivo ?? null, tipo_incapacidad: i.tipo_incapacidad ?? null, folio: i.folio ?? null,
        registrado_por: i.registrado_por, registrado_en: local(i.en),
        cancelada: i.cancelada ? { evento: i.cancelada.evento, en: local(i.cancelada.en), por: i.cancelada.por, motivo: i.cancelada.motivo } : null,
      });
    }
  }

  // Historial de cambios: correcciones de registros del periodo (aunque se decidieran después), cancelaciones de
  // incidencias del periodo, retardos justificados del periodo y cambios de datos desde el inicio del periodo.
  const { rows: notas } = await db.query(
    `SELECT n.id, n.empleado_id, n.clase, n.hora, n.hora_servidor, n.datos, o.hora AS hora_original
       FROM bitacora n
       LEFT JOIN bitacora o ON o.id = (n.datos->>'reemplaza')::int AND o.empresa_id = n.empresa_id
       LEFT JOIN bitacora s ON n.clase IN ('correccion_aprobada', 'correccion_rechazada') AND s.id = (n.datos->>'correccion_id')::int AND s.empresa_id = n.empresa_id
       LEFT JOIN bitacora i ON n.clase = 'nota' AND n.datos->>'asunto' = 'incidencia_cancelada' AND i.id = (n.datos->>'incidencia_id')::int AND i.empresa_id = n.empresa_id
      WHERE n.empresa_id = $1 AND (n.empleado_id IS NULL OR n.empleado_id = ANY($5::int[]))
        AND ((n.clase IN ('correccion_aprobada', 'correccion_rechazada') AND s.hora >= $2 AND s.hora < $3)
          OR (i.id IS NOT NULL AND i.datos->>'desde' <= $7 AND i.datos->>'hasta' >= $6)
          OR (n.clase = 'nota' AND n.datos->>'asunto' = 'retardo_justificado' AND n.datos->>'fecha' BETWEEN $6 AND $7)
          OR (n.clase = 'nota' AND n.datos->>'asunto' = ANY($4::text[]) AND n.hora_servidor >= $2))
      ORDER BY n.id`,
    [empresa.id, ini, fin, CAMBIOS, ids, desde, hasta],
  );
  const conFiltro = filtros.empleado || filtros.centro;
  const cambios = [];
  const texto = (v) => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));
  for (const n of notas) {
    if (n.empleado_id === null && conFiltro && n.datos.asunto !== 'cambio_centro') continue;
    if (n.datos.asunto === 'cambio_centro' && filtros.centro && n.datos.centro_id !== filtros.centro.id) continue;
    if (n.datos.asunto === 'cambio_centro' && filtros.empleado) continue;
    const base = { evento: n.id, fecha_hora: local(n.hora_servidor), trabajador_id: n.empleado_id };
    if (n.clase !== 'nota') {
      cambios.push({
        ...base, tipo: n.clase, categoria: CATEGORIAS_CORRECCION[n.datos.categoria] ? n.datos.categoria : null, campo: n.datos.tipo,
        antes: n.hora_original ? local(n.hora_original) : null, despues: n.clase === 'correccion_aprobada' ? local(n.hora) : null,
        motivo: n.datos.motivo ?? null, por: n.datos.decidido_por ?? null, comentario: n.datos.comentario ?? null,
      });
      continue;
    }
    const por = n.datos.registrado_por ?? n.datos.autorizado_por ?? null;
    if (n.datos.cambios && typeof n.datos.cambios === 'object') {
      for (const [campo, v] of Object.entries(n.datos.cambios)) {
        cambios.push({ ...base, tipo: n.datos.asunto, categoria: null, campo, antes: texto(v?.antes), despues: texto(v?.despues), motivo: n.datos.motivo ?? n.datos.nota ?? null, por, comentario: null });
      }
    } else {
      const { asunto, registrado_por: _r, ...resto } = n.datos;
      cambios.push({ ...base, tipo: asunto, categoria: null, campo: null, antes: null, despues: texto(resto), motivo: n.datos.motivo ?? null, por, comentario: null });
    }
  }

  const cadena = await verificarCadena(db, empresa.id);
  return {
    schema_version: SCHEMA_VERSION,
    generado_en: new Date().toISOString(),
    zona_horaria: z,
    empresa: { razon_social: empresa.nombre, rfc: empresa.rfc ?? null, registro_patronal: empresa.registro_patronal ?? null },
    filtros: {
      desde, hasta,
      centro: filtros.centro ? { id: filtros.centro.id, nombre: filtros.centro.nombre } : null,
      trabajador: filtros.empleado ? { id: filtros.empleado.id, nombre: filtros.empleado.nombre } : null,
    },
    trabajadores, registros, incidencias, cambios,
    integridad: { eventos_verificados: cadena.total, cadena_integra: cadena.integra, ultimo_hash: cadena.ultimo_hash },
  };
}

// ---------- CSV (UTF-8 con BOM, se abren con Excel) ----------

const nombreDe = (d) => new Map(d.trabajadores.map((t) => [t.id, t]));
const si = (b) => (b ? 'sí' : 'no');

export function csvJornadas(d) {
  return csv([
    ['numero', 'trabajador', 'curp', 'puesto', 'centro', 'registro_patronal', 'registro', 'fecha', 'inicio', 'termino', 'descanso_min', 'trabajado_min',
      'ordinarias_min', 'excedente_diario_min', 'retardo_min', 'retardo_con_permiso', 'sin_salida', 'correcciones', 'incidencia', 'dia_descanso', 'festivo'],
    ...d.trabajadores.flatMap((t) => t.jornadas.map((j) => [
      t.numero, t.nombre, t.curp, t.puesto, t.centro, t.registro_patronal, t.registro, j.fecha, j.inicio, j.termino, j.descanso_min, j.trabajado_min,
      j.ordinarias_min, j.excedente_diario_min, j.retardo_min, si(j.retardo_con_permiso), si(j.incompleta),
      j.correcciones.map((c) => CATEGORIAS_CORRECCION[c] ?? c).join('; '), j.incidencia ? TIPOS_INCIDENCIA[j.incidencia]?.nombre ?? 'Falta por validar' : '',
      si(j.dia_descanso), j.festivo,
    ])),
  ]);
}

export function csvIncidencias(d) {
  const t = nombreDe(d);
  return csv([
    ['evento', 'numero', 'trabajador', 'curp', 'tipo', 'desde', 'hasta', 'nota', 'tipo_incapacidad', 'folio', 'registrado_por', 'registrado_en', 'estado', 'cancelada_en', 'cancelada_por', 'motivo_cancelacion'],
    ...d.incidencias.map((i) => [
      i.evento, t.get(i.trabajador_id)?.numero, t.get(i.trabajador_id)?.nombre, t.get(i.trabajador_id)?.curp, i.nombre, i.desde, i.hasta, i.nota,
      TIPOS_INCAPACIDAD[i.tipo_incapacidad] ?? '', i.folio, i.registrado_por, i.registrado_en, i.cancelada ? 'cancelada' : 'vigente',
      i.cancelada?.en, i.cancelada?.por, i.cancelada?.motivo,
    ]),
  ]);
}

export function csvCambios(d) {
  const t = nombreDe(d);
  return csv([
    ['evento', 'fecha_hora', 'numero', 'trabajador', 'tipo', 'categoria', 'campo', 'antes', 'despues', 'motivo', 'por', 'comentario'],
    ...d.cambios.map((c) => [
      c.evento, c.fecha_hora, t.get(c.trabajador_id)?.numero, t.get(c.trabajador_id)?.nombre ?? (c.trabajador_id ? `#${c.trabajador_id}` : 'Empresa'),
      c.tipo, CATEGORIAS_CORRECCION[c.categoria] ?? '', c.campo, c.antes, c.despues, c.motivo, c.por, c.comentario,
    ]),
  ]);
}

// ---------- PDF ----------

const C = { marca: '#123D33', texto: '#18211E', tenue: '#5D6964', borde: '#DFE5E1', fondo: '#F3F6F4', critico: '#B42318' };
const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const fechaCorta = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });

/** PDF legible del registro de jornada del periodo: un apartado por trabajador. */
export function pdfRegistro(d) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 40, info: { Title: 'Registro electrónico de jornada', Author: 'Codiwork' } });
    const partes = [];
    doc.on('data', (b) => partes.push(b));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);
    const ancho = doc.page.width - 80;
    const nuevaPaginaSi = (alto) => { if (doc.y + alto > doc.page.height - 50) doc.addPage(); };
    const fila = (celdas, anchos, { negrita = false, fondo = null } = {}) => {
      nuevaPaginaSi(16);
      const y = doc.y;
      if (fondo) doc.rect(40, y - 2, ancho, 14).fill(fondo);
      let x = 40;
      doc.fillColor(C.texto).font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
      celdas.forEach((c, i) => { doc.text(String(c ?? ''), x + 2, y, { width: anchos[i] * ancho - 4, lineBreak: false, ellipsis: true }); x += anchos[i] * ancho; });
      doc.x = 40; doc.y = y + 13;
    };

    doc.fillColor(C.marca).font('Helvetica-Bold').fontSize(16).text('Registro electrónico de jornada laboral');
    doc.fillColor(C.texto).font('Helvetica').fontSize(9)
      .text(`${d.empresa.razon_social} · RFC ${d.empresa.rfc ?? '-'} · Registro patronal ${d.empresa.registro_patronal ?? '-'}`)
      .text(`Periodo: ${fechaCorta(d.filtros.desde)} al ${fechaCorta(d.filtros.hasta)}${d.filtros.centro ? ` · Centro: ${d.filtros.centro.nombre}` : ''}${d.filtros.trabajador ? ` · Trabajador: ${d.filtros.trabajador.nombre}` : ''}`)
      .text(`Generado: ${new Date(d.generado_en).toLocaleString('es-MX', { timeZone: d.zona_horaria })} (${d.zona_horaria}) · Formato ${d.schema_version}`);
    doc.moveDown(0.3).fillColor(d.integridad.cadena_integra ? C.marca : C.critico).font('Helvetica-Bold')
      .text(d.integridad.cadena_integra
        ? `Bitácora íntegra: ${d.integridad.eventos_verificados} eventos verificados; ningún registro fue alterado ni borrado.`
        : 'ATENCIÓN: la verificación de la bitácora encontró alteraciones.');
    doc.font('Courier').fontSize(6.5).fillColor(C.tenue).text(`Último hash: ${d.integridad.ultimo_hash}`);
    doc.moveDown(0.6);

    const ANCHOS = [0.17, 0.08, 0.08, 0.08, 0.09, 0.09, 0.09, 0.08, 0.24];
    const incid = (t) => d.incidencias.filter((i) => i.trabajador_id === t.id);
    if (!d.trabajadores.length) doc.font('Helvetica').fontSize(10).fillColor(C.tenue).text('No hay trabajadores con esos filtros.');
    for (const t of d.trabajadores) {
      nuevaPaginaSi(80);
      doc.moveDown(0.4).fillColor(C.marca).font('Helvetica-Bold').fontSize(11).text(`${t.numero} · ${t.nombre}`);
      doc.fillColor(C.texto).font('Helvetica').fontSize(8)
        .text(`CURP ${t.curp ?? 'sin capturar'} · Puesto ${t.puesto ?? '-'} · Centro ${t.centro ?? '-'} · Registro patronal ${t.registro_patronal ?? '-'} · Registro ${t.registro === 'voluntario' ? `voluntario (exento: ${t.exencion?.nombre ?? ''})` : 'obligatorio'}${t.activo ? '' : ' · DADO DE BAJA'}`);
      doc.moveDown(0.3);
      fila(['Fecha', 'Inicio', 'Término', 'Descanso', 'Trabajado', 'Ordinario', 'Excedente', 'Retardo', 'Incidencia / corrección'], ANCHOS, { negrita: true, fondo: C.fondo });
      for (const j of t.jornadas) {
        fila([
          fechaCorta(j.fecha), j.inicio ?? '-', j.termino ?? (j.inicio ? 'sin salida' : '-'), hm(j.descanso_min), hm(j.trabajado_min), hm(j.ordinarias_min),
          j.excedente_diario_min ? hm(j.excedente_diario_min) : '-', j.retardo_min ? `${j.retardo_min} min${j.retardo_con_permiso ? ' (permiso)' : ''}` : '-',
          [j.incidencia ? TIPOS_INCIDENCIA[j.incidencia]?.nombre ?? 'Falta por validar' : null, ...j.correcciones.map((c) => CATEGORIAS_CORRECCION[c])].filter(Boolean).join('; ') || '-',
        ], ANCHOS);
      }
      if (!t.jornadas.length) fila(['Sin registros en el periodo'], [1]);
      doc.moveDown(0.3);
      for (const s of t.semanas.filter((x) => x.dias || x.firma.estado !== 'sin_enviar')) {
        nuevaPaginaSi(14);
        doc.font('Helvetica').fontSize(7.5).fillColor(C.tenue)
          .text(`Semana del ${fechaCorta(s.lunes)}: ${s.horas_ordinarias} h ordinarias · ${s.extra_dobles} h extra dobles · ${s.extra_triples} h extra triples (tope ${s.tope_semanal} h) · firma: ${s.firma.estado.replaceAll('_', ' ')}${s.completa_en_periodo ? '' : ' · semana parcial en el periodo'}`);
      }
      for (const i of incid(t)) {
        nuevaPaginaSi(14);
        const det = i.tipo === 'incapacidad' ? [TIPOS_INCAPACIDAD[i.tipo_incapacidad], i.folio ? `folio ${i.folio}` : null].filter(Boolean).join(', ') : i.nota;
        doc.font('Helvetica').fontSize(7.5).fillColor(i.cancelada ? C.tenue : C.texto)
          .text(`Incidencia: ${i.nombre} ${i.desde === i.hasta ? fechaCorta(i.desde) : `del ${fechaCorta(i.desde)} al ${fechaCorta(i.hasta)}`}${det ? ` (${det})` : ''}${i.cancelada ? ` · CANCELADA por ${i.cancelada.por ?? 'RH'}: "${i.cancelada.motivo ?? ''}"` : ''}`);
      }
    }
    doc.moveDown(0.8).font('Helvetica').fontSize(7.5).fillColor(C.tenue)
      .text('Horas en hora local del centro de trabajo, asignadas por el servidor. "Ordinario" es lo trabajado hasta la jornada diaria; las horas extra (dobles y triples) se calculan por semana conforme a la LFT. Las correcciones se agregan sin borrar el registro original; el detalle está en historial_cambios.csv.');
    doc.end();
  });
}

// ---------- Documento para la autoridad ----------

/**
 * Arma los archivos y su manifiesto, registra la entrega en la bitácora (con la huella del manifiesto) y escribe el
 * ZIP en `salida`. El manifiesto lleva el SHA-256 de cada archivo: cualquiera puede comprobar que no se modificaron.
 */
export async function documentoAutoridad(db, empresa, filtros, { generadoPor, motivo }, crearSalida) {
  const d = await datosExportacion(db, empresa, filtros);
  const archivos = {
    'registro_jornada.json': Buffer.from(JSON.stringify(d, null, 1)),
    'jornadas.csv': Buffer.from(csvJornadas(d)),
    'incidencias.csv': Buffer.from(csvIncidencias(d)),
    'historial_cambios.csv': Buffer.from(csvCambios(d)),
    'registro_jornada.pdf': await pdfRegistro(d),
  };
  const manifiesto = {
    formato: 'codiwork-documento-autoridad', schema_version: SCHEMA_VERSION, generado_en: d.generado_en, empresa: d.empresa, filtros: d.filtros,
    motivo: motivo ?? null, generado_por: generadoPor, integridad: d.integridad,
    archivos: Object.fromEntries(Object.entries(archivos).map(([n, b]) => [n, { sha256: sha(b), bytes: b.length }])),
  };
  const textoManifiesto = Buffer.from(JSON.stringify(manifiesto, null, 1));
  const huella = sha(textoManifiesto);
  const evento = await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: empresa.id, clase: 'nota',
    datos: {
      asunto: 'documento_autoridad', filtros: { desde: filtros.desde, hasta: filtros.hasta, centro_id: filtros.centro?.id ?? null, empleado_id: filtros.empleado?.id ?? null },
      motivo: motivo ?? null, hash_manifiesto: huella, archivos: manifiesto.archivos, registrado_por: generadoPor,
    },
  }));
  const leeme = [
    `Documento para la autoridad · ${d.empresa.razon_social}`,
    `Periodo: ${filtros.desde} al ${filtros.hasta}${filtros.centro ? ` · Centro: ${filtros.centro.nombre}` : ''}${filtros.empleado ? ` · Trabajador: ${filtros.empleado.nombre}` : ''}`,
    `Generado: ${new Date(d.generado_en).toLocaleString('es-MX', { timeZone: d.zona_horaria })} por ${generadoPor}${motivo ? ` · Motivo: ${motivo}` : ''}`,
    '',
    'registro_jornada.pdf    el registro legible, un apartado por trabajador',
    'registro_jornada.json   los mismos datos en formato estructurado (ver schema_version)',
    'jornadas.csv            un renglón por trabajador y día; se abre con Excel',
    'incidencias.csv         faltas, permisos, vacaciones, incapacidades (solo tipo y folio), comisiones y fallas técnicas',
    'historial_cambios.csv   cambios de datos y correcciones de registros: antes, después, quién y cuándo',
    'manifiesto.json         huella SHA-256 de cada archivo',
    '',
    `Huella SHA-256 de manifiesto.json: ${huella}`,
    `Esta entrega quedó registrada en la bitácora de Codiwork (evento ${evento.id}) con esa huella. Para comprobar que nada cambió, calcule el SHA-256 de cada archivo y compárelo con el manifiesto.`,
    `Bitácora: ${d.integridad.eventos_verificados} eventos verificados, cadena ${d.integridad.cadena_integra ? 'ÍNTEGRA' : 'CON ALTERACIONES'}.`,
    'Contiene datos personales.',
  ].join('\r\n');
  const zip = crearZip(await crearSalida({ huella, evento: evento.id }));
  for (const [n, b] of Object.entries(archivos)) await zip.agregar(n, b);
  await zip.agregar('manifiesto.json', textoManifiesto);
  await zip.agregar('LEEME.txt', Buffer.from(leeme));
  await zip.terminar();
  return { evento: evento.id, huella, archivos: manifiesto.archivos };
}
