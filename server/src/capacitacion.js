// Capacitación, contratos y panel «Cumplimiento STPS» (lineamientos de la STPS, fase 7).
// Todo queda en la bitácora como notas (nada se edita): la constancia de capacitación de cada trabajador, la
// capacitación presencial que registra RH, y el estado del contrato ajustado al registro electrónico.
// La versión del aviso de privacidad aceptada sale de la firma del convenio, que ya guarda la versión de cada documento.
import { agregarEvento, verificarCadena } from './lib/cadena.js';
import { guardarEvidencia } from './lib/almacen.js';
import { fechaLocal } from './lib/jornada.js';
import { conAntiguedad, diasAclaracion, DIAS_HABILES_ALERTA, noRegistra, tamanoEmpresa } from './cumplimiento.js';
import { estadoConvenios } from './convenios.js';
import { listarCorrecciones } from './servicios.js';
import { guia, VERSION_GUIA } from './documentos/guia.js';
import { VERSION_DOCUMENTOS } from './documentos/convenio.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaReal = (x) => FECHA.test(String(x)) && new Date(`${x}T12:00:00Z`).toISOString().slice(0, 10) === x;
const texto = (v, max) => String(v ?? '').trim().slice(0, max);
const falla = (status, error, extra = {}) => ({ status, error, ...extra });

export const guiaDeEmpresa = (empresa) => guia({ dias: diasAclaracion(empresa) });

// ---------- Constancia de capacitación (el trabajador, con su PIN o NIP) ----------

/**
 * El trabajador terminó la guía y confirma. `version` y `hash` son los de la guía que vio: si ya cambió, que la vuelva a ver.
 * evidencia: { canal: 'tablet' | 'app', metodo: 'pin' | 'nip', ... }.
 */
export async function registrarConstancia(db, empresa, empleado, { version, hash }, evidencia) {
  const g = guiaDeEmpresa(empresa);
  if (version !== g.version || hash !== g.hash) return falla(409, 'La guía cambió mientras la leías. Ábrela de nuevo, por favor.');
  const e = await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: empresa.id, empleado_id: empleado.id, clase: 'nota',
    datos: { asunto: 'capacitacion', modalidad: 'guia', version_guia: g.version, hash_guia: g.hash, frase: g.frase, ...evidencia },
  }));
  return { evento: e.id, hora: e.hora, version: g.version };
}

// ---------- Capacitación presencial (la registra RH) ----------

/** b: { fecha, instructor, tema?, asistentes: [empleado_id], evidencia? (lista firmada, foto o PDF) } */
export async function registrarCapacitacionPresencial(db, empresa, b = {}, usuario) {
  if (!fechaReal(b.fecha)) return falla(400, 'Escribe la fecha de la capacitación');
  if (b.fecha > fechaLocal(new Date(), empresa.zona_horaria)) return falla(400, 'La fecha no puede ser futura');
  const instructor = texto(b.instructor, 120);
  if (!instructor) return falla(400, 'Escribe quién impartió la capacitación');
  const ids = [...new Set((Array.isArray(b.asistentes) ? b.asistentes : []).map(Number).filter(Number.isInteger))];
  if (!ids.length) return falla(400, 'Marca a las personas que asistieron');
  const { rows } = await db.query(`SELECT id FROM empleados WHERE empresa_id = $1 AND id = ANY($2::int[])`, [empresa.id, ids]);
  if (rows.length !== ids.length) return falla(404, 'Hay asistentes que no son de tu empresa');
  let evidencia = null;
  if (b.evidencia) {
    evidencia = await guardarEvidencia(b.evidencia);
    if (!evidencia) return falla(400, 'La lista de asistencia debe ser una foto o un PDF de hasta 2.5 MB');
  }
  const e = await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: empresa.id, clase: 'nota',
    datos: {
      asunto: 'capacitacion_presencial', fecha: b.fecha, instructor, tema: texto(b.tema, 200) || null, asistentes: ids,
      ...(evidencia ? { evidencia } : {}), registrado_por: usuario.nombre,
    },
  }));
  return { evento: e.id, asistentes: ids.length };
}

// ---------- Contrato ajustado al registro electrónico ----------

