// Panel de RH: resumen con alertas, correcciones, firmas semanales, integridad y nómina.
import { randomBytes, randomInt } from 'node:crypto';
import QRCode from 'qrcode';
import { Router } from 'express';
import { agregarEvento, jsonCanonico, sha256, verificarCadena } from '../lib/cadena.js';
import { comidasPorRevisar, fechaLocal, normalizarDescanso, normalizarHora, sumarDias } from '../lib/jornada.js';
import { enlace } from '../lib/whatsapp.js';
import { avisar } from '../lib/avisos.js';
import { enviarResumenes } from '../firmasSemanales.js';
import { leerFiscales } from '../lib/fiscal.js';
import { ERROR_REGISTRO_PATRONAL, errorCurp, normalizarCurp, normalizarRegistroPatronal } from '../lib/identidad.js';
import { MOTIVOS_EXENCION } from '../lib/tamano.js';
import { categoriaCorreccion } from '../lib/incidencias.js';
import { conAntiguedad, DIAS_HABILES_ALERTA, diasAclaracion, errorDiasAclaracion, tamanoEmpresa } from '../cumplimiento.js';
import { urlApp } from '../lib/url.js';
import { generarCodigo, generarSal, hashCodigo, hashToken, indicePin, nuevoTokenKiosco } from '../lib/seguridad.js';
import { contrasenaTemporal, correoValido, crearUsuario, hashContrasena, normalizarCorreo, requiereSesion } from '../lib/sesiones.js';
import { enviarConvenio, estadoConvenios, recordarConvenio } from '../convenios.js';
import { VERSION_DOCUMENTOS, VERSIONES_CAMPO_VIGENTES } from '../documentos/convenio.js';
import { generarExpediente } from '../expediente.js';
import { csvCambios, csvIncidencias, csvJornadas, datosExportacion, documentoAutoridad, leerFiltros, pdfRegistro } from '../exportacion.js';
import { limitador } from '../lib/limitador.js';
import { conservacionEmpresa, conservarTrabajador, fechasDeBaja } from '../lib/conservacion.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { dirAlmacen } from '../lib/rutas.js';
import { capacitacionesPresenciales, panelCumplimiento, registrarCapacitacionPresencial, registrarContrato } from '../capacitacion.js';
import { alertasSinConexion, capturarRegistroAlterno, DIAS_MAX_ALTERNO, formatoPapel, registrosAlternos } from '../registroAlterno.js';
import { alertasEnlaces, crearEnlace, restablecerNip } from '../lib/enlaces.js';
import { convenioDe, resumenDe } from '../lib/firmar.js';
import { rutasCampo } from './campo.js';
import { rutasDatos } from './datos.js';
import { errorDePeriodo, prenomina } from '../prenomina.js';
import {
  cupoEmpleados, firmasConCambios, firmasDeSemana, semanaTerminada, empleadosActivos, estadoFirmas, listarCorrecciones,
  estadoDelDia, incidenciasDe, justificarRetardo, RECORDATORIOS_RH, registrarIncidencia, saldosVacaciones, remotoUltimasSemanas, semanaActual, semanasDeEmpleados, solicitarCorreccion, TIPOS_CHECADA,
} from '../servicios.js';
import { UMBRAL_NOM037 } from '../lib/jornada.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fmtFecha = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function rutasRh(db) {
  const r = Router();

  // Cada usuario entra con su correo y solo ve los datos de su empresa (req.empresa sale de su sesión).
  r.use(requiereSesion(db, ['admin', 'rh']));
  r.use((req, res, next) => {
    if (req.usuario.debe_cambiar) return res.status(403).json({ error: 'Cambia tu contraseña temporal para continuar', debe_cambiar: true });
    // Constancia de quién hizo cada movimiento: si la pantalla no lo dice, es el usuario de la sesión.
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
      req.body.registrado_por ??= req.usuario.nombre;
      req.body.decidido_por ??= req.usuario.nombre;
    }
    next();
  });
  // Panel limitado (pago vencido o cierre): solo consultar, sacar el expediente y descargar sus datos.
  const PERMITIDO_LIMITADO = new Set(['GET /empresa', 'GET /empleados', 'GET /expediente.pdf', 'GET /cadena/verificar', 'GET /respaldos', 'POST /respaldos', 'GET /exportacion',
    'GET /centros', 'GET /exportar', 'POST /exportar/autoridad']);
  r.use((req, res, next) => {
    if (req.cuenta.panel === 'completo' || PERMITIDO_LIMITADO.has(`${req.method} ${req.path}`)) return next();
    res.status(403).json({ error: req.cuenta.estado === 'cierre' ? 'La cuenta está en cierre: solo puedes descargar tus datos.' : 'Tu panel está limitado por falta de pago. Tu personal puede seguir registrando; escríbenos para reactivarlo.', limitado: true });
  });
  r.use(rutasDatos(db));
  r.use(rutasCampo(db));
  const soloAdmin = (req, res, next) => (req.usuario.rol === 'admin' ? next() : res.status(403).json({ error: 'Solo un administrador de la empresa puede hacer esto' }));
  const sinCupo = (_req, c, faltan = 1) => c.libres < faltan
    ? `Tu plan permite hasta ${c.limite} empleados activos y ya tienes ${c.activos}. Da de baja a alguien o escríbenos para ampliar tu plan.`
    : null;

  const lunesDeReq = (req) => {
    const s = req.query.semana;
    return semanaActual(req.empresa, typeof s === 'string' && FECHA.test(s) ? s : undefined);
  };

  // ---------- Incidencias: faltas, vacaciones, incapacidades y permisos ----------
  r.get('/incidencias', async (req, res) => {
    const desde = FECHA.test(String(req.query.desde)) ? req.query.desde : sumarDias(fechaLocal(new Date(), req.empresa.zona_horaria), -31);
    const hasta = FECHA.test(String(req.query.hasta)) ? req.query.hasta : sumarDias(desde, 400);
    const empleado = req.query.empleado_id ? Number(req.query.empleado_id) : null;
    res.json(await incidenciasDe(db, req.empresa.id, desde, hasta, empleado));
  });

  r.post('/incidencias', async (req, res) => {
    const b = req.body ?? {};
    const r2 = await db.transaction((tx) => registrarIncidencia(tx, req.empresa, {
      empleadoId: b.empleado_id, tipo: b.tipo, desde: b.desde, hasta: b.hasta, motivo: b.motivo, registradoPor: b.registrado_por,
      tipoIncapacidad: b.tipo_incapacidad, folio: b.folio,
    }));
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    const { rows: [emp] } = await db.query(`SELECT id, dias_descanso, fecha_ingreso FROM empleados WHERE id = $1`, [r2.evento.empleado_id]);
    const saldo = (await saldosVacaciones(db, req.empresa, [emp], fechaLocal(new Date(), req.empresa.zona_horaria))).get(emp.id);
    res.status(201).json({ id: r2.evento.id, dias: r2.dias, vacaciones: saldo });
  });

  // Cancelar no borra: deja otra constancia que la anula, con el motivo (obligatorio).
  r.post('/incidencias/:id/cancelar', async (req, res) => {
    const id = Number(req.params.id);
    const motivo = limpio(req.body?.motivo);
    if (!motivo) return res.status(400).json({ error: 'Escribe por qué se cancela la incidencia' });
    if (motivo.length > 500) return res.status(400).json({ error: 'El motivo es demasiado largo (máximo 500 caracteres)' });
    const r2 = await db.transaction(async (tx) => {
      const { rows: [inc] } = await tx.query(
        `SELECT id, empleado_id FROM bitacora WHERE id = $1 AND empresa_id = $2 AND clase = 'nota' AND datos->>'asunto' = 'incidencia'`, [id, req.empresa.id],
      );
      if (!inc) return { status: 404, error: 'Incidencia no encontrada' };
      const { rows: [ya] } = await tx.query(
        `SELECT 1 FROM bitacora WHERE empresa_id = $1 AND clase = 'nota' AND datos->>'asunto' = 'incidencia_cancelada' AND (datos->>'incidencia_id')::int = $2`, [req.empresa.id, id],
      );
      if (ya) return { status: 409, error: 'Ya estaba cancelada' };
      await agregarEvento(tx, {
        empresa_id: req.empresa.id, empleado_id: inc.empleado_id, clase: 'nota',
        datos: { asunto: 'incidencia_cancelada', incidencia_id: id, motivo, registrado_por: limpio(req.body?.registrado_por) ?? 'RH' },
      });
      return { ok: true };
    });
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.json({ cancelada: id });
  });

  // Saldo de vacaciones y su historial.
  r.get('/empleados/:id/vacaciones', async (req, res) => {
    const { rows: [emp] } = await db.query(
      `SELECT id, nombre, dias_descanso, fecha_ingreso FROM empleados WHERE id = $1 AND empresa_id = $2`, [Number(req.params.id), req.empresa.id],
    );
    if (!emp) return res.status(404).json({ error: 'Empleado no encontrado' });
    const hoy = fechaLocal(new Date(), req.empresa.zona_horaria);
    const saldo = (await saldosVacaciones(db, req.empresa, [emp], hoy)).get(emp.id);
    const tomadas = emp.fecha_ingreso
      ? (await incidenciasDe(db, req.empresa.id, emp.fecha_ingreso, '9999-12-31', emp.id)).filter((i) => i.tipo === 'vacaciones').reverse()
      : [];
    res.json({ saldo, vacaciones: tomadas });
  });

  // RH deja el saldo en lo que realmente tiene hoy (p. ej. al empezar a usar el sistema). Queda el ajuste en la bitácora.
  r.post('/empleados/:id/vacaciones/ajuste', async (req, res) => {
    const deseado = Number(req.body?.disponibles);
    if (!Number.isInteger(deseado) || Math.abs(deseado) > 400) return res.status(400).json({ error: 'Indica los días disponibles (número entero)' });
    const { rows: [emp] } = await db.query(
      `SELECT id, dias_descanso, fecha_ingreso FROM empleados WHERE id = $1 AND empresa_id = $2`, [Number(req.params.id), req.empresa.id],
    );
    if (!emp) return res.status(404).json({ error: 'Empleado no encontrado' });
    if (!emp.fecha_ingreso) return res.status(400).json({ error: 'Primero captura su fecha de ingreso' });
    const hoy = fechaLocal(new Date(), req.empresa.zona_horaria);
    const antes = (await saldosVacaciones(db, req.empresa, [emp], hoy)).get(emp.id);
    const dias = deseado - antes.disponibles;
    if (dias === 0) return res.json({ vacaciones: antes });
    await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: req.empresa.id, empleado_id: emp.id, clase: 'nota',
      datos: { asunto: 'vacaciones_ajuste', dias, antes: antes.disponibles, despues: deseado, motivo: limpio(req.body?.motivo), registrado_por: limpio(req.body?.registrado_por) ?? 'RH' },
    }));
    res.json({ vacaciones: (await saldosVacaciones(db, req.empresa, [emp], hoy)).get(emp.id) });
  });

  // ---------- Hoy: cómo va cada empleado sin abrir su ficha ----------
  r.get('/hoy', async (req, res) => {
    res.json(await estadoDelDia(db, req.empresa));
  });

  // RH le recuerda algo al trabajador (comer, registrar salida o entrada). Sale por notificación de Mi checador.
  r.post('/hoy/:id/recordar', async (req, res) => {
    const tipo = req.body?.tipo;
    if (!RECORDATORIOS_RH[tipo]) return res.status(400).json({ error: 'Recordatorio inválido' });
    const { rows: [emp] } = await db.query(
      `SELECT id, nombre, telefono FROM empleados WHERE id = $1 AND empresa_id = $2 AND activo`, [Number(req.params.id), req.empresa.id],
    );
    if (!emp) return res.status(404).json({ error: 'Empleado no encontrado' });
    const evento = `recordatorio_${tipo}`;
    // Un mismo recordatorio cada 15 minutos como máximo, para no saturar al trabajador.
    const { rows: [reciente] } = await db.query(
      `SELECT creado_en FROM mensajes WHERE empresa_id = $1 AND empleado_id = $2 AND evento = $3 AND creado_en > now() - interval '15 minutes' LIMIT 1`,
      [req.empresa.id, emp.id, evento],
    );
    if (reciente) return res.status(429).json({ error: 'Ya se le envió este recordatorio hace menos de 15 minutos' });
    const r2 = await avisar(db, {
      empresaId: req.empresa.id, empleado: emp, evento, registradoPor: req.usuario.nombre,
      texto: { titulo: req.empresa.nombre, cuerpo: RECORDATORIOS_RH[tipo], url: `${urlApp()}/#/mi` },
    });
    res.json({ enviado: r2.enviado, canal: r2.canal, telefono: r2.enviado ? null : emp.telefono ?? null });
  });

  // ---------- Resumen ----------
  r.get('/resumen', async (req, res) => {
    const lunes = lunesDeReq(req);
    const hoy = fechaLocal(new Date(), req.empresa.zona_horaria);
    const empleados = await empleadosActivos(db, req.empresa.id);
    const semanas = await semanasDeEmpleados(db, req.empresa, empleados, lunes);
    const firmas = firmasConCambios(await estadoFirmas(db, req.empresa.id, lunes), semanas, req.empresa.zona_horaria);
    const pendientes = await listarCorrecciones(db, req.empresa.id, 'pendiente');
    const remoto = await remotoUltimasSemanas(db, req.empresa, empleados, lunes);

    const filas = semanas.map((s) => ({
      empleado: s.empleado,
      semana: s.semana,
      alertas: s.alertas,
      banderas: s.banderas,
      dentro_ahora: s.jornadas.some((j) => j.fecha === hoy && j.incompleta),
      vino_hoy: s.jornadas.some((j) => j.fecha === hoy),
      firma: firmas.get(s.empleado.id) ?? { estado: 'sin_enviar' },
      remoto: remoto.get(s.empleado.id),
    }));

    const alertas = [
      ...pendientes.map((c) => conAntiguedad(c, req.empresa.zona_horaria, hoy)).filter((c) => c.atrasada).map((c) => ({
        nivel: 'alta', codigo: 'aclaracion_atrasada', empleado_id: c.empleado_id,
        mensaje: `${c.empleado} pidió una aclaración hace ${c.dias_habiles} días hábiles y sigue sin respuesta (máximo recomendado: ${DIAS_HABILES_ALERTA})`,
      })),
      ...(await alertasEnlaces(db, req.empresa.id)),
      ...(await alertasSinConexion(db, req.empresa.id, req.empresa.zona_horaria)),
      ...filas.flatMap((f) => f.alertas.map((a) => ({ ...a, empleado_id: f.empleado.id }))),
      ...filas.flatMap((f) => alertasNom037(f.empleado, f.remoto)),
      ...semanas.map((s) => [s.empleado, comidasPorRevisar(s.jornadas).length]).filter(([, n]) => n > 0).map(([e, n]) => ({
        nivel: 'media', codigo: 'comida', empleado_id: e.id,
        mensaje: `${e.nombre}: ${n} ${n === 1 ? 'jornada' : 'jornadas'} sin comida registrada o con menos de 30 min`,
      })),
      ...filas.filter((f) => f.semana.retardos >= 3).map((f) => ({
        nivel: 'media', codigo: 'retardos', empleado_id: f.empleado.id,
        mensaje: `${f.empleado.nombre} lleva ${f.semana.retardos} retardos esta semana (${f.semana.minutosRetardo} min en total)`,
      })),
      ...filas.flatMap((f) => f.banderas.map((b) => ({
        nivel: 'media',
        codigo: b.bandera,
        empleado_id: f.empleado.id,
        evento: b.evento,
        mensaje: `${f.empleado.nombre}: ${TEXTO_BANDERA[b.bandera] ?? b.bandera}`,
      }))),
    ];

    res.json({
      empresa: req.empresa.nombre,
      semana: { lunes, domingo: sumarDias(lunes, 6), regla: semanas[0]?.semana.regla ?? null },
      hoy,
      indicadores: {
        empleados: filas.length,
        presentes: filas.filter((f) => f.dentro_ahora).length,
        vinieron_hoy: filas.filter((f) => f.vino_hoy).length,
        salidas_faltantes: semanas.reduce((n, s) => n + s.jornadas.filter((j) => j.incompleta && j.fecha < hoy).length, 0),
        horas_extra: Math.round(filas.reduce((n, f) => n + f.semana.extraDobles + f.semana.extraTriples, 0) * 100) / 100,
        semanas_firmadas: filas.filter((f) => f.firma.estado === 'firmada').length,
        correcciones_pendientes: pendientes.length,
        retardos: filas.reduce((n, f) => n + f.semana.retardos, 0),
        tolerancia_retardo_min: req.empresa.tolerancia_retardo_min,
      },
      alertas,
      empleados: filas,
    });
  });

  // ---------- Empleados ----------
  const COLUMNAS_EMP = 'id, numero, nombre, curp, puesto, centro_id, exento, motivo_exencion, detalle_exencion, registro_voluntario, telefono, modalidad, tipo_jornada, hora_entrada, dias_descanso, fecha_ingreso, sin_evidencia, activo, pin_indice IS NOT NULL AS tiene_pin, nip_hash IS NOT NULL AS tiene_nip, creado_en';
  const esDuplicado = (e) => e.code === '23505' || /unique|duplicate/i.test(String(e.message));
  const curpRepetida = (e) => esDuplicado(e) && /empleados_curp/.test(`${e.constraint ?? ''} ${e.message}`);
  /** El centro de trabajo debe ser de la misma empresa. */
  const centroAjeno = async (q, empresaId, centroId) => centroId != null
    && !(await q.query(`SELECT 1 FROM centros WHERE id = $1 AND empresa_id = $2`, [centroId, empresaId])).rows.length;

  r.get('/empleados', async (req, res) => {
    const { rows } = await db.query(
      `SELECT ${COLUMNAS_EMP},
              (SELECT json_build_object('descripcion', d.descripcion, 'desde', d.creado_en, 'notificaciones', d.push_suscripcion IS NOT NULL)
                 FROM dispositivos d WHERE d.empleado_id = empleados.id AND d.empresa_id = empleados.empresa_id AND d.revocado_en IS NULL
                ORDER BY d.id DESC LIMIT 1) AS celular
         FROM empleados WHERE empresa_id = $1 ORDER BY activo DESC, nombre`,
      [req.empresa.id],
    );
    const saldos = await saldosVacaciones(db, req.empresa, rows, fechaLocal(new Date(), req.empresa.zona_horaria));
    // Dados de baja: cuándo y hasta cuándo se conservan sus registros (un año, o más si la empresa cierra después).
    const bajas = await fechasDeBaja(db, req.empresa);
    const cierre = (await conservacionEmpresa(db, req.empresa)).cierre;
    res.json(rows.map((e) => ({
      ...e, vacaciones: saldos.get(e.id) ?? null,
      ...(!e.activo ? { baja_en: bajas.get(e.id) ?? null, conservar_hasta: conservarTrabajador(bajas.get(e.id), cierre) } : {}),
    })));
  });

  // Alta. Si no se da PIN, se genera uno de 4 dígitos que no use nadie más; se devuelve una sola vez.
  r.post('/empleados', async (req, res) => {
    const b = req.body ?? {};
    const error = validarEmpleado(b, { alta: true });
    if (error) return res.status(400).json({ error });
    const lleno = sinCupo(req, await cupoEmpleados(db, req.empresa));
    if (lleno) return res.status(403).json({ error: lleno });
    if (await centroAjeno(db, req.empresa.id, centroDe(b))) return res.status(400).json({ error: 'Centro de trabajo no encontrado' });
    const pin = b.pin ? String(b.pin) : await pinLibre(db, req.empresa.id);
    try {
      const emp = await db.transaction(async (tx) => {
        const { rows: [e] } = await tx.query(
          `INSERT INTO empleados (empresa_id, numero, nombre, puesto, telefono, modalidad, tipo_jornada, pin_indice, hora_entrada, dias_descanso, fecha_ingreso, curp, centro_id,
                                  exento, motivo_exencion, detalle_exencion, registro_voluntario)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING ${COLUMNAS_EMP}`,
          [req.empresa.id, String(b.numero).trim(), b.nombre.trim(), limpio(b.puesto), normalizarTelefono(b.telefono),
            b.modalidad, b.tipo_jornada ?? 'diurna', indicePin(req.empresa.id, pin), normalizarHora(b.hora_entrada) ?? null,
            b.dias_descanso !== undefined ? normalizarDescanso(b.dias_descanso) ?? null : null, limpio(b.fecha_ingreso),
            normalizarCurp(b.curp), centroDe(b),
            ...Object.values(exencionDe(b, { exento: false, motivo_exencion: null, detalle_exencion: null, registro_voluntario: true }))],
        );
        await agregarEvento(tx, {
          empresa_id: req.empresa.id, empleado_id: e.id, clase: 'nota',
          datos: { asunto: 'alta_empleado', numero: e.numero, nombre: e.nombre, curp: e.curp, puesto: e.puesto, centro_id: e.centro_id,
            exento: e.exento, motivo_exencion: e.motivo_exencion, detalle_exencion: e.detalle_exencion, registro_voluntario: e.registro_voluntario, modalidad: e.modalidad, tipo_jornada: e.tipo_jornada, hora_entrada: e.hora_entrada, dias_descanso: e.dias_descanso, fecha_ingreso: e.fecha_ingreso, registrado_por: limpio(b.registrado_por) ?? 'RH' },
        });
        return e;
      });
      // Al alta el convenio queda listo para firmar (tablet, Mi checador o enlace), salvo que RH diga lo contrario.
      const convenio = b.enviar_convenio !== false
        ? await enviarConvenio(db, req.empresa, emp, { enviadoPor: limpio(b.registrado_por) ?? 'RH' })
        : null;
      res.status(201).json({ ...emp, pin, convenio: convenio && conDemo({ convenio_id: convenio.convenio_id }, convenio.codigo) });
    } catch (e) {
      if (curpRepetida(e)) return res.status(409).json({ error: 'Ya hay otro empleado con esa CURP en tu empresa' });
      if (esDuplicado(e)) return res.status(409).json({ error: 'Ya existe un empleado con ese número de empleado o ese PIN' });
      throw e;
    }
  });

  // Cambios y baja/reactivación. El número de empleado no cambia. Cada cambio queda en la bitácora.
  r.patch('/empleados/:id', async (req, res) => {
    const b = req.body ?? {};
    const error = validarEmpleado(b, { alta: false });
    if (error) return res.status(400).json({ error });
    const actualizar = () => db.transaction(async (tx) => {
      const { rows: [antes] } = await tx.query(
        `SELECT ${COLUMNAS_EMP} FROM empleados WHERE id = $1 AND empresa_id = $2 FOR UPDATE`,
        [Number(req.params.id), req.empresa.id],
      );
      if (!antes) return null;
      if (await centroAjeno(tx, req.empresa.id, centroDe(b))) return { status: 400, error: 'Centro de trabajo no encontrado' };
      // Una vez capturados, la CURP y el puesto se corrigen pero no se dejan vacíos (los pide la STPS).
      if (antes.curp && b.curp !== undefined && !normalizarCurp(b.curp)) return { status: 400, error: 'La CURP no puede quedar vacía: corrígela si está mal' };
      if (antes.puesto && b.puesto !== undefined && !limpio(b.puesto)) return { status: 400, error: 'El puesto no puede quedar vacío' };
      const exencion = errorExencion(exencionDe(b, antes));
      if (exencion) return { status: 400, error: exencion };
      if (b.activo === true && !antes.activo) {
        const lleno = sinCupo(req, await cupoEmpleados(tx, req.empresa));
        if (lleno) return { error: lleno };
      }
      const nuevo = {
        nombre: b.nombre !== undefined ? b.nombre.trim() : antes.nombre,
        puesto: b.puesto !== undefined ? limpio(b.puesto) : antes.puesto,
        curp: b.curp !== undefined ? normalizarCurp(b.curp) : antes.curp,
        centro_id: b.centro_id !== undefined ? centroDe(b) : antes.centro_id,
        ...exencionDe(b, antes),
        telefono: b.telefono !== undefined ? normalizarTelefono(b.telefono) : antes.telefono,
        modalidad: b.modalidad ?? antes.modalidad,
        tipo_jornada: b.tipo_jornada ?? antes.tipo_jornada,
        hora_entrada: b.hora_entrada !== undefined ? normalizarHora(b.hora_entrada) ?? null : antes.hora_entrada,
        dias_descanso: b.dias_descanso !== undefined ? normalizarDescanso(b.dias_descanso) ?? null : antes.dias_descanso,
        fecha_ingreso: b.fecha_ingreso !== undefined ? limpio(b.fecha_ingreso) : antes.fecha_ingreso,
        activo: typeof b.activo === 'boolean' ? b.activo : antes.activo,
        sin_evidencia: typeof b.sin_evidencia === 'boolean' ? b.sin_evidencia : antes.sin_evidencia,
      };
      const cambios = Object.fromEntries(
        Object.entries(nuevo).filter(([k, v]) => v !== antes[k]).map(([k, v]) => [k, { antes: antes[k], despues: v }]),
      );
      if (Object.keys(cambios).length === 0) return antes;
      const { rows: [despues] } = await tx.query(
        `UPDATE empleados SET nombre = $3, puesto = $4, telefono = $5, modalidad = $6, tipo_jornada = $7, activo = $8, hora_entrada = $9, sin_evidencia = $10,
                dias_descanso = $11, fecha_ingreso = $12, curp = $13, centro_id = $14,
                exento = $15, motivo_exencion = $16, detalle_exencion = $17, registro_voluntario = $18
          WHERE id = $1 AND empresa_id = $2 RETURNING ${COLUMNAS_EMP}`,
        [antes.id, req.empresa.id, nuevo.nombre, nuevo.puesto, nuevo.telefono, nuevo.modalidad, nuevo.tipo_jornada, nuevo.activo, nuevo.hora_entrada, nuevo.sin_evidencia,
          nuevo.dias_descanso, nuevo.fecha_ingreso, nuevo.curp, nuevo.centro_id,
          nuevo.exento, nuevo.motivo_exencion, nuevo.detalle_exencion, nuevo.registro_voluntario],
      );
      const asunto = cambios.activo ? (nuevo.activo ? 'reactivacion_empleado' : 'baja_empleado') : 'cambio_empleado';
      await agregarEvento(tx, {
        empresa_id: req.empresa.id, empleado_id: antes.id, clase: 'nota',
        datos: { asunto, cambios, motivo: limpio(b.motivo), registrado_por: limpio(b.registrado_por) ?? 'RH' },
      });
      return despues;
    });
    let resultado;
    try {
      resultado = await actualizar();
    } catch (e) {
      if (curpRepetida(e)) return res.status(409).json({ error: 'Ya hay otro empleado con esa CURP en tu empresa' });
      throw e;
    }
    if (!resultado) return res.status(404).json({ error: 'Empleado no encontrado' });
    if (resultado.error) return res.status(resultado.status ?? 403).json({ error: resultado.error });
    res.json(resultado);
  });

  // Importación masiva (Excel/CSV leído en el navegador). Dos pasos:
  //   confirmar=false → valida todo y devuelve vista previa por fila (no guarda nada)
  //   confirmar=true  → guarda las filas válidas en una sola transacción y devuelve los PINs generados
  // Si el número de empleado ya existe, se actualizan sus datos (nunca su PIN).
  r.post('/empleados/importar', async (req, res) => {
    const filas = req.body?.filas;
    if (!Array.isArray(filas) || filas.length === 0) return res.status(400).json({ error: 'El archivo no tiene filas' });
    if (filas.length > 3000) return res.status(400).json({ error: 'Máximo 3,000 empleados por archivo' });
    const confirmar = req.body.confirmar === true;
    const registradoPor = limpio(req.body.registrado_por) ?? 'RH';

    const { rows: existentes } = await db.query(
      `SELECT id, numero, nombre, curp, puesto, telefono, modalidad, tipo_jornada, hora_entrada, activo, pin_indice FROM empleados WHERE empresa_id = $1`,
      [req.empresa.id],
    );
    const porNumero = new Map(existentes.map((e) => [e.numero, e]));
    const pinesUsados = new Set(existentes.map((e) => e.pin_indice).filter(Boolean));
    const numerosVistos = new Map();
    const curpDe = new Map(existentes.filter((e) => e.curp).map((e) => [e.curp, e.numero])); // CURP → número de empleado
    const curpsVistas = new Map();

    const analisis = filas.map((f, i) => {
      const fila = Number(f?.fila) || i + 2;
      const errores = [];
      const avisos = [];
      const d = normalizarFila(f ?? {}, errores);

      if (d.numero) {
        if (numerosVistos.has(d.numero)) errores.push(`Número repetido en el archivo (también en la fila ${numerosVistos.get(d.numero)})`);
        else numerosVistos.set(d.numero, fila);
      }
      const existente = d.numero ? porNumero.get(d.numero) : null;
      if (existente && !existente.activo) errores.push('Este número está dado de baja; reactívalo desde la lista de empleados');
      if (!existente && !d.curp) errores.push('Falta la CURP (la pide la STPS)');
      if (!existente && !d.puesto) errores.push('Falta el puesto o categoría (lo pide la STPS)');
      if (d.curp) {
        const otro = curpDe.get(d.curp);
        if (otro && otro !== d.numero) errores.push(`Esa CURP ya la tiene el empleado ${otro}`);
        else if (curpsVistas.has(d.curp)) errores.push(`CURP repetida en el archivo (también en la fila ${curpsVistas.get(d.curp)})`);
        else curpsVistas.set(d.curp, fila);
      }

      let accion = 'crear';
      let cambios = null;
      if (existente) {
        if (d.pin) avisos.push('Ya existe: el PIN del archivo se ignora (usa "Nuevo PIN")');
        cambios = {};
        for (const k of ['nombre', 'curp', 'puesto', 'telefono', 'modalidad', 'tipo_jornada', 'hora_entrada']) {
          // Celda vacía en el archivo = no tocar el dato actual.
          if (d[k] !== null && d[k] !== existente[k]) cambios[k] = { antes: existente[k], despues: d[k] };
        }
        accion = Object.keys(cambios).length ? 'actualizar' : 'sin_cambios';
      } else if (d.pin && errores.length === 0) {
        const idx = indicePin(req.empresa.id, d.pin);
        if (pinesUsados.has(idx)) errores.push('Ese PIN ya lo usa otra persona');
        else pinesUsados.add(idx);
      }
      if (!existente && !d.telefono) avisos.push('Sin teléfono registrado');

      return { fila, ...d, accion: errores.length ? 'error' : accion, errores, avisos, cambios, existente };
    });

    const resumen = {
      total: analisis.length,
      crear: analisis.filter((a) => a.accion === 'crear').length,
      actualizar: analisis.filter((a) => a.accion === 'actualizar').length,
      sin_cambios: analisis.filter((a) => a.accion === 'sin_cambios').length,
      errores: analisis.filter((a) => a.accion === 'error').length,
    };
    const cupo = await cupoEmpleados(db, req.empresa);
    const excede = resumen.crear > 0 ? sinCupo(req, cupo, resumen.crear) : null;
    if (excede) resumen.limite = { ...cupo, mensaje: `Tu plan permite ${cupo.limite} empleados activos: tienes ${cupo.activos} y el archivo agrega ${resumen.crear}. Quita filas o escríbenos para ampliar tu plan.` };
    const publico = (a) => ({
      fila: a.fila, numero: a.numero, nombre: a.nombre, curp: a.curp, puesto: a.puesto, telefono: a.telefono,
      modalidad: a.modalidad, tipo_jornada: a.tipo_jornada, hora_entrada: a.hora_entrada, accion: a.accion, errores: a.errores, avisos: a.avisos, cambios: a.cambios,
    });
    if (!confirmar) return res.json({ resumen, filas: analisis.map(publico) });
    if (excede) return res.status(403).json({ error: resumen.limite.mensaje });

    const creados = await db.transaction(async (tx) => {
      const nuevos = [];
      for (const a of analisis) {
        if (a.accion === 'crear') {
          const pin = a.pin ?? pinAleatorio(req.empresa.id, pinesUsados);
          const { rows: [e] } = await tx.query(
            `INSERT INTO empleados (empresa_id, numero, nombre, puesto, telefono, modalidad, tipo_jornada, pin_indice, hora_entrada, curp)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, numero, nombre, telefono, modalidad, tipo_jornada`,
            [req.empresa.id, a.numero, a.nombre, a.puesto, a.telefono, a.modalidad, a.tipo_jornada ?? 'diurna', indicePin(req.empresa.id, pin), a.hora_entrada, a.curp],
          );
          await agregarEvento(tx, {
            empresa_id: req.empresa.id, empleado_id: e.id, clase: 'nota',
            datos: { asunto: 'alta_empleado', origen: 'importacion_excel', fila: a.fila, numero: e.numero, nombre: e.nombre, curp: a.curp, puesto: a.puesto, modalidad: a.modalidad, tipo_jornada: a.tipo_jornada ?? 'diurna', registrado_por: registradoPor },
          });
          nuevos.push({ fila: a.fila, numero: e.numero, nombre: e.nombre, pin, empleado: e });
        } else if (a.accion === 'actualizar') {
          const v = (k) => (a.cambios[k] ? a.cambios[k].despues : a.existente[k]);
          await tx.query(
            `UPDATE empleados SET nombre = $2, puesto = $3, telefono = $4, modalidad = $5, tipo_jornada = $6, hora_entrada = $7, curp = $8 WHERE id = $1`,
            [a.existente.id, v('nombre'), v('puesto'), v('telefono'), v('modalidad'), v('tipo_jornada'), v('hora_entrada'), v('curp')],
          );
          await agregarEvento(tx, {
            empresa_id: req.empresa.id, empleado_id: a.existente.id, clase: 'nota',
            datos: { asunto: 'cambio_empleado', origen: 'importacion_excel', fila: a.fila, cambios: a.cambios, registrado_por: registradoPor },
          });
        }
      }
      return nuevos;
    });

    // Convenio listo para firmar para los nuevos (fuera de la transacción: el alta ya quedó).
    let convenios = 0;
    if (req.body.enviar_convenio !== false) {
      for (const c of creados) {
        const r = await enviarConvenio(db, req.empresa, c.empleado, { enviadoPor: registradoPor });
        Object.assign(c, conDemo({ convenio_id: r.convenio_id }, r.codigo));
        convenios += 1;
      }
    }
    res.json({ resumen, convenios_enviados: convenios, creados: creados.map(({ empleado, ...c }) => c) });
  });

  // ---------- Empresa ----------
  r.get('/empresa', async (req, res) => {
    const {
      id, nombre, rfc, registro_patronal, regimen_fiscal, codigo_postal, regimen_capital, correo_facturacion, domicilio, correo_privacidad, zona_horaria, plan, prueba_hasta,
      tolerancia_retardo_min, firma_en_tablet,
    } = req.empresa;
    res.json({
      id, nombre, rfc, registro_patronal, regimen_fiscal, codigo_postal, regimen_capital, correo_facturacion, domicilio, correo_privacidad, zona_horaria, plan, prueba_hasta,
      tolerancia_retardo_min, firma_en_tablet, dias_aclaracion: diasAclaracion(req.empresa), cuenta: req.cuenta, cupo: await cupoEmpleados(db, req.empresa),
    });
  });

  // ---------- Usuarios del panel (solo administradores) ----------
  // Cada alta, cambio de rol, baja o contraseña restablecida queda en la bitácora: quién tuvo acceso y cuándo.
  const COLUMNAS_USR = 'id, nombre, correo, rol, activo, debe_cambiar, creado_en, ultimo_acceso';

  r.get('/usuarios', soloAdmin, async (req, res) => {
    const { rows } = await db.query(`SELECT ${COLUMNAS_USR} FROM usuarios WHERE empresa_id = $1 ORDER BY activo DESC, nombre`, [req.empresa.id]);
    res.json(rows);
  });

  r.post('/usuarios', soloAdmin, async (req, res) => {
    const nombre = limpio(req.body?.nombre);
    const correo = normalizarCorreo(req.body?.correo);
    const rol = req.body?.rol ?? 'rh';
    if (!nombre) return res.status(400).json({ error: 'Escribe el nombre' });
    if (!correoValido(correo)) return res.status(400).json({ error: 'Correo inválido' });
    if (!['admin', 'rh'].includes(rol)) return res.status(400).json({ error: 'Rol inválido' });
    const contrasena = contrasenaTemporal();
    try {
      const u = await crearUsuario(db, { empresaId: req.empresa.id, nombre, correo, contrasena, rol });
      await db.transaction((tx) => agregarEvento(tx, {
        empresa_id: req.empresa.id, clase: 'nota',
        datos: { asunto: 'usuario_alta', usuario_id: u.id, nombre, correo, rol, registrado_por: req.usuario.nombre },
      }));
      res.status(201).json({ ...u, contrasena_temporal: contrasena });
    } catch (e) {
      if (esDuplicado(e)) return res.status(409).json({ error: 'Ese correo ya tiene un usuario' });
      throw e;
    }
  });

  r.patch('/usuarios/:id', soloAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [antes] } = await db.query(`SELECT ${COLUMNAS_USR} FROM usuarios WHERE id = $1 AND empresa_id = $2`, [id, req.empresa.id]);
    if (!antes) return res.status(404).json({ error: 'Usuario no encontrado' });
    const nuevo = {
      nombre: limpio(req.body?.nombre) ?? antes.nombre,
      rol: ['admin', 'rh'].includes(req.body?.rol) ? req.body.rol : antes.rol,
      activo: typeof req.body?.activo === 'boolean' ? req.body.activo : antes.activo,
    };
    if (id === req.usuario.id && (!nuevo.activo || nuevo.rol !== 'admin')) {
      return res.status(400).json({ error: 'No puedes quitar tu propio acceso de administrador: pídeselo a otro administrador' });
    }
    const cambios = Object.fromEntries(Object.entries(nuevo).filter(([k, v]) => v !== antes[k]).map(([k, v]) => [k, { antes: antes[k], despues: v }]));
    if (Object.keys(cambios).length === 0) return res.json(antes);
    const despues = await db.transaction(async (tx) => {
      const { rows: [u] } = await tx.query(
        `UPDATE usuarios SET nombre = $2, rol = $3, activo = $4 WHERE id = $1 RETURNING ${COLUMNAS_USR}`, [id, nuevo.nombre, nuevo.rol, nuevo.activo],
      );
      if (!nuevo.activo) await tx.query(`UPDATE sesiones SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL`, [id]);
      await agregarEvento(tx, {
        empresa_id: req.empresa.id, clase: 'nota',
        datos: { asunto: cambios.activo ? (nuevo.activo ? 'usuario_reactivado' : 'usuario_baja') : 'usuario_cambio', usuario_id: id, correo: antes.correo, cambios, registrado_por: req.usuario.nombre },
      });
      return u;
    });
    res.json(despues);
  });

  r.post('/usuarios/:id/contrasena', soloAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [u] } = await db.query(`SELECT id, correo FROM usuarios WHERE id = $1 AND empresa_id = $2`, [id, req.empresa.id]);
    if (!u) return res.status(404).json({ error: 'Usuario no encontrado' });
    const contrasena = contrasenaTemporal();
    await db.transaction(async (tx) => {
      await tx.query(`UPDATE usuarios SET contrasena_hash = $2, debe_cambiar = true WHERE id = $1`, [id, await hashContrasena(contrasena)]);
      await tx.query(`UPDATE sesiones SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL`, [id]);
      await agregarEvento(tx, {
        empresa_id: req.empresa.id, clase: 'nota',
        datos: { asunto: 'usuario_contrasena_restablecida', usuario_id: id, correo: u.correo, registrado_por: req.usuario.nombre },
      });
    });
    res.json({ contrasena_temporal: contrasena });
  });

  // ---------- Kioscos (tablets de entrada) ----------
  // Cada kiosco se identifica con un token que solo se guarda como hash: se muestra una vez, como enlace para abrir en la tablet.
  r.get('/centros', async (req, res) => {
    const { rows } = await db.query(
      `SELECT c.id, c.nombre, c.registro_patronal, c.token_kiosco_hash IS NOT NULL AS activo,
              (SELECT count(*)::int FROM empleados e WHERE e.centro_id = c.id AND e.empresa_id = c.empresa_id AND e.activo) AS empleados
         FROM centros c WHERE c.empresa_id = $1 ORDER BY c.id`, [req.empresa.id],
    );
    res.json(rows);
  });

  r.post('/centros', soloAdmin, async (req, res) => {
    const nombre = limpio(req.body?.nombre);
    if (!nombre) return res.status(400).json({ error: 'Escribe el nombre del lugar (por ejemplo: Entrada principal)' });
    const registro = normalizarRegistroPatronal(req.body?.registro_patronal);
    if (registro === undefined) return res.status(400).json({ error: ERROR_REGISTRO_PATRONAL });
    const token = nuevoTokenKiosco();
    const centro = await db.transaction(async (tx) => {
      const { rows: [c] } = await tx.query(
        `INSERT INTO centros (empresa_id, nombre, token_kiosco_hash, registro_patronal) VALUES ($1, $2, $3, $4) RETURNING id, nombre, registro_patronal`,
        [req.empresa.id, nombre, hashToken(token), registro],
      );
      await agregarEvento(tx, { empresa_id: req.empresa.id, clase: 'nota', datos: { asunto: 'kiosco_alta', centro_id: c.id, nombre, registro_patronal: registro, registrado_por: req.usuario.nombre } });
      return c;
    });
    res.status(201).json({ ...centro, token });
  });

  // Nombre y registro patronal del centro de trabajo (si la empresa tiene varios). Queda en la bitácora con el valor anterior.
  r.patch('/centros/:id', soloAdmin, async (req, res) => {
    const b = req.body ?? {};
    if (b.nombre !== undefined && !limpio(b.nombre)) return res.status(400).json({ error: 'El nombre no puede quedar vacío' });
    const registro = b.registro_patronal !== undefined ? normalizarRegistroPatronal(b.registro_patronal) : null;
    if (registro === undefined) return res.status(400).json({ error: ERROR_REGISTRO_PATRONAL });
    const r2 = await db.transaction(async (tx) => {
      const { rows: [antes] } = await tx.query(
        `SELECT id, nombre, registro_patronal FROM centros WHERE id = $1 AND empresa_id = $2 FOR UPDATE`, [Number(req.params.id), req.empresa.id],
      );
      if (!antes) return null;
      const nuevo = {
        nombre: b.nombre !== undefined ? limpio(b.nombre) : antes.nombre,
        registro_patronal: b.registro_patronal !== undefined ? registro : antes.registro_patronal,
      };
      const cambios = Object.fromEntries(Object.entries(nuevo).filter(([k, v]) => v !== antes[k]).map(([k, v]) => [k, { antes: antes[k], despues: v }]));
      if (!Object.keys(cambios).length) return antes;
      const { rows: [c] } = await tx.query(
        `UPDATE centros SET nombre = $3, registro_patronal = $4 WHERE id = $1 AND empresa_id = $2 RETURNING id, nombre, registro_patronal`,
        [antes.id, req.empresa.id, nuevo.nombre, nuevo.registro_patronal],
      );
      await agregarEvento(tx, { empresa_id: req.empresa.id, clase: 'nota', datos: { asunto: 'cambio_centro', centro_id: antes.id, cambios, registrado_por: req.usuario.nombre } });
      return c;
    });
    if (!r2) return res.status(404).json({ error: 'Centro de trabajo no encontrado' });
    res.json(r2);
  });

  // Tamaño de la empresa ante la STPS: categoría, fecha desde la que el registro electrónico es obligatorio y exentos.
  r.get('/tamano', async (req, res) => res.json(await tamanoEmpresa(db, req.empresa)));

  // Datos que piden los lineamientos de la STPS y aún faltan: RFC o registro patronal de la empresa; CURP y puesto de cada
  // trabajador activo. Es solo un aviso: nadie deja de registrar su jornada mientras se completan.
  r.get('/datos-obligatorios', async (req, res) => {
    const { rows } = await db.query(
      `SELECT id, numero, nombre, curp, puesto FROM empleados WHERE empresa_id = $1 AND activo AND (curp IS NULL OR puesto IS NULL) ORDER BY nombre`,
      [req.empresa.id],
    );
    const { rows: [{ activos }] } = await db.query(`SELECT count(*)::int AS activos FROM empleados WHERE empresa_id = $1 AND activo`, [req.empresa.id]);
    res.json({
      empresa: { falta_rfc_o_registro: !req.empresa.rfc && !req.empresa.registro_patronal },
      activos,
      empleados: rows.map((e) => ({ id: e.id, numero: e.numero, nombre: e.nombre, curp: e.curp, puesto: e.puesto, falta: [...(e.curp ? [] : ['curp']), ...(e.puesto ? [] : ['puesto'])] })),
    });
  });

  // Nuevo enlace: el anterior deja de funcionar (por ejemplo, si se perdió la tablet). desactivar=true lo apaga sin dar otro.
  r.post('/centros/:id/token', soloAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const desactivar = req.body?.desactivar === true;
    const token = desactivar ? null : nuevoTokenKiosco();
    const ok = await db.transaction(async (tx) => {
      const { rows: [c] } = await tx.query(
        `UPDATE centros SET token_kiosco_hash = $3 WHERE id = $1 AND empresa_id = $2 RETURNING id, nombre`, [id, req.empresa.id, token && hashToken(token)],
      );
      if (!c) return null;
      await agregarEvento(tx, {
        empresa_id: req.empresa.id, clase: 'nota',
        datos: { asunto: desactivar ? 'kiosco_desactivado' : 'kiosco_nuevo_enlace', centro_id: id, nombre: c.nombre, registrado_por: req.usuario.nombre },
      });
      return c;
    });
    if (!ok) return res.status(404).json({ error: 'Kiosco no encontrado' });
    res.json({ ...ok, token });
  });

  r.patch('/empresa', async (req, res) => {
    const b = req.body ?? {};
    if (b.nombre !== undefined && !limpio(b.nombre)) return res.status(400).json({ error: 'La razón social no puede quedar vacía' });
    const fiscal = leerFiscales(b, req.empresa);
    if (fiscal.error) return res.status(400).json({ error: fiscal.error });
    // Una vez capturado, el RFC no se puede borrar (hace falta para facturar); sí corregir.
    if (req.empresa.rfc && !fiscal.datos.rfc) return res.status(400).json({ error: 'El RFC no puede quedar vacío: hace falta para facturar' });
    const registro = b.registro_patronal !== undefined ? normalizarRegistroPatronal(b.registro_patronal) : req.empresa.registro_patronal;
    if (registro === undefined) return res.status(400).json({ error: ERROR_REGISTRO_PATRONAL });
    if (req.empresa.registro_patronal && !registro && !fiscal.datos.rfc) {
      return res.status(400).json({ error: 'La STPS pide el RFC o el registro patronal: captura uno antes de borrar el otro' });
    }
    if (b.correo_privacidad && !/^\S+@\S+\.\S+$/.test(String(b.correo_privacidad).trim())) return res.status(400).json({ error: 'Correo inválido' });
    if (b.firma_en_tablet !== undefined && !['salida', 'entrada', 'ambos'].includes(b.firma_en_tablet)) return res.status(400).json({ error: 'Opción de firma en tablet inválida' });
    const tolerancia = b.tolerancia_retardo_min !== undefined ? Number(b.tolerancia_retardo_min) : req.empresa.tolerancia_retardo_min;
    if (!Number.isInteger(tolerancia) || tolerancia < 0 || tolerancia > 120) return res.status(400).json({ error: 'La tolerancia debe ser de 0 a 120 minutos' });
    const plazo = b.dias_aclaracion !== undefined ? Number(b.dias_aclaracion) : diasAclaracion(req.empresa);
    const errorPlazo = errorDiasAclaracion(plazo);
    if (errorPlazo) return res.status(400).json({ error: errorPlazo });
    const nuevo = {
      nombre: b.nombre !== undefined ? limpio(b.nombre) : req.empresa.nombre,
      ...fiscal.datos,
      registro_patronal: registro,
      domicilio: b.domicilio !== undefined ? limpio(b.domicilio) : req.empresa.domicilio,
      correo_privacidad: b.correo_privacidad !== undefined ? limpio(b.correo_privacidad) : req.empresa.correo_privacidad,
      tolerancia_retardo_min: tolerancia,
      firma_en_tablet: b.firma_en_tablet ?? req.empresa.firma_en_tablet,
      dias_aclaracion: plazo,
    };
    const cambios = Object.fromEntries(Object.entries(nuevo).filter(([k, v]) => v !== req.empresa[k]).map(([k, v]) => [k, { antes: req.empresa[k], despues: v }]));
    if (Object.keys(cambios).length) {
      await db.transaction(async (tx) => {
        await tx.query(`UPDATE empresas SET nombre = $2, rfc = $3, domicilio = $4, correo_privacidad = $5, tolerancia_retardo_min = $6, firma_en_tablet = $7,
                          regimen_fiscal = $8, codigo_postal = $9, regimen_capital = $10, correo_facturacion = $11, registro_patronal = $12, dias_aclaracion = $13 WHERE id = $1`,
          [req.empresa.id, nuevo.nombre, nuevo.rfc, nuevo.domicilio, nuevo.correo_privacidad, nuevo.tolerancia_retardo_min, nuevo.firma_en_tablet,
            nuevo.regimen_fiscal, nuevo.codigo_postal, nuevo.regimen_capital, nuevo.correo_facturacion, nuevo.registro_patronal, nuevo.dias_aclaracion]);
        await agregarEvento(tx, { empresa_id: req.empresa.id, clase: 'nota', datos: { asunto: 'cambio_empresa', cambios, registrado_por: limpio(b.registrado_por) ?? 'RH' } });
      });
    }
    res.json({ ...req.empresa, ...nuevo });
  });

  // ---------- Convenios ----------
  r.get('/convenios', async (req, res) => {
    const empleados = await empleadosActivos(db, req.empresa.id);
    const estado = await estadoConvenios(db, req.empresa.id);
    const faltantes = ['rfc', 'domicilio', 'correo_privacidad'].filter((k) => !req.empresa[k]);
    res.json({
      empresa_incompleta: faltantes,
      convenios: empleados.map((e) => ({ empleado: e, ...(estado.get(e.id) ?? { estado: 'sin_enviar' }) })),
    });
  });

  // Sin empleado_ids: a todos los activos con teléfono que nunca lo han recibido.
  // Con empleado_ids: reenvía a esos (nuevo código), salvo a quien ya firmó.
  r.post('/convenios/enviar', async (req, res) => {
    const ids = Array.isArray(req.body?.empleado_ids) ? req.body.empleado_ids.map(Number) : null;
    const empleados = (await empleadosActivos(db, req.empresa.id)).filter((e) => !ids || ids.includes(e.id));
    const estado = await estadoConvenios(db, req.empresa.id);
    const enviados = [];
    const omitidos = [];
    for (const e of empleados) {
      const previo = estado.get(e.id);
      const actual = previo?.estado ?? 'sin_enviar';
      // Campo: si firmó otra versión u otra modalidad, se puede pedir (por nombre) que firme el convenio vigente.
      const desactualizado = e.modalidad === 'campo' && (!VERSIONES_CAMPO_VIGENTES.includes(previo?.version) || previo?.modalidad !== 'campo');
      if (actual === 'firmado' && !(ids && desactualizado)) { if (ids) omitidos.push({ empleado: e.nombre, motivo: 'Ya firmó' }); continue; }
      if (!ids && actual !== 'sin_enviar') continue;
      const r = await enviarConvenio(db, req.empresa, e, { enviadoPor: limpio(req.body?.registrado_por) ?? 'RH' });
      enviados.push(conDemo({ empleado_id: e.id, empleado: e.nombre, convenio_id: r.convenio_id }, r.codigo));
    }
    res.json({ enviados, omitidos });
  });

  // Deja el convenio listo para firmarse en la tablet (no necesita teléfono). Si ya hay uno pendiente vigente, ese mismo.
  r.post('/empleados/:id/convenio-tablet', async (req, res) => {
    const { rows: [e] } = await db.query(`SELECT id, numero, nombre, puesto, telefono, modalidad, tipo_jornada FROM empleados WHERE id = $1 AND empresa_id = $2 AND activo`, [Number(req.params.id), req.empresa.id]);
    if (!e) return res.status(404).json({ error: 'Empleado no encontrado' });
    const previo = (await estadoConvenios(db, req.empresa.id)).get(e.id);
    if (previo?.estado === 'pendiente' && previo.version === VERSION_DOCUMENTOS && previo.modalidad === e.modalidad) return res.json({ convenio_id: previo.convenio_id, nuevo: false });
    const r2 = await enviarConvenio(db, req.empresa, e, { enviadoPor: req.usuario.nombre });
    res.status(201).json({ convenio_id: r2.convenio_id, nuevo: true });
  });

  // Vincular el celular del trabajador: RH muestra un QR en persona (un solo uso, 10 min). Al usarlo, su celular anterior se desvincula.
  r.post('/empleados/:id/vincular', async (req, res) => {
    const { rows: [e] } = await db.query(`SELECT id, nombre FROM empleados WHERE id = $1 AND empresa_id = $2 AND activo`, [Number(req.params.id), req.empresa.id]);
    if (!e) return res.status(404).json({ error: 'Empleado no encontrado' });
    const token = randomBytes(18).toString('base64url');
    const expira = new Date(Date.now() + 10 * 60_000);
    await db.transaction(async (tx) => {
      await tx.query(`UPDATE vinculaciones_qr SET usado_en = now() WHERE empleado_id = $1 AND empresa_id = $2 AND usado_en IS NULL`, [e.id, req.empresa.id]);
      await tx.query(`INSERT INTO vinculaciones_qr (empresa_id, empleado_id, token_hash, expira, creado_por) VALUES ($1, $2, $3, $4, $5)`,
        [req.empresa.id, e.id, sha256(`qr:${token}`), expira, req.usuario.nombre]);
      await agregarEvento(tx, { empresa_id: req.empresa.id, empleado_id: e.id, clase: 'nota', datos: { asunto: 'vinculacion_qr_creada', expira, registrado_por: req.usuario.nombre } });
    });
    const url = `${urlApp()}/v/${token}`;
    res.status(201).json({ url, expira, qr: await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) });
  });

  // RH desvincula el celular (perdido, cambio de equipo, baja…). Queda en la bitácora.
  r.post('/empleados/:id/desvincular', async (req, res) => {
    const { rows: [e] } = await db.query(`SELECT id FROM empleados WHERE id = $1 AND empresa_id = $2`, [Number(req.params.id), req.empresa.id]);
    if (!e) return res.status(404).json({ error: 'Empleado no encontrado' });
    const n = await db.transaction(async (tx) => {
      const { rows } = await tx.query(`UPDATE dispositivos SET revocado_en = now() WHERE empleado_id = $1 AND empresa_id = $2 AND revocado_en IS NULL RETURNING id`, [e.id, req.empresa.id]);
      for (const d of rows) {
        await agregarEvento(tx, { empresa_id: req.empresa.id, empleado_id: e.id, clase: 'nota', datos: { asunto: 'dispositivo_desvinculado', dispositivo_id: d.id, por: 'rh', registrado_por: req.usuario.nombre } });
      }
      return rows.length;
    });
    res.json({ desvinculados: n });
  });

  // NIP de firma: RH no lo ve. Restablecer lo borra y da una clave temporal (una vez) para que la persona elija otro.
  r.post('/empleados/:id/nip', async (req, res) => {
    const x = await restablecerNip(db, req.empresa.id, Number(req.params.id), req.usuario.nombre);
    if (x.error) return res.status(x.status).json({ error: x.error });
    res.status(201).json(x);
  });

  // Enlace de firma (7 días, se abre con el NIP). RH lo copia y lo comparte.
  r.post('/enlaces', async (req, res) => {
    const tipo = req.body?.tipo;
    const referencia = Number(req.body?.referencia);
    if (!['semana', 'convenio'].includes(tipo) || !Number.isInteger(referencia)) return res.status(400).json({ error: 'tipo y referencia son obligatorios' });
    const { rows: [b] } = await db.query(
      `SELECT empleado_id FROM bitacora WHERE id = $1 AND empresa_id = $2 AND clase = $3`,
      [referencia, req.empresa.id, tipo === 'semana' ? 'resumen_enviado' : 'convenio_enviado'],
    );
    if (!b) return res.status(404).json({ error: 'No encontrado' });
    const ref = { empresaId: req.empresa.id, empleadoId: b.empleado_id };
    const d = tipo === 'semana' ? await resumenDe(db, { ...ref, resumenId: referencia }) : await convenioDe(db, { ...ref, convenioId: referencia });
    if (d.error) return res.status(d.status).json({ error: d.error });
    const { rows: [e] } = await db.query(`SELECT nombre, telefono, nip_hash IS NOT NULL AS tiene_nip FROM empleados WHERE id = $1 AND empresa_id = $2 AND activo`, [b.empleado_id, req.empresa.id]);
    if (!e) return res.status(404).json({ error: 'Empleado no encontrado' });
    const enl = await crearEnlace(db, { ...ref, tipo, referencia, registradoPor: req.usuario.nombre });
    const vence = new Date(enl.expira).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: req.empresa.zona_horaria });
    const que = tipo === 'semana'
      ? `tu semana del ${fmtFecha(d.resumen.datos.semana)} al ${fmtFecha(sumarDias(d.resumen.datos.semana, 6))} está lista para revisar y firmar`
      : 'tu convenio de registro de jornada está listo para leer y firmar';
    const texto = `Hola ${e.nombre.split(' ')[0]}, ${que} (${req.empresa.nombre}): ${enl.url}\nÁbrelo con tu NIP de firma. Vence el ${vence}.`;
    res.status(201).json({
      enlace_id: enl.id, url: enl.url, expira: enl.expira, texto, tiene_nip: e.tiene_nip, empleado: e.nombre,
    });
  });

  // Cada vez que RH comparte el enlace queda constancia (copiado).
  r.post('/enlaces/:id/compartido', async (req, res) => {
    const medio = req.body?.medio;
    if (medio !== 'copiado') return res.status(400).json({ error: 'Medio inválido' });
    const { rows: [e] } = await db.query(`SELECT id, empleado_id, referencia FROM enlaces_firma WHERE id = $1 AND empresa_id = $2`, [Number(req.params.id), req.empresa.id]);
    if (!e) return res.status(404).json({ error: 'Enlace no encontrado' });
    await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: req.empresa.id, empleado_id: e.empleado_id, clase: 'nota',
      datos: { asunto: 'enlace_compartido', enlace_id: e.id, referencia: e.referencia, medio, registrado_por: req.usuario.nombre },
    }));
    res.status(201).json({ ok: true });
  });

  r.post('/convenios/:id/recordar', async (req, res) => {
    const r2 = await recordarConvenio(db, req.empresa, Number(req.params.id));
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.json(conDemo({ numero: r2.numero }, r2.codigo));
  });

  // ---------- Expediente para inspección ----------
  // ---------- Exportación del registro (lineamientos de la STPS) ----------
  // JSON, CSV (jornadas, incidencias, historial de cambios) y PDF, por centro, trabajador y periodo. Solo de esta empresa.
  const cupoExportar = limitador(30, 60 * 60 * 1000);
  const FORMATOS = {
    json: { tipo: 'application/json', ext: 'json', armar: (d) => JSON.stringify(d, null, 1) },
    csv: { tipo: 'text/csv; charset=utf-8', ext: 'csv', nombre: 'jornadas', armar: csvJornadas },
    incidencias: { tipo: 'text/csv; charset=utf-8', ext: 'csv', nombre: 'incidencias', armar: csvIncidencias },
    cambios: { tipo: 'text/csv; charset=utf-8', ext: 'csv', nombre: 'historial_cambios', armar: csvCambios },
    pdf: { tipo: 'application/pdf', ext: 'pdf', armar: pdfRegistro },
  };
  // ---------- Cumplimiento STPS: panel, capacitación y contratos ----------
  r.get('/cumplimiento', async (req, res) => {
    res.json({ ...(await panelCumplimiento(db, req.empresa)), capacitaciones: await capacitacionesPresenciales(db, req.empresa.id) });
  });
  r.post('/capacitaciones', async (req, res) => {
    const x = await registrarCapacitacionPresencial(db, req.empresa, req.body ?? {}, req.usuario);
    if (x.error) return res.status(x.status).json({ error: x.error });
    res.status(201).json(x);
  });
  r.post('/empleados/:id/contrato', async (req, res) => {
    const x = await registrarContrato(db, req.empresa, Number(req.params.id) || 0, req.body ?? {}, req.usuario);
    if (x.error) return res.status(x.status).json({ error: x.error });
    res.status(201).json(x);
  });
  // Archivo de evidencia de un evento de la empresa (hoja en papel, contrato, lista de asistencia), verificado con su huella.
  r.get('/evidencia/:eventoId', async (req, res) => {
    const { rows: [e] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1 AND empresa_id = $2`, [Number(req.params.eventoId) || 0, req.empresa.id]);
    const ev = e?.datos.evidencia;
    if (!ev?.foto_archivo) return res.status(404).json({ error: 'Sin archivo' });
    let bytes;
    try { bytes = await readFile(path.join(dirAlmacen(), 'fotos', path.basename(ev.foto_archivo))); } catch { return res.status(404).json({ error: 'No se encontró el archivo' }); }
    if (sha256(bytes) !== ev.foto_sha256) return res.status(409).json({ error: 'El archivo no coincide con su huella: fue alterado' });
    res.type(path.extname(ev.foto_archivo)).set('Cache-Control', 'private, no-store').send(bytes);
  });

  // ---------- Registro alterno (lineamientos de la STPS) ----------
  r.post('/registro-alterno', async (req, res) => {
    const r2 = await capturarRegistroAlterno(db, req.empresa, req.body ?? {}, req.usuario);
    if (r2.error) {
      const { status, error, ...extra } = r2;
      return res.status(status).json({ error, ...extra });
    }
    res.status(201).json(r2);
  });
  r.get('/registro-alterno', async (req, res) => {
    const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.desde ?? '')) ? req.query.desde : sumarDias(fechaLocal(new Date(), req.empresa.zona_horaria), -60);
    res.json({ dias_max: DIAS_MAX_ALTERNO, registros: await registrosAlternos(db, req.empresa.id, desde) });
  });
  // Hoja para imprimir y tener en la entrada por si falla la luz o la tablet.
  r.get('/formato-papel', async (req, res) => {
    const centroId = req.query.centro_id ? Number(req.query.centro_id) || -1 : null;
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.fecha ?? '')) ? req.query.fecha.split('-').reverse().join('/') : null;
    const pdf = await formatoPapel(db, req.empresa, { centroId, fecha });
    if (!pdf) return res.status(404).json({ error: 'Centro de trabajo no encontrado' });
    res.type('application/pdf').set({ 'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment; filename="bitacora-en-papel.pdf"' }).send(pdf);
  });

  r.get('/exportar', async (req, res) => {
    const f = FORMATOS[req.query.formato];
    if (!f) return res.status(400).json({ error: 'Formato: json, csv, incidencias, cambios o pdf' });
    const x = await leerFiltros(db, req.empresa, req.query);
    if (x.error) return res.status(x.status).json({ error: x.error });
    if (!cupoExportar(`x${req.empresa.id}`)) return res.status(429).json({ error: 'Ya descargaste muchas veces en la última hora. Espera un poco.' });
    const d = await datosExportacion(db, req.empresa, x.filtros);
    const cuerpo = await f.armar(d);
    await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: req.empresa.id, clase: 'nota',
      datos: { asunto: 'exportacion_registro', formato: req.query.formato, filtros: d.filtros, registrado_por: req.usuario.nombre },
    }));
    res.type(f.tipo).set('Cache-Control', 'private, no-store')
      .attachment(`codiwork-${f.nombre ?? 'registro_jornada'}-${x.filtros.desde}-a-${x.filtros.hasta}.${f.ext}`).send(cuerpo);
  });

  // Documento para la autoridad: ZIP con todo lo anterior y manifiesto SHA-256; la entrega queda en la bitácora.
  r.post('/exportar/autoridad', async (req, res) => {
    const x = await leerFiltros(db, req.empresa, req.body ?? {});
    if (x.error) return res.status(x.status).json({ error: x.error });
    if (!cupoExportar(`x${req.empresa.id}`)) return res.status(429).json({ error: 'Ya descargaste muchas veces en la última hora. Espera un poco.' });
    const motivo = limpio(req.body?.motivo)?.slice(0, 300) ?? null;
    try {
      await documentoAutoridad(db, req.empresa, x.filtros, { generadoPor: req.usuario.nombre, motivo }, async ({ huella, evento }) => {
        res.type('application/zip').set({ 'Cache-Control': 'private, no-store', 'X-Manifiesto-Sha256': huella, 'X-Evento-Bitacora': String(evento) })
          .attachment(`codiwork-documento-autoridad-${x.filtros.desde}-a-${x.filtros.hasta}.zip`);
        return res;
      });
    } catch (e) {
      if (!res.headersSent) return res.status(500).json({ error: 'No se pudo generar el documento' });
      console.error('Documento para la autoridad:', e.message);
      res.destroy();
    }
  });

  r.get('/expediente.pdf', async (req, res) => {
    const empleadoId = Number(req.query.empleado_id);
    const desde = String(req.query.desde ?? '');
    const hasta = String(req.query.hasta ?? '');
    if (!Number.isInteger(empleadoId) || !FECHA.test(desde) || !FECHA.test(hasta) || desde > hasta) {
      return res.status(400).json({ error: 'empleado_id, desde y hasta (AAAA-MM-DD) son obligatorios' });
    }
    if (sumarDias(desde, 400) < hasta) return res.status(400).json({ error: 'El periodo máximo es de 400 días' });
    const generadoPor = limpio(req.query.generado_por) ?? req.usuario.nombre;
    const pdf = await generarExpediente(db, req.empresa, { empleadoId, desde, hasta, generadoPor });
    if (!pdf) return res.status(404).json({ error: 'Empleado no encontrado' });
    res.set('X-Expediente-Sha256', pdf.huella).set('Access-Control-Expose-Headers', 'X-Expediente-Sha256');
    res.type('application/pdf').attachment(pdf.nombreArchivo).send(pdf.buffer);
  });

  // Nuevo PIN (olvido o sospecha de que alguien más lo usa). El PIN nunca se guarda en claro.
  r.post('/empleados/:id/pin', async (req, res) => {
    const b = req.body ?? {};
    if (b.pin && !/^\d{4}$/.test(String(b.pin))) return res.status(400).json({ error: 'El PIN debe tener 4 dígitos' });
    const pin = b.pin ? String(b.pin) : await pinLibre(db, req.empresa.id);
    try {
      const ok = await db.transaction(async (tx) => {
        const { rows: [e] } = await tx.query(
          `UPDATE empleados SET pin_indice = $3 WHERE id = $1 AND empresa_id = $2 RETURNING id`,
          [Number(req.params.id), req.empresa.id, indicePin(req.empresa.id, pin)],
        );
        if (!e) return false;
        await agregarEvento(tx, {
          empresa_id: req.empresa.id, empleado_id: e.id, clase: 'nota',
          datos: { asunto: 'cambio_pin', registrado_por: limpio(b.registrado_por) ?? 'RH' },
        });
        return true;
      });
      if (!ok) return res.status(404).json({ error: 'Empleado no encontrado' });
      res.json({ pin });
    } catch (e) {
      if (esDuplicado(e)) return res.status(409).json({ error: 'Ese PIN ya lo usa otra persona' });
      throw e;
    }
  });

  // Detalle de la semana de un empleado: jornadas calculadas y todos los eventos (incluidos originales corregidos).
  r.get('/empleados/:id/semana', async (req, res) => {
    const lunes = lunesDeReq(req);
    const { rows: [emp] } = await db.query(
      `SELECT id, numero, nombre, puesto, modalidad, tipo_jornada, hora_entrada, dias_descanso, fecha_ingreso, creado_en FROM empleados WHERE id = $1 AND empresa_id = $2`,
      [Number(req.params.id), req.empresa.id],
    );
    if (!emp) return res.status(404).json({ error: 'Empleado no encontrado' });
    const [s] = await semanasDeEmpleados(db, req.empresa, [emp], lunes);
    const { rows: eventos } = await db.query(
      `SELECT id, clase, hora, hora_servidor, datos, hash FROM bitacora
        WHERE empresa_id = $1 AND empleado_id = $2 AND hora_servidor >= $3::date - 1 AND hora_servidor < $3::date + 9
        ORDER BY id`,
      [req.empresa.id, emp.id, lunes],
    );
    res.json({ ...s, eventos });
  });

  // ---------- Correcciones ----------
  r.get('/correcciones', async (req, res) => {
    const estado = ['pendiente', 'aprobada', 'rechazada'].includes(req.query.estado) ? req.query.estado : undefined;
    // Las pendientes llevan cuántos días hábiles tienen sin respuesta (alerta a los 5).
    res.json((await listarCorrecciones(db, req.empresa.id, estado)).map((c) => conAntiguedad(c, req.empresa.zona_horaria)));
  });

  // Solicitar: agregar una checada que faltó o reemplazar una existente. El original nunca se toca.
  r.post('/correcciones', async (req, res) => {
    const { empleado_id, reemplaza = null, tipo, hora, motivo, solicitado_por, categoria } = req.body ?? {};
    const r2 = await solicitarCorreccion(db, req.empresa.id, {
      empleadoId: empleado_id, reemplaza, tipo, hora, motivo, solicitadoPor: solicitado_por, origen: 'rh', categoria,
    });
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.status(201).json({ id: r2.id, estado: 'pendiente' });
  });

  // Retardo con permiso: la hora real no cambia, pero el retardo deja de contar como incidencia.
  r.post('/justificaciones', async (req, res) => {
    const { empleado_id, fecha, motivo, autorizado_por, registrado_por } = req.body ?? {};
    const r2 = await db.transaction((tx) => justificarRetardo(tx, req.empresa, {
      empleadoId: empleado_id, fecha, motivo, autorizadoPor: autorizado_por, registradoPor: registrado_por,
    }));
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.status(201).json({ evento: r2.evento.id });
  });

  // aprobar: aplica la hora propuesta. justificar (con aprobar=false): conserva la hora real y deja el retardo con permiso.
  r.post('/correcciones/:id/decidir', async (req, res) => {
    const { aprobar, decidido_por, justificar = false } = req.body ?? {};
    const comentario = typeof req.body?.comentario === 'string' && req.body.comentario.trim() ? req.body.comentario.trim().slice(0, 500) : null;
    if (typeof aprobar !== 'boolean' || !decidido_por?.trim()) {
      return res.status(400).json({ error: 'aprobar (true/false) y decidido_por son obligatorios' });
    }
    if (justificar && aprobar) return res.status(400).json({ error: 'Justificar conserva la hora real: no se puede junto con aprobar' });
    if (justificar && !comentario) return res.status(400).json({ error: 'Escribe el motivo del permiso para justificar el retardo' });
    const id = Number(req.params.id);
    const resultado = await db.transaction(async (tx) => {
      // Bloquea la cadena primero para que dos personas no decidan la misma corrección a la vez.
      await tx.query(`SELECT 1 FROM cadena_cabeza WHERE empresa_id = $1 FOR UPDATE`, [req.empresa.id]);
      const { rows: [sol] } = await tx.query(
        `SELECT id, empleado_id, hora, datos FROM bitacora WHERE id = $1 AND empresa_id = $2 AND clase = 'correccion_solicitada'`,
        [id, req.empresa.id],
      );
      if (!sol) return { status: 404, body: { error: 'Corrección no encontrada' } };
      const { rows: [ya] } = await tx.query(
        `SELECT id FROM bitacora WHERE empresa_id = $1 AND clase IN ('correccion_aprobada', 'correccion_rechazada')
            AND (datos->>'correccion_id')::int = $2`,
        [req.empresa.id, id],
      );
      if (ya) return { status: 409, body: { error: 'Esta corrección ya fue decidida' } };

      let justificacion = null;
      if (justificar) {
        if (sol.datos.tipo !== 'entrada') return { status: 400, body: { error: 'Solo se justifica el retardo de una entrada' } };
        // El día es el del registro original (si lo hay); si no, el de la hora propuesta.
        const { rows: [orig] } = sol.datos.reemplaza
          ? await tx.query(`SELECT hora FROM bitacora WHERE id = $1 AND empresa_id = $2`, [sol.datos.reemplaza, req.empresa.id])
          : { rows: [] };
        const fecha = fechaLocal(orig?.hora ?? sol.hora, req.empresa.zona_horaria);
        const j = await justificarRetardo(tx, req.empresa, {
          empleadoId: sol.empleado_id, fecha, motivo: comentario, autorizadoPor: decidido_por, registradoPor: decidido_por, correccionId: id,
        });
        if (j.error) return { status: j.status, body: { error: j.error } };
        justificacion = j.evento.id;
      }

      const evento = await agregarEvento(tx, {
        empresa_id: req.empresa.id,
        empleado_id: sol.empleado_id,
        clase: aprobar ? 'correccion_aprobada' : 'correccion_rechazada',
        hora: aprobar ? new Date(sol.hora) : undefined,
        datos: {
          correccion_id: id,
          tipo: sol.datos.tipo,
          reemplaza: sol.datos.reemplaza,
          motivo: sol.datos.motivo,
          categoria: categoriaCorreccion(sol.datos),
          solicitado_por: sol.datos.solicitado_por,
          decidido_por: decidido_por.trim(),
          comentario,
          ...(justificacion ? { justificada: true, justificacion } : {}),
          banderas: [],
        },
      });
      return {
        status: 200,
        body: { id, estado: aprobar ? 'aprobada' : 'rechazada', justificada: !!justificacion, evento: evento.id },
        aviso: { empleado_id: sol.empleado_id, aprobar, justificada: !!justificacion },
      };
    });
    if (resultado.aviso) {
      const { rows: [emp] } = await db.query(`SELECT id, nombre, telefono FROM empleados WHERE id = $1 AND empresa_id = $2`, [resultado.aviso.empleado_id, req.empresa.id]);
      if (emp) {
        await avisar(db, {
          empresaId: req.empresa.id, empleado: emp, evento: 'revision_resuelta', referencia: id,
          texto: { titulo: req.empresa.nombre, cuerpo: resultado.aviso.aprobar ? 'RH aprobó tu solicitud de revisión.'
            : resultado.aviso.justificada ? 'RH registró tu permiso: tu hora de entrada se conserva y el retardo no cuenta como incidencia.'
              : 'RH revisó tu solicitud y no la aprobó. Consulta el detalle en Mis registros.', url: `${urlApp()}/#/mi` },
        });
      }
    }
    res.status(resultado.status).json(resultado.body);
  });

  // ---------- Firmas semanales ----------
  r.get('/firmas', async (req, res) => {
    const lunes = lunesDeReq(req);
    const empleados = await empleadosActivos(db, req.empresa.id);
    const firmas = await firmasDeSemana(db, req.empresa, empleados, lunes);
    const { rows: msgs } = await db.query(
      `SELECT DISTINCT ON (referencia) referencia, estado, error, canal FROM mensajes WHERE empresa_id = $1 AND referencia = ANY($2::int[]) ORDER BY referencia, id DESC`,
      [req.empresa.id, [...firmas.values()].map((f) => f.resumen_id)],
    );
    const mensaje = new Map(msgs.map((m) => [m.referencia, { estado: m.estado, error: m.error, canal: m.canal }]));
    for (const f of firmas.values()) f.mensaje = mensaje.get(f.resumen_id) ?? null;
    res.json({
      semana: lunes,
      terminada: semanaTerminada(req.empresa, lunes),
      firmas: empleados.map((e) => ({ empleado: e, ...(firmas.get(e.id) ?? { estado: 'sin_enviar' }) })),
    });
  });

  // Envía (o reenvía tras una objeción) el resumen de la semana a cada trabajador.
  r.post('/firmas/enviar', async (req, res) => {
    const lunes = lunesDeReq({ query: { semana: req.body?.semana } , empresa: req.empresa });
    const soloEmpleado = req.body?.empleado_id ? Number(req.body.empleado_id) : null;
    if (!semanaTerminada(req.empresa, lunes)) return res.status(400).json({ error: 'Esta semana aún no termina: se envía a partir del lunes siguiente, con la semana completa.' });
    const enviados = (await enviarResumenes(db, req.empresa, lunes, { soloEmpleado })).map(({ codigo, ...e }) => ({
      ...e, ...(process.env.MODO_DEMO === 'true' ? { codigo_demo: codigo } : {}),
    }));
    res.json({ semana: lunes, enviados });
  });

  r.post('/firmas/:resumenId/recordar', async (req, res) => {
    const resumenId = Number(req.params.resumenId);
    const { rows: [resumen] } = await db.query(
      `SELECT b.id, b.empleado_id, b.datos, e.telefono FROM bitacora b JOIN empleados e ON e.id = b.empleado_id
        WHERE b.id = $1 AND b.empresa_id = $2 AND b.clase = 'resumen_enviado'`,
      [resumenId, req.empresa.id],
    );
    if (!resumen) return res.status(404).json({ error: 'Resumen no encontrado' });
    const { rows: [emp] } = await db.query(`SELECT id, nombre, tipo_jornada, hora_entrada, dias_descanso FROM empleados WHERE id = $1`, [resumen.empleado_id]);
    const firmas = await firmasDeSemana(db, req.empresa, [emp], resumen.datos.semana);
    const estado = firmas.get(resumen.empleado_id);
    if (estado?.estado === 'desactualizada') return res.status(409).json({ error: 'Sus registros cambiaron después de enviarle este resumen: usa “Reenviar” para mandarle el actualizado.' });
    if (estado?.resumen_id !== resumenId || estado.estado !== 'pendiente') {
      return res.status(409).json({ error: 'Este resumen ya no está pendiente' });
    }
    const codigo = generarCodigo();
    const sal = generarSal();
    const evento = await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: req.empresa.id, empleado_id: resumen.empleado_id, clase: 'recordatorio',
      datos: { resumen_id: resumenId, numero: estado.recordatorios + 1, codigo_sal: sal, codigo_hash: hashCodigo(sal, codigo) },
    }));
    await avisar(db, {
      empresaId: req.empresa.id, empleado: { ...emp, telefono: resumen.telefono }, evento: 'recordatorio_firma', referencia: resumenId,
      texto: { titulo: req.empresa.nombre, cuerpo: `Recordatorio: revisa y firma tu semana del ${fmtFecha(resumen.datos.semana)}.`, url: `${urlApp()}/a/${enlace('f', resumenId, codigo)}` },
      whatsapp: { plantilla: 'codiwork_recordatorio', variables: [emp.nombre.split(' ')[0], req.empresa.nombre, `tu semana del ${fmtFecha(resumen.datos.semana)}`], boton: enlace('f', resumenId, codigo) },
    });
    res.json({
      recordatorio: evento.id, numero: estado.recordatorios + 1,
      ...(process.env.MODO_DEMO === 'true' ? { codigo_demo: codigo } : {}),
    });
  });

  // ---------- Integridad y nómina ----------
  r.get('/cadena/verificar', async (req, res) => {
    res.json({ empresa: req.empresa.nombre, verificado_en: new Date(), ...(await verificarCadena(db, req.empresa.id)) });
  });

  // Prenómina para el contador: un periodo de pago cualquiera (semana, quincena, mes). El Excel se arma en el navegador.
  r.get('/prenomina', async (req, res) => {
    const { desde, hasta } = req.query;
    const error = errorDePeriodo(desde, hasta);
    if (error) return res.status(400).json({ error });
    res.json(await prenomina(db, req.empresa, desde, hasta));
  });

  r.get('/nomina.csv', async (req, res) => {
    const lunes = lunesDeReq(req);
    const empleados = await empleadosActivos(db, req.empresa.id);
    const semanas = await semanasDeEmpleados(db, req.empresa, empleados, lunes);
    const firmas = firmasConCambios(await estadoFirmas(db, req.empresa.id, lunes), semanas, req.empresa.zona_horaria);
    const celda = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const lineas = [
      ['numero', 'nombre', 'modalidad', 'semana', 'dias', 'horas_ordinarias', 'extra_dobles', 'extra_triples', 'jornadas_incompletas', 'retardos', 'minutos_retardo', 'descansos_trabajados', 'festivos_trabajados', 'faltas', 'faltas_por_validar', 'faltas_justificadas', 'permisos_sin_goce', 'vacaciones', 'incapacidad', 'firma', 'registro', 'permisos_con_goce', 'comisiones', 'fallas_tecnicas'],
      ...semanas.map((s) => [
        s.empleado.numero, s.empleado.nombre, s.empleado.modalidad, lunes, s.semana.dias, s.semana.ordinarias,
        s.semana.extraDobles, s.semana.extraTriples, s.semana.incompletas, s.semana.retardos, s.semana.minutosRetardo, s.semana.diasDescansoTrabajados, s.semana.festivosTrabajados,
        s.semana.faltas, s.semana.faltasPorValidar, s.semana.faltasJustificadas, s.semana.permisosSinGoce, s.semana.vacaciones, s.semana.incapacidad,
        firmas.get(s.empleado.id)?.estado ?? 'sin_enviar',
        // Exentos que registran: su registro es voluntario (lineamientos de la STPS).
        s.empleado.exento ? 'voluntario' : 'obligatorio',
        s.semana.permisosConGoce, s.semana.comisiones, s.semana.fallasTecnicas,
      ]),
    ];
    res.type('text/csv; charset=utf-8')
      .attachment(`nomina-${lunes}.csv`)
      .send('﻿' + lineas.map((l) => l.map(celda).join(',')).join('\r\n'));
  });

  return r;
}

