// Firma de la semana y del convenio: las mismas reglas por cualquier canal (enlace con código, tablet, enlace con NIP, app).
// Lo que cambia por canal es cómo se identificó a la persona; eso va en `evidencia`.
import { agregarEvento } from './cadena.js';
import { convenioParaFirmar, estadoConvenios } from '../convenios.js';
import { armarResumen, huellaResumen, obtenerEmpresa, resumenParaFirmar, semanasDeEmpleados } from '../servicios.js';

const error = (status, mensaje) => ({ status, error: mensaje });

/** ¿Los registros siguen como cuando se envió el resumen? Si no, no se firma uno viejo. */
export async function resumenVigente(db, resumen) {
  const version = resumen.datos.resumen?.version;
  if (!(version >= 2)) return true;
  const empresa = await obtenerEmpresa(db, resumen.empresa_id);
  const { rows: [emp] } = await db.query(
    `SELECT id, nombre, tipo_jornada, hora_entrada, dias_descanso, modalidad, fecha_ingreso, creado_en FROM empleados WHERE id = $1`, [resumen.empleado_id],
  );
  const [s] = await semanasDeEmpleados(db, empresa, [emp], resumen.datos.semana);
  return huellaResumen(armarResumen(s, empresa.zona_horaria, version)) === resumen.datos.hash_resumen;
}

/** El resumen, solo si es de esa persona y de esa empresa, y todavía se puede responder. */
export async function resumenDe(db, { empresaId, empleadoId, resumenId }) {
  const r = Number.isInteger(resumenId) ? await resumenParaFirmar(db, resumenId) : null;
  if (!r || r.empresa_id !== empresaId || r.empleado_id !== empleadoId) return error(404, 'No encontrado');
  if (r.reemplazado) return error(409, 'Este resumen fue reemplazado por uno más reciente');
  if (r.respondido) return error(409, 'Esta semana ya fue respondida');
  return { resumen: r };
}

export async function firmarSemana(db, resumen, evidencia) {
  if (!await resumenVigente(db, resumen)) return error(409, 'Tus registros cambiaron después de este envío. RH te mandará el resumen actualizado.');
  const evento = await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: resumen.empresa_id, empleado_id: resumen.empleado_id, clase: 'firma',
    datos: {
      resumen_id: resumen.id, semana: resumen.datos.semana,
      hash_resumen: resumen.datos.hash_resumen, version_resumen: resumen.datos.resumen?.version ?? 1, // lo que firmó, exactamente
      acepto_detalle: true, ...evidencia,
    },
  }));
  return { evento };
}

export async function objetarSemana(db, resumen, motivo, evidencia) {
  const m = String(motivo ?? '').trim();
  if (!m) return error(400, 'Escribe qué no cuadra');
  const evento = await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: resumen.empresa_id, empleado_id: resumen.empleado_id, clase: 'objecion',
    datos: { resumen_id: resumen.id, semana: resumen.datos.semana, hash_resumen: resumen.datos.hash_resumen, motivo: m.slice(0, 2000), ...evidencia },
  }));
  return { evento };
}

/** El convenio pendiente, solo si es de esa persona y de esa empresa. */
export async function convenioDe(db, { empresaId, empleadoId, convenioId }) {
  const c = Number.isInteger(convenioId) ? await convenioParaFirmar(db, convenioId) : null;
  if (!c || c.empresa_id !== empresaId || c.empleado_id !== empleadoId) return error(404, 'No encontrado');
  if (c.reemplazado) return error(409, 'Este convenio fue reemplazado por uno más reciente');
  if (c.respondido) return error(409, 'Este convenio ya fue respondido');
  return { convenio: c };
}

/** Firma del convenio aceptando cada documento. Se guarda la versión y la huella exacta de cada uno. */
export async function firmarConvenio(db, convenio, aceptados, evidencia) {
  const docs = convenio.datos.documentos;
  const faltan = docs.filter((d) => !(aceptados ?? []).includes(d.clave));
  if (faltan.length) return error(400, `Falta aceptar: ${faltan.map((d) => d.titulo).join(', ')}`);
  const evento = await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: convenio.empresa_id, empleado_id: convenio.empleado_id, clase: 'convenio_firmado',
    datos: {
      convenio_id: convenio.id, version: convenio.datos.version, hash_documentos: convenio.datos.hash_documentos,
      documentos: docs.map(({ clave, hash, version }) => ({ clave, hash, version, aceptado: true })), ...evidencia,
    },
  }));
  return { evento };
}

/** Lo que una persona tiene por firmar: su convenio pendiente y sus semanas enviadas sin responder que siguen vigentes. */
export async function pendientesDe(db, empresaId, empleadoId) {
  const lista = [];
  const conv = (await estadoConvenios(db, empresaId)).get(empleadoId);
  if (conv?.estado === 'pendiente') lista.push({ tipo: 'convenio', id: conv.convenio_id, version: conv.version });
  const { rows } = await db.query(
    `SELECT b.id FROM bitacora b
      WHERE b.empresa_id = $1 AND b.empleado_id = $2 AND b.clase = 'resumen_enviado' AND b.hora_servidor > now() - interval '60 days'
        AND NOT EXISTS (SELECT 1 FROM bitacora x WHERE x.empresa_id = b.empresa_id AND x.empleado_id = b.empleado_id
                          AND x.clase = 'resumen_enviado' AND x.datos->>'semana' = b.datos->>'semana' AND x.id > b.id)
        AND NOT EXISTS (SELECT 1 FROM bitacora y WHERE y.empresa_id = b.empresa_id AND y.clase IN ('firma', 'objecion')
                          AND (y.datos->>'resumen_id')::int = b.id)
      ORDER BY b.datos->>'semana'`,
    [empresaId, empleadoId],
  );
  for (const { id } of rows) {
    const r = await resumenParaFirmar(db, id);
    if (r && await resumenVigente(db, r)) lista.push({ tipo: 'semana', id, semana: r.datos.semana, domingo: r.datos.resumen.domingo });
  }
  return lista;
}