/** b: { ajustado (bool), fecha (del contrato o convenio modificatorio), evidencia? (archivo del contrato) } */
export async function registrarContrato(db, empresa, empleadoId, b = {}, usuario) {
  const { rows: [emp] } = await db.query(`SELECT id, nombre FROM empleados WHERE id = $1 AND empresa_id = $2`, [empleadoId, empresa.id]);
  if (!emp) return falla(404, 'Trabajador no encontrado');
  const ajustado = b.ajustado !== false;
  if (ajustado && !fechaReal(b.fecha)) return falla(400, 'Escribe la fecha del contrato o del convenio modificatorio');
  if (ajustado && b.fecha > fechaLocal(new Date(), empresa.zona_horaria)) return falla(400, 'La fecha no puede ser futura');
  let evidencia = null;
  if (b.evidencia) {
    evidencia = await guardarEvidencia(b.evidencia);
    if (!evidencia) return falla(400, 'El contrato debe ser un PDF o una foto de hasta 2.5 MB');
  }
  const e = await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: empresa.id, empleado_id: emp.id, clase: 'nota',
    datos: {
      asunto: 'contrato_ajustado', ajustado, fecha: ajustado ? b.fecha : null, nota: texto(b.nota, 300) || null,
      ...(evidencia ? { evidencia } : {}), registrado_por: usuario.nombre,
    },
  }));
  return { evento: e.id };
}

// ---------- Estado por trabajador ----------

/** Capacitación, contrato y aviso de privacidad de cada trabajador activo (o de uno solo). */
export async function estadoTrabajadores(db, empresa, soloEmpleado = null) {
  const { rows: empleados } = await db.query(
    `SELECT id, numero, nombre, curp, puesto, centro_id, exento, registro_voluntario FROM empleados
      WHERE empresa_id = $1 AND activo ${soloEmpleado ? 'AND id = $2' : ''} ORDER BY nombre`,
    soloEmpleado ? [empresa.id, soloEmpleado] : [empresa.id],
  );
  const { rows: notas } = await db.query(
    `SELECT id, empleado_id, hora_servidor, datos FROM bitacora
      WHERE empresa_id = $1 AND clase = 'nota' AND datos->>'asunto' IN ('capacitacion', 'capacitacion_presencial', 'contrato_ajustado')
      ORDER BY id`,
    [empresa.id],
  );
  const { rows: firmas } = await db.query(
    `SELECT empleado_id, hora_servidor, datos FROM bitacora WHERE empresa_id = $1 AND clase = 'convenio_firmado' ORDER BY id`, [empresa.id],
  );
  const convenios = await estadoConvenios(db, empresa.id);
  const capacitacion = new Map();
  const contrato = new Map();
  for (const n of notas) {
    const d = n.datos;
    if (d.asunto === 'capacitacion') {
      capacitacion.set(n.empleado_id, { evento: n.id, fecha: fechaLocal(n.hora_servidor, empresa.zona_horaria), modalidad: 'guia', canal: d.canal, version: d.version_guia });
    } else if (d.asunto === 'capacitacion_presencial') {
      for (const id of d.asistentes) capacitacion.set(id, { evento: n.id, fecha: d.fecha, modalidad: 'presencial', instructor: d.instructor });
    } else {
      contrato.set(n.empleado_id, { evento: n.id, ajustado: d.ajustado, fecha: d.fecha, archivo: Boolean(d.evidencia), registrado_por: d.registrado_por });
    }
  }
  const aviso = new Map();
  for (const f of firmas) {
    const doc = (f.datos.documentos ?? []).find((x) => x.clave === 'aviso_privacidad');
    if (doc) aviso.set(f.empleado_id, { version: doc.version, fecha: fechaLocal(f.hora_servidor, empresa.zona_horaria), vigente: doc.version === VERSION_DOCUMENTOS });
  }
  return empleados.map((e) => ({
    id: e.id, numero: e.numero, nombre: e.nombre, centro_id: e.centro_id,
    registra: !noRegistra(e),
    curp: Boolean(e.curp), puesto: Boolean(e.puesto),
    convenio: convenios.get(e.id)?.estado ?? 'sin_enviar',
    aviso: aviso.get(e.id) ?? null,
    capacitacion: capacitacion.get(e.id) ?? null,
    contrato: contrato.get(e.id) ?? null,
  }));
}

// ---------- Panel «Cumplimiento STPS» ----------

const porcentaje = (n, total) => (total ? Math.round((n / total) * 100) : 100);
const nombres = (lista) => lista.map((t) => t.nombre);

/**
 * Lo que la empresa lleva y lo que le falta. Cada pendiente trae `seccion` (pestaña del panel de RH donde se resuelve)
 * y, si aplica, `ancla` dentro de esta misma pantalla.
 */