/** Avisos de la NOM-037: a quién le aplica (más del 40% remoto) y quién está cerca del umbral. */
function alertasNom037(emp, r) {
  if (!r || r.horas_totales === 0) return [];
  const nombre = emp.nombre;
  const base = { empleado_id: emp.id };
  if (r.porcentaje > UMBRAL_NOM037 && emp.modalidad !== 'home_office') {
    return [{ ...base, nivel: 'alta', codigo: 'nom037_aplica', mensaje: `${nombre} trabajó ${r.porcentaje}% fuera del centro de trabajo en las últimas 4 semanas: le aplica la NOM-037 (teletrabajo)` }];
  }
  if (r.porcentaje > UMBRAL_NOM037 - 10 && r.porcentaje <= UMBRAL_NOM037) {
    return [{ ...base, nivel: 'media', codigo: 'nom037_cerca', mensaje: `${nombre} lleva ${r.porcentaje}% remoto en las últimas 4 semanas; arriba de ${UMBRAL_NOM037}% le aplica la NOM-037` }];
  }
  if (emp.modalidad === 'home_office' && r.porcentaje <= UMBRAL_NOM037) {
    return [{ ...base, nivel: 'media', codigo: 'nom037_no_aplica', mensaje: `${nombre} está como home office pero solo registró ${r.porcentaje}% remoto en 4 semanas; revisa su modalidad` }];
  }
  return [];
}