export async function panelCumplimiento(db, empresa) {
  const zona = empresa.zona_horaria;
  const hoy = fechaLocal(new Date(), zona);
  const tam = await tamanoEmpresa(db, empresa, hoy);
  const trabajadores = await estadoTrabajadores(db, empresa);
  const registran = trabajadores.filter((t) => t.registra);
  const sinDatos = trabajadores.filter((t) => !t.curp || !t.puesto);
  const sinConvenio = registran.filter((t) => t.convenio !== 'firmado');
  const sinCapacitar = registran.filter((t) => !t.capacitacion);
  const sinContrato = registran.filter((t) => !t.contrato?.ajustado);
  const avisoViejo = registran.filter((t) => t.aviso && !t.aviso.vigente);
  const aclaraciones = (await listarCorrecciones(db, empresa.id, 'pendiente')).map((c) => conAntiguedad(c, zona, hoy));
  const cadena = await verificarCadena(db, empresa.id);

  const pendientes = [];
  const agregar = (codigo, lista, titulo, seccion, accion, ancla = null) => {
    if (lista.length) pendientes.push({ codigo, cuantos: lista.length, titulo, nombres: nombres(lista).slice(0, 8), seccion, ancla, accion });
  };
  if (!cadena.integra) pendientes.push({ codigo: 'bitacora', cuantos: cadena.problemas.length, titulo: 'La verificación de la bitácora encontró alteraciones', nombres: [], seccion: 'integridad', ancla: null, accion: 'Revisar la integridad' });
  agregar('datos', sinDatos, 'Sin CURP o sin puesto', 'empleados', 'Completar en Empleados');
  const atrasadas = aclaraciones.filter((c) => c.atrasada);
  if (aclaraciones.length) {
    pendientes.push({
      codigo: 'aclaraciones', cuantos: aclaraciones.length,
      titulo: atrasadas.length ? `Aclaraciones sin responder (${atrasadas.length} con más de ${DIAS_HABILES_ALERTA} días hábiles)` : 'Aclaraciones sin responder',
      nombres: [...new Set(aclaraciones.map((c) => c.empleado))].slice(0, 8), seccion: 'correcciones', ancla: null, accion: 'Responder en Correcciones',
    });
  }
  agregar('convenio', sinConvenio, 'Sin convenio de registro firmado', 'empleados', 'Enviar o recordar en Empleados');
  agregar('capacitacion', sinCapacitar, 'Sin constancia de capacitación', 'cumplimiento', 'Registrar capacitación presencial', 'capacitacion');
  agregar('contrato', sinContrato, 'Contrato sin ajustar al registro electrónico', 'cumplimiento', 'Registrar contrato', 'trabajadores');
  agregar('aviso', avisoViejo, 'Aceptó una versión anterior del aviso de privacidad', 'empleados', 'Reenviar el convenio en Empleados');

  return {
    hoy,
    empresa: {
      categoria: tam.vigente.categoria, etiqueta: tam.vigente.etiqueta, rango: tam.vigente.rango, desde: tam.vigente.desde,
      voluntaria: tam.vigente.voluntaria, obligatoria_hoy: tam.vigente.obligatoria_hoy, dias_restantes: tam.vigente.dias_restantes,
      conteo: tam.vigente.conteo, criterio: tam.criterio,
    },
    totales: { activos: trabajadores.length, registran: registran.length },
    porcentajes: {
      curp_y_puesto: porcentaje(trabajadores.length - sinDatos.length, trabajadores.length),
      convenio: porcentaje(registran.length - sinConvenio.length, registran.length),
      capacitacion: porcentaje(registran.length - sinCapacitar.length, registran.length),
      contrato: porcentaje(registran.length - sinContrato.length, registran.length),
    },
    aclaraciones: {
      pendientes: aclaraciones.length, atrasadas: atrasadas.length,
      mas_antigua_dias_habiles: aclaraciones.reduce((m, c) => Math.max(m, c.dias_habiles ?? 0), 0),
    },
    bitacora: { integra: cadena.integra, eventos: cadena.total, problemas: cadena.problemas.length },
    guia: { version: VERSION_GUIA },
    aviso_vigente: VERSION_DOCUMENTOS,
    pendientes,
    trabajadores,
  };
}

/** Capacitaciones presenciales registradas (las más recientes primero). */
export async function capacitacionesPresenciales(db, empresaId) {
  const { rows } = await db.query(
    `SELECT id, hora_servidor, datos FROM bitacora WHERE empresa_id = $1 AND clase = 'nota' AND datos->>'asunto' = 'capacitacion_presencial'
      ORDER BY id DESC LIMIT 50`,
    [empresaId],
  );
  return rows.map((r) => ({
    evento: r.id, fecha: r.datos.fecha, instructor: r.datos.instructor, tema: r.datos.tema, asistentes: r.datos.asistentes.length,
    lista: Boolean(r.datos.evidencia), registrado_por: r.datos.registrado_por, registrado_en: r.hora_servidor,
  }));
}