/** En modo demo la respuesta incluye el código (en producción no se muestra). */
const conDemo = (obj, codigo) => (process.env.MODO_DEMO === 'true' ? { ...obj, codigo_demo: codigo } : obj);

const MODALIDADES = ['presencial', 'campo', 'home_office', 'hibrido'];
const JORNADAS = ['diurna', 'nocturna', 'mixta'];
const limpio = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
/** Centro de trabajo del cuerpo: número, o null si viene vacío (sin centro asignado). */
const centroDe = (b) => (b.centro_id === undefined || b.centro_id === null || b.centro_id === '' ? null : Number(b.centro_id));

/**
 * Clasificación ante el registro electrónico (lo que viene en el cuerpo, o lo de `antes`).
 * Si queda como obligado, se limpian el motivo y el detalle; el registro voluntario solo aplica a exentos.
 */
function exencionDe(b, antes) {
  const exento = typeof b.exento === 'boolean' ? b.exento : antes.exento;
  if (!exento) return { exento: false, motivo_exencion: null, detalle_exencion: null, registro_voluntario: true };
  const motivo = b.motivo_exencion !== undefined ? (b.motivo_exencion || null) : antes.motivo_exencion;
  const detalle = b.detalle_exencion !== undefined ? limpio(b.detalle_exencion)?.slice(0, 300) ?? null : antes.detalle_exencion;
  return {
    exento: true,
    motivo_exencion: motivo,
    detalle_exencion: motivo === 'otro' ? detalle : null,
    registro_voluntario: typeof b.registro_voluntario === 'boolean' ? b.registro_voluntario : antes.registro_voluntario,
  };
}
function errorExencion(x) {
  if (!x.exento) return null;
  if (!x.motivo_exencion || !MOTIVOS_EXENCION[x.motivo_exencion]) return 'Indica el motivo de la exención';
  if (x.motivo_exencion === 'otro' && !x.detalle_exencion) return 'Describe el trabajo especial por el que está exento';
  return null;
}

function validarEmpleado(b, { alta }) {
  if (alta) {
    if (!limpio(String(b.numero ?? ''))) return 'El número de empleado es obligatorio';
    if (!limpio(b.nombre)) return 'El nombre es obligatorio';
    if (!b.modalidad) return 'La modalidad es obligatoria';
    if (!normalizarCurp(b.curp)) return 'La CURP es obligatoria (la pide la STPS para el registro de jornada)';
    if (!limpio(b.puesto)) return 'El puesto o categoría es obligatorio (lo pide la STPS para el registro de jornada)';
  } else if (b.nombre !== undefined && !limpio(b.nombre)) {
    return 'El nombre no puede quedar vacío';
  }
  if (b.curp !== undefined && normalizarCurp(b.curp)) {
    const e = errorCurp(normalizarCurp(b.curp));
    if (e) return e;
  }
  const centro = centroDe(b);
  if (centro !== null && !(Number.isInteger(centro) && centro > 0)) return 'Centro de trabajo inválido';
  if (b.exento !== undefined && typeof b.exento !== 'boolean') return 'Indica si está obligado al registro o exento';
  if (b.registro_voluntario !== undefined && typeof b.registro_voluntario !== 'boolean') return 'Registro voluntario inválido';
  if (b.motivo_exencion !== undefined && b.motivo_exencion !== null && b.motivo_exencion !== '' && !MOTIVOS_EXENCION[b.motivo_exencion]) return 'Motivo de exención inválido';
  if (alta) {
    const e = errorExencion(exencionDe(b, { exento: false, motivo_exencion: null, detalle_exencion: null, registro_voluntario: true }));
    if (e) return e;
  }
  if (b.modalidad !== undefined && !MODALIDADES.includes(b.modalidad)) return 'Modalidad inválida';
  if (b.tipo_jornada !== undefined && !JORNADAS.includes(b.tipo_jornada)) return 'Tipo de jornada inválido';
  if (b.pin && !/^\d{4}$/.test(String(b.pin))) return 'El PIN debe tener 4 dígitos';
  if (b.telefono && normalizarTelefono(b.telefono) === undefined) return 'Teléfono inválido (10 dígitos, con o sin +52)';
  if (b.hora_entrada !== undefined && normalizarHora(b.hora_entrada) === undefined) return 'Hora de entrada inválida (por ejemplo 09:00)';
  if (b.dias_descanso !== undefined && normalizarDescanso(b.dias_descanso) === undefined) return 'Días de descanso inválidos';
  if (b.fecha_ingreso) {
    const real = FECHA.test(String(b.fecha_ingreso)) && !Number.isNaN(Date.parse(`${b.fecha_ingreso}T12:00:00Z`)) && new Date(`${b.fecha_ingreso}T12:00:00Z`).toISOString().slice(0, 10) === b.fecha_ingreso;
    if (!real) return 'Fecha de ingreso inválida';
    if (b.fecha_ingreso > new Date().toISOString().slice(0, 10) || b.fecha_ingreso < '1950-01-01') return 'La fecha de ingreso no puede ser futura';
  }
  return null;
}

const PINES_OBVIOS = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '2580', '1212']);

/** PIN de 4 dígitos que nadie más usa en la empresa (evita los obvios). */
async function pinLibre(db, empresaId) {
  const { rows } = await db.query(`SELECT pin_indice FROM empleados WHERE empresa_id = $1 AND pin_indice IS NOT NULL`, [empresaId]);
  return pinAleatorio(empresaId, new Set(rows.map((r) => r.pin_indice)));
}

/** Igual, contra un conjunto en memoria (lo actualiza). Útil para importaciones grandes. */
function pinAleatorio(empresaId, usados) {
  if (usados.size > 8000) throw new Error('Quedan pocos PINs de 4 dígitos libres; usa gafete con QR o PIN más largo');
  for (let i = 0; i < 1000; i++) {
    const pin = String(randomInt(0, 10_000)).padStart(4, '0');
    if (PINES_OBVIOS.has(pin)) continue;
    const idx = indicePin(empresaId, pin);
    if (!usados.has(idx)) { usados.add(idx); return pin; }
  }
  throw new Error('No se encontró un PIN libre');
}

const sinAcentos = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Teléfono a formato +52XXXXXXXXXX. Devuelve null si viene vacío, o undefined si no es válido. */
export function normalizarTelefono(valor) {
  const digitos = String(valor ?? '').replace(/\D/g, '');
  if (!digitos) return null;
  if (digitos.length === 10) return `+52${digitos}`;
  if (digitos.length === 12 && digitos.startsWith('52')) return `+${digitos}`;
  if (digitos.length === 13 && digitos.startsWith('521')) return `+52${digitos.slice(3)}`;
  return undefined;
}

const MAPA_MODALIDAD = {
  presencial: 'presencial', oficina: 'presencial', planta: 'presencial', tienda: 'presencial', sucursal: 'presencial',
  campo: 'campo', ruta: 'campo', foraneo: 'campo', guardia: 'campo', chofer: 'campo', tecnico: 'campo',
  'home office': 'home_office', home_office: 'home_office', homeoffice: 'home_office', remoto: 'home_office',
  teletrabajo: 'home_office', 'en casa': 'home_office', casa: 'home_office',
  hibrido: 'hibrido', hibrida: 'hibrido', mixto: 'hibrido', mixta: 'hibrido', 'home office parcial': 'hibrido',
};
const MAPA_JORNADA = { diurna: 'diurna', dia: 'diurna', nocturna: 'nocturna', noche: 'nocturna', mixta: 'mixta' };

/** Limpia y valida una fila del archivo. Los campos vacíos opcionales quedan en null. */
export function normalizarFila(f, errores) {
  const texto = (v) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());
  const numero = texto(f.numero);
  const nombre = texto(f.nombre);
  if (!numero) errores.push('Falta el número de empleado');
  if (!nombre) errores.push('Falta el nombre');

  let modalidad = null;
  if (texto(f.modalidad)) {
    modalidad = MAPA_MODALIDAD[sinAcentos(f.modalidad)] ?? null;
    if (!modalidad) errores.push(`Modalidad "${texto(f.modalidad)}" no reconocida (usa presencial, campo, home office o híbrido)`);
  } else {
    errores.push('Falta la modalidad');
  }

  let tipo_jornada = null;
  if (texto(f.jornada)) {
    tipo_jornada = MAPA_JORNADA[sinAcentos(f.jornada)] ?? null;
    if (!tipo_jornada) errores.push(`Jornada "${texto(f.jornada)}" no reconocida (usa diurna, nocturna o mixta)`);
  }

  let curp = normalizarCurp(f.curp);
  if (curp && errorCurp(curp)) { errores.push(`CURP "${texto(f.curp)}" inválida. ${errorCurp(curp)}`); curp = null; }

  const telefono = normalizarTelefono(f.telefono);
  if (telefono === undefined) errores.push(`Teléfono "${texto(f.telefono)}" inválido (10 dígitos)`);

  let pin = texto(f.pin) || null;
  if (pin && /^\d{1,3}$/.test(pin)) pin = pin.padStart(4, '0'); // Excel quita los ceros a la izquierda
  if (pin && !/^\d{4}$/.test(pin)) { errores.push('El PIN debe tener 4 dígitos'); pin = null; }

  const hora_entrada = normalizarHora(typeof f.hora_entrada === 'number' ? f.hora_entrada : texto(f.hora_entrada));
  if (hora_entrada === undefined) errores.push(`Hora de entrada "${texto(f.hora_entrada)}" inválida (por ejemplo 09:00)`);

  return { numero, nombre, curp, puesto: texto(f.puesto) || null, telefono: telefono ?? null, modalidad, tipo_jornada, pin, hora_entrada: hora_entrada ?? null };
}

const TEXTO_BANDERA = {
  sin_foto: 'checada sin foto',
  hora_dispositivo_no_cuadra: 'la hora del dispositivo no cuadra con la del servidor',
  secuencia_irregular: 'checada fuera de secuencia (p. ej. dos entradas seguidas)',
  fuera_de_zona: 'checó lejos del sitio esperado',
  sin_conexion: 'registro enviado sin conexión (hora del dispositivo)',
  sin_ubicacion: 'checada de campo sin ubicación',
  gps_impreciso: 'ubicación poco precisa',
  sin_convenio: 'checó sin convenio firmado: no se guardó selfie ni ubicación',
  fuera_de_jornada: 'registro de campo fuera de su jornada',
};
