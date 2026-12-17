// "Mi checador": el trabajador registra desde su celular o computadora (home office e híbridos).
// El dispositivo se vincula una vez con un código por WhatsApp; después se identifica con un token
// que solo se guarda como hash. A distancia se registra IP y dispositivo, nunca la ubicación
// del domicilio. Solo en modalidad de campo se toman selfie y GPS, únicamente al momento de registrar.
import { marcaVoluntario, NO_REGISTRA, noRegistra } from '../cumplimiento.js';
import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { agregarEvento, sha256 } from '../lib/cadena.js';
import {
  avisosJornada, fechaLocal, inicioDelDiaLocal, JORNADA_DIARIA, lugarDe, lunesDe, minutosDeRetardo, normalizarHora, sumarDias,
} from '../lib/jornada.js';
import { notificar } from '../lib/whatsapp.js';
import { generarCodigo, generarSal, hashCodigo, igualSeguro } from '../lib/seguridad.js';
import { normalizarTelefono } from './rh.js';
import { limitador } from '../lib/limitador.js';
import { estadoCuenta } from '../lib/cuenta.js';
import { avisoPrivacidad } from '../documentos/convenio.js';
import { configuracion } from '../lib/whatsapp.js';
import { nipDesdeApp, usarNipDispositivo } from '../lib/enlaces.js';
import { convenioDe, firmarConvenio, firmarSemana, objetarSemana, pendientesDe, resumenDe, resumenVigente } from '../lib/firmar.js';
import { clavePublica, pushConfigurado, suscripcionValida } from '../lib/push.js';
import { guardarFoto } from '../lib/almacen.js';
import { evaluarUbicacion, horaDeEnvio, ID_CLIENTE, normalizarGps } from '../lib/campo.js';
import {
  instanteLocal, listarCorrecciones, obtenerEmpresa, secuenciaValida, semanasDeEmpleados, sitiosDeEmpleado, solicitarCorreccion,
  tieneConvenioFirmado, TIPOS_CHECADA, tiposPermitidos, ultimaChecada, ultimaChecadaAntes, visitaAbierta,
} from '../servicios.js';

const DIAS_REVISION = 7;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const MODALIDADES_REMOTAS = ['home_office', 'hibrido'];
const LUGARES = ['casa', 'otro'];
const VIDA_CODIGO_MS = 10 * 60 * 1000;
const INTENTOS_MAX = 5;
const DESFASE_MAX_MS = 5 * 60 * 1000;
const hashToken = (t) => sha256(`dispositivo:${t}`);


export function rutasYo(db) {
  const r = Router();
  const porIp = limitador(10, 15 * 60 * 1000);
  const porTelefono = limitador(3, 15 * 60 * 1000);

  // ---------- Vincular dispositivo ----------
  // Siempre responde igual, exista o no el número, para no revelar quién trabaja en la empresa.
  r.post('/activar/solicitar', async (req, res) => {
    const telefono = normalizarTelefono(req.body?.telefono);
    if (!telefono) return res.status(400).json({ error: 'Escribe tu celular a 10 dígitos' });
    if (!porIp(req.ip) || !porTelefono(telefono)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });

    const respuesta = { ok: true, mensaje: 'Si tu número está registrado, te llegará un código.' };
    const { rows: [emp] } = await db.query(
      `SELECT e.id, e.empresa_id, e.nombre, e.telefono FROM empleados e JOIN empresas em ON em.id = e.empresa_id AND em.activa
        WHERE e.telefono = $1 AND e.activo ORDER BY e.id DESC LIMIT 1`, [telefono],
    );
    if (!emp) {
      // En producción la respuesta es idéntica (no revela quién trabaja ahí). En demo se aclara para no confundir.
      return res.json(process.env.MODO_DEMO === 'true'
        ? { ...respuesta, demo_aviso: 'Modo demo: ese número no pertenece a ningún empleado activo. Dalo de alta en el panel de RH con ese celular.' }
        : respuesta);
    }

    const codigo = generarCodigo();
    const sal = generarSal();
    await db.query(`UPDATE activaciones SET usado_en = now() WHERE empleado_id = $1 AND usado_en IS NULL`, [emp.id]);
    await db.query(
      `INSERT INTO activaciones (empleado_id, codigo_sal, codigo_hash, expira) VALUES ($1, $2, $3, $4)`,
      [emp.id, sal, hashCodigo(sal, codigo), new Date(Date.now() + VIDA_CODIGO_MS)],
    );
    await notificar(db, {
      empresaId: emp.empresa_id, empleadoId: emp.id, telefono: emp.telefono, plantilla: 'codiwork_codigo', variables: [codigo],
      consola: `Codiwork: tu código para activar Mi checador es ${codigo}. Vence en 10 minutos.`,
    });
    res.json(process.env.MODO_DEMO === 'true' ? { ...respuesta, codigo_demo: codigo } : respuesta);
  });

  r.post('/activar/confirmar', async (req, res) => {
    const telefono = normalizarTelefono(req.body?.telefono);
    const codigo = String(req.body?.codigo ?? '');
    if (!telefono || !/^\d{6}$/.test(codigo)) return res.status(400).json({ error: 'Celular o código inválido' });
    if (!porIp(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });

    const { rows: [act] } = await db.query(
      `SELECT a.id, a.codigo_sal, a.codigo_hash, a.intentos, e.id AS empleado_id, e.empresa_id, e.nombre
         FROM activaciones a JOIN empleados e ON e.id = a.empleado_id
        WHERE e.telefono = $1 AND e.activo AND a.usado_en IS NULL AND a.expira > now()
        ORDER BY a.id DESC LIMIT 1`,
      [telefono],
    );
    if (!act || act.intentos >= INTENTOS_MAX) return res.status(403).json({ error: 'Código incorrecto o vencido. Pide uno nuevo.' });
    if (!igualSeguro(hashCodigo(act.codigo_sal, codigo), act.codigo_hash)) {
      await db.query(`UPDATE activaciones SET intentos = intentos + 1 WHERE id = $1`, [act.id]);
      return res.status(403).json({ error: 'Código incorrecto o vencido. Pide uno nuevo.' });
    }

    const token = randomBytes(32).toString('base64url');
    const descripcion = describirDispositivo(req.get('user-agent'));
    const dispositivo = await db.transaction(async (tx) => {
      await tx.query(`UPDATE activaciones SET usado_en = now() WHERE id = $1`, [act.id]);
      const { rows: [d] } = await tx.query(
        `INSERT INTO dispositivos (empresa_id, empleado_id, token_hash, descripcion) VALUES ($1, $2, $3, $4) RETURNING id`,
        [act.empresa_id, act.empleado_id, hashToken(token), descripcion],
      );
      await agregarEvento(tx, {
        empresa_id: act.empresa_id, empleado_id: act.empleado_id, clase: 'nota',
        datos: { asunto: 'dispositivo_vinculado', dispositivo_id: d.id, descripcion, ip: req.ip, metodo: 'codigo_whatsapp' },
      });
      return d;
    });
    res.status(201).json({ token, dispositivo_id: dispositivo.id, nombre: act.nombre });
  });

  // Cómo se puede activar: con el QR de RH siempre; con código por WhatsApp solo si el WhatsApp oficial está encendido.
  r.get('/opciones', async (_req, res) => {
    const wa = Boolean((await configuracion(db).catch(() => null))?.activo);
    res.json({ whatsapp: wa });
  });

  // Vincular con el QR que RH muestra en persona. Un solo uso, 10 min. El celular anterior se desvincula.
  r.post('/vincular', async (req, res) => {
    if (!porIp(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    const qr = String(req.body?.token ?? '');
    const invalido = () => res.status(403).json({ error: 'Este código QR ya se usó o venció. Pide a RH que te muestre uno nuevo.' });
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(qr)) return invalido();
    const { rows: [v] } = await db.query(
      `SELECT q.id, q.empresa_id, q.empleado_id, e.nombre FROM vinculaciones_qr q
         JOIN empleados e ON e.id = q.empleado_id AND e.empresa_id = q.empresa_id AND e.activo
         JOIN empresas em ON em.id = q.empresa_id AND em.activa
        WHERE q.token_hash = $1 AND q.usado_en IS NULL AND q.expira > now()`,
      [sha256(`qr:${qr}`)],
    );
    if (!v) return invalido();
    const token = randomBytes(32).toString('base64url');
    const descripcion = describirDispositivo(req.get('user-agent'));
    const d = await db.transaction(async (tx) => {
      const { rows: [usado] } = await tx.query(`UPDATE vinculaciones_qr SET usado_en = now() WHERE id = $1 AND usado_en IS NULL RETURNING id`, [v.id]);
      if (!usado) return null;
      const { rows: viejos } = await tx.query(
        `UPDATE dispositivos SET revocado_en = now() WHERE empleado_id = $1 AND empresa_id = $2 AND revocado_en IS NULL RETURNING id`, [v.empleado_id, v.empresa_id],
      );
      for (const x of viejos) {
        await agregarEvento(tx, { empresa_id: v.empresa_id, empleado_id: v.empleado_id, clase: 'nota', datos: { asunto: 'dispositivo_desvinculado', dispositivo_id: x.id, por: 'nuevo_celular' } });
      }
      const { rows: [n] } = await tx.query(
        `INSERT INTO dispositivos (empresa_id, empleado_id, token_hash, descripcion, metodo) VALUES ($1, $2, $3, $4, 'qr') RETURNING id`,
        [v.empresa_id, v.empleado_id, hashToken(token), descripcion],
      );
      await agregarEvento(tx, {
        empresa_id: v.empresa_id, empleado_id: v.empleado_id, clase: 'nota',
        datos: { asunto: 'dispositivo_vinculado', dispositivo_id: n.id, descripcion, ip: req.ip, metodo: 'qr', vinculacion_id: v.id },
      });
      return n;
    });
    if (!d) return invalido();
    res.status(201).json({ token, dispositivo_id: d.id, nombre: v.nombre });
  });

  // ---------- A partir de aquí, con dispositivo vinculado ----------
  r.use(async (req, res, next) => {
    const token = req.get('x-dispositivo-token');
    if (!token) return res.status(401).json({ error: 'Activa Mi checador con tu celular' });
    const { rows: [d] } = await db.query(
      `SELECT d.id AS dispositivo_id, d.descripcion, e.id, e.empresa_id, e.numero, e.nombre, e.modalidad, e.tipo_jornada, e.telefono, e.hora_entrada, e.dias_descanso, e.fecha_ingreso, e.creado_en, e.sin_evidencia,
              e.exento, e.registro_voluntario
         FROM dispositivos d JOIN empleados e ON e.id = d.empleado_id
        WHERE d.token_hash = $1 AND d.revocado_en IS NULL AND e.activo`,
      [hashToken(token)],
    );
    if (!d) return res.status(401).json({ error: 'Este dispositivo ya no está vinculado. Actívalo de nuevo.' });
    await db.query(`UPDATE dispositivos SET ultimo_uso = now() WHERE id = $1`, [d.dispositivo_id]);
    req.trabajador = d;
    req.empresa = await obtenerEmpresa(db, d.empresa_id);
    if (!req.empresa || !estadoCuenta(req.empresa).registra) return res.status(403).json({ error: 'La cuenta de tu empresa no está activa. Avisa a Recursos Humanos.' });
    next();
  });

  r.get('/', async (req, res) => {
    const t = req.trabajador;
    const ahora = new Date();
    const hoy = fechaLocal(ahora, req.empresa.zona_horaria);
    const [s] = await semanasDeEmpleados(db, req.empresa, [t], lunesDe(hoy));
    const ultima = await ultimaChecada(db, t.empresa_id, t.id);
    const tipoUltimo = ultima?.datos.tipo;
    const campo = t.modalidad === 'campo' ? await sitiosDeEmpleado(db, t.empresa_id, t.id) : null;
    const enTramo = tipoUltimo === 'entrada' || tipoUltimo === 'regreso_comida';
    const jornadaHoy = [...s.jornadas].reverse().find((j) => j.incompleta || j.fecha === hoy) ?? null;
    const enCurso = jornadaHoy?.incompleta ?? false;

    res.json({
      avisos: avisosJornada(jornadaHoy, { ahora, enPausa: tipoUltimo === 'salida_comida', diariaMin: (JORNADA_DIARIA[t.tipo_jornada] ?? 8) * 60 }),
      campo: campo && {
        sitios: campo.sitios.map(({ id, nombre }) => ({ id, nombre })), asignados: campo.asignados,
        convenio_firmado: !t.sin_evidencia && await tieneConvenioFirmado(db, t.empresa_id, t.id), sin_evidencia: t.sin_evidencia,
        visita: await visitaAbierta(db, t.empresa_id, t.id),
      },
      empleado: { id: t.id, nombre: t.nombre, numero: t.numero, modalidad: t.modalidad, tipo_jornada: t.tipo_jornada },
      empresa: req.empresa.nombre,
      domicilio: req.empresa.domicilio,
      dispositivo: t.descripcion,
      puede_remoto: MODALIDADES_REMOTAS.includes(t.modalidad),
      hora_servidor: ahora,
      estado: !enCurso ? 'fuera' : enTramo ? 'trabajando' : 'en_pausa',
      lugar_actual: enTramo ? lugarDe(ultima) : null,
      ultima: ultima ? { tipo: tipoUltimo, hora: ultima.hora, lugar: lugarDe(ultima), origen: ultima.datos.origen ?? null } : null,
      permitidos: tiposPermitidos(tipoUltimo),
      hoy: {
        // Minutos de tramos cerrados; si está trabajando, el cliente suma desde `ultima.hora`.
        minutos_cerrados: jornadaHoy?.minutosTrabajados ?? 0,
        inicio: jornadaHoy?.entrada ?? null,
        jornada_diaria_min: (JORNADA_DIARIA[t.tipo_jornada] ?? 8) * 60,
        hora_entrada: t.hora_entrada,
        tolerancia_min: req.empresa.tolerancia_retardo_min,
        retardo_min: jornadaHoy?.retardo_min ?? null,
        retardo_con_permiso: !!(jornadaHoy?.retardo_min && jornadaHoy?.justificacion),
      },
      semana: {
        lunes: s.lunes, total: s.semana.total, tope: s.semana.regla.topeSemanal,
        extra: Math.round((s.semana.extraDobles + s.semana.extraTriples) * 100) / 100,
        porcentaje_remoto: s.semana.porcentajeRemoto, dias_por_lugar: s.semana.diasPorLugar,
      },
    });
  });

  // ---------- Campo ----------
  // Un registro repetido (mismo id_cliente) devuelve el que ya existe: reenviar nunca duplica.
  const yaRegistrado = async (tx, t, idCliente) => (await tx.query(
    `SELECT id, clase, hora, datos FROM bitacora WHERE empresa_id = $1 AND empleado_id = $2 AND datos->>'id_cliente' = $3`,
    [t.empresa_id, t.id, idCliente],
  )).rows[0];

  /** Guarda un evento de campo una sola vez. `armar(tx, hora)` devuelve sus datos. */
  async function registrarCampo(req, clase, envio, armar) {
    const t = req.trabajador;
    const idCliente = req.body.id_cliente;
    try {
      return await db.transaction(async (tx) => {
        // Bloquea la cadena primero: dos envíos simultáneos se atienden uno por uno.
        await tx.query(`SELECT 1 FROM cadena_cabeza WHERE empresa_id = $1 FOR UPDATE`, [t.empresa_id]);
        const ya = await yaRegistrado(tx, t, idCliente);
        if (ya) return ya;
        const datos = await armar(tx, envio.hora ?? new Date());
        return agregarEvento(tx, { empresa_id: t.empresa_id, empleado_id: t.id, clase, hora: envio.hora, datos: { ...datos, id_cliente: idCliente } });
      });
    } catch (e) {
      const ya = e.code === '23505' ? await yaRegistrado(db, t, idCliente) : null;
      if (ya) return ya;
      throw e;
    }
  }

  /** Valida lo común de un registro de campo. Responde el error y devuelve null si algo no cuadra. */
  async function prepararCampo(req, res) {
    const t = req.trabajador;
    const b = req.body ?? {};
    if (!ID_CLIENTE.test(String(b.id_cliente ?? ''))) { res.status(400).json({ error: 'Falta el identificador del registro' }); return null; }
    const envio = horaDeEnvio(b);
    if (envio.error) { res.status(400).json({ error: envio.error }); return null; }
    const banderas = [...envio.banderas];
    const evidencia = { ip: req.ip, dispositivo: t.descripcion, dispositivo_id: t.dispositivo_id };
    const consentido = !t.sin_evidencia && await tieneConvenioFirmado(db, t.empresa_id, t.id);
    const gps = consentido ? normalizarGps(b.gps) : null;
    if (gps) evidencia.gps = gps;
    if (!consentido && !t.sin_evidencia) banderas.push('sin_convenio'); // se registra la hora, pero sin selfie ni ubicación
    const disp = new Date(b.hora_dispositivo ?? NaN);
    const dispValida = !Number.isNaN(+disp);
    if (b.sin_conexion !== true && dispValida && Math.abs(Date.now() - disp) > DESFASE_MAX_MS) banderas.push('hora_dispositivo_no_cuadra');
    return { envio, banderas, evidencia, consentido, gps, hora_dispositivo: dispValida ? disp.toISOString() : null };
  }

  async function checarCampo(req, res) {
    const t = req.trabajador;
    const { tipo, foto } = req.body;
    // La comida es tiempo libre: ahí no se guarda selfie ni ubicación, aunque el teléfono las mande.
    const pausa = tipo === 'salida_comida' || tipo === 'regreso_comida';
    const p = await prepararCampo(req, res);
    if (!p) return;
    if (pausa) {
      delete p.evidencia.gps;
      p.banderas = p.banderas.filter((x) => x !== 'sin_convenio');
    } else if (p.consentido) {
      const f = await guardarFoto(foto);
      if (f) Object.assign(p.evidencia, f); else p.banderas.push('sin_foto');
      const { sitios, asignados } = await sitiosDeEmpleado(db, t.empresa_id, t.id);
      const u = evaluarUbicacion(p.gps, sitios, asignados);
      p.banderas.push(...u.banderas);
      if (u.sitio) p.evidencia.sitio = u.sitio;
    }
    const evento = await registrarCampo(req, 'checada', p.envio, async (tx, hora) => {
      const ultima = await ultimaChecadaAntes(tx, t.empresa_id, t.id, hora);
      if (!secuenciaValida(ultima?.datos.tipo, tipo)) p.banderas.push('secuencia_irregular');
      return { tipo, origen: 'app', lugar: 'campo', hora_dispositivo: p.hora_dispositivo, ...p.envio.datos, ...marcaVoluntario(t), evidencia: p.evidencia, banderas: p.banderas };
    });
    if (evento.clase !== 'checada') return res.status(409).json({ error: 'Ese identificador ya se usó en otro registro' });
    const z = req.empresa.zona_horaria;
    const d = evento.datos;
    res.status(201).json({
      id: evento.id, tipo: d.tipo, hora: evento.hora, lugar: 'campo', banderas: d.banderas, sitio: d.evidencia.sitio ?? null,
      retardo_min: d.tipo === 'entrada' ? minutosDeRetardo(evento.hora, fechaLocal(evento.hora, z), t.hora_entrada, req.empresa.tolerancia_retardo_min, z) : null,
    });
  }

  // Visitas (llegada / salida) y puntos de rondín (QR). No cuentan horas: son constancia de dónde estuvo.
  r.post('/visita', async (req, res) => {
    const t = req.trabajador;
    if (t.modalidad !== 'campo') return res.status(403).json({ error: 'Las visitas y rondines son para personal de campo' });
    const b = req.body ?? {};
    if (!['llegada', 'salida', 'punto'].includes(b.accion)) return res.status(400).json({ error: 'Acción inválida' });
    const texto = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
    const datos = { accion: b.accion, nota: texto(b.nota, 500), sitio_id: null, lugar_nombre: null };
    let sitio = null;
    if (b.accion === 'punto') {
      const { rows: [punto] } = await db.query(
        `SELECT p.id, p.nombre, s.id AS sitio_id, s.nombre AS sitio, s.lat, s.lng, s.radio_m
           FROM puntos_ronda p JOIN sitios s ON s.id = p.sitio_id
          WHERE p.codigo = $1 AND p.empresa_id = $2 AND p.activo AND s.activo`,
        [String(b.punto ?? ''), t.empresa_id],
      );
      if (!punto) return res.status(404).json({ error: 'Este código de rondín no es de tu empresa o ya no está activo' });
      sitio = { id: punto.sitio_id, nombre: punto.sitio, lat: punto.lat, lng: punto.lng, radio_m: punto.radio_m };
      Object.assign(datos, { punto_id: punto.id, punto_nombre: punto.nombre, sitio_id: sitio.id, lugar_nombre: sitio.nombre });
    } else if (b.sitio_id) {
      const { rows: [s] } = await db.query(
        `SELECT id, nombre, lat, lng, radio_m FROM sitios WHERE id = $1 AND empresa_id = $2`, [Number(b.sitio_id) || 0, t.empresa_id],
      );
      if (!s) return res.status(404).json({ error: 'Sitio no encontrado' });
      sitio = s;
      Object.assign(datos, { sitio_id: s.id, lugar_nombre: s.nombre });
    } else {
      datos.lugar_nombre = texto(b.lugar, 120);
      if (!datos.lugar_nombre) return res.status(400).json({ error: 'Indica a qué cliente o lugar fuiste' });
    }
    const p = await prepararCampo(req, res);
    if (!p) return;
    if (p.consentido) {
      const u = evaluarUbicacion(p.gps, sitio ? [sitio] : [], Boolean(sitio));
      p.banderas.push(...u.banderas);
      if (u.sitio) p.evidencia.sitio = u.sitio;
    }
    const evento = await registrarCampo(req, 'visita', p.envio, async (tx, hora) => {
      const ultima = await ultimaChecadaAntes(tx, t.empresa_id, t.id, hora);
      if (!ultima || ultima.datos.tipo === 'salida') p.banderas.push('fuera_de_jornada');
      return { ...datos, hora_dispositivo: p.hora_dispositivo, ...p.envio.datos, evidencia: p.evidencia, banderas: p.banderas };
    });
    if (evento.clase !== 'visita') return res.status(409).json({ error: 'Ese identificador ya se usó en otro registro' });
    const d = evento.datos;
    res.status(201).json({ id: evento.id, accion: d.accion, hora: evento.hora, lugar: d.lugar_nombre, punto: d.punto_nombre ?? null, banderas: d.banderas });
  });

  r.post('/checar', async (req, res) => {
    const t = req.trabajador;
    if (noRegistra(t)) return res.status(422).json({ error: NO_REGISTRA });
    if (t.modalidad === 'campo') {
      if (!TIPOS_CHECADA.includes(req.body?.tipo)) return res.status(400).json({ error: 'Tipo de registro inválido' });
      return checarCampo(req, res);
    }
    if (!MODALIDADES_REMOTAS.includes(t.modalidad)) {
      return res.status(403).json({ error: 'Tu registro es en el kiosco de tu centro de trabajo. Si hoy trabajas desde casa, pide a RH que te cambie a modalidad híbrida.' });
    }
    const { tipo, hora_dispositivo } = req.body ?? {};
    if (!TIPOS_CHECADA.includes(tipo)) return res.status(400).json({ error: 'Tipo de registro inválido' });

    const evento = await db.transaction(async (tx) => {
      const ultima = await ultimaChecada(tx, t.empresa_id, t.id);
      const abreTramo = tipo === 'entrada' || tipo === 'regreso_comida';
      // Al abrir un tramo el trabajador dice dónde está; al cerrarlo se toma el lugar del tramo abierto.
      const lugar = abreTramo ? req.body?.lugar : (ultima ? lugarDe(ultima) : 'casa');
      if (abreTramo && !LUGARES.includes(lugar)) return { error: 'Indica si trabajas desde casa o desde otro lugar' };

      const banderas = [];
      if (!secuenciaValida(ultima?.datos.tipo, tipo)) banderas.push('secuencia_irregular');
      const disp = hora_dispositivo ? new Date(hora_dispositivo) : null;
      const dispValida = disp && !Number.isNaN(+disp);
      if (dispValida && Math.abs(Date.now() - disp) > DESFASE_MAX_MS) banderas.push('hora_dispositivo_no_cuadra');

      return agregarEvento(tx, {
        empresa_id: t.empresa_id, empleado_id: t.id, clase: 'checada',
        datos: {
          tipo, origen: 'web', lugar, ...marcaVoluntario(t),
          hora_dispositivo: dispValida ? disp.toISOString() : null,
          evidencia: { ip: req.ip, dispositivo: t.descripcion, dispositivo_id: t.dispositivo_id },
          banderas,
        },
      });
    });
    if (evento.error) return res.status(400).json({ error: evento.error });
    const z = req.empresa.zona_horaria;
    res.status(201).json({
      id: evento.id, tipo, hora: evento.hora, lugar: evento.datos.lugar, banderas: evento.datos.banderas,
      retardo_min: tipo === 'entrada' ? minutosDeRetardo(evento.hora, fechaLocal(evento.hora, z), t.hora_entrada, req.empresa.tolerancia_retardo_min, z) : null,
    });
  });

  r.get('/aviso', (req, res) => res.json({ texto: avisoPrivacidad(req.empresa, req.trabajador.modalidad) }));

  // ---------- Mis registros y revisiones ----------
  // Los últimos 7 días: lo que cuenta (con correcciones aplicadas) y las revisiones que el trabajador pidió.
  r.get('/registros', async (req, res) => {
    const t = req.trabajador;
    const z = req.empresa.zona_horaria;
    const hoy = fechaLocal(new Date(), z);
    const desde = sumarDias(hoy, -(DIAS_REVISION - 1));
    const { rows } = await db.query(
      `SELECT id, clase, hora, datos FROM bitacora
        WHERE empresa_id = $1 AND empleado_id = $2 AND clase IN ('checada', 'correccion_aprobada') AND hora >= $3
        ORDER BY hora, id`,
      [t.empresa_id, t.id, inicioDelDiaLocal(desde, z)],
    );
    const reemplazadas = new Set(rows.filter((e) => e.clase === 'correccion_aprobada' && e.datos.reemplaza).map((e) => e.datos.reemplaza));
    const correcciones = (await listarCorrecciones(db, t.empresa_id)).filter((c) => c.empleado_id === t.id && new Date(c.solicitada_en) >= inicioDelDiaLocal(desde, z));
    const pendientePor = new Map(correcciones.filter((c) => c.estado === 'pendiente' && c.original).map((c) => [c.original.id, c]));
    res.json({
      desde, hoy, dias: DIAS_REVISION,
      registros: rows.filter((e) => !reemplazadas.has(e.id)).map((e) => ({
        id: e.id, tipo: e.datos.tipo, hora: e.hora, fecha: fechaLocal(e.hora, z), lugar: lugarDe(e),
        corregido: e.clase === 'correccion_aprobada', revision_pendiente: pendientePor.has(e.id),
      })),
      revisiones: correcciones.map((c) => ({
        id: c.id, tipo: c.tipo, hora_propuesta: c.hora_propuesta, motivo: c.motivo, estado: c.estado,
        original: c.original ? { tipo: c.original.tipo, hora: c.original.hora } : null, comentario: c.decision?.comentario ?? null,
        justificada: c.decision?.justificada ?? false,
      })),
    });
  });

  // Pide a RH revisar un registro (hora equivocada) o agregar uno que faltó. Queda pendiente hasta que RH decida.
  r.post('/correccion', async (req, res) => {
    const t = req.trabajador;
    const z = req.empresa.zona_horaria;
    const { reemplaza = null, tipo, fecha, hora_local, motivo } = req.body ?? {};
    const hl = normalizarHora(hora_local);
    if (hl == null) return res.status(400).json({ error: 'Indica la hora correcta' });
    let dia = fecha;
    let tipoFinal = tipo;
    if (reemplaza) {
      const { rows: [orig] } = await db.query(
        `SELECT id, hora, datos FROM bitacora WHERE id = $1 AND empresa_id = $2 AND empleado_id = $3 AND clase IN ('checada', 'correccion_aprobada')`,
        [Number(reemplaza), t.empresa_id, t.id],
      );
      if (!orig) return res.status(404).json({ error: 'Registro no encontrado' });
      dia = fechaLocal(orig.hora, z);
      tipoFinal = orig.datos.tipo;
    }
    const hoy = fechaLocal(new Date(), z);
    if (!FECHA.test(String(dia)) || dia > hoy || dia < sumarDias(hoy, -(DIAS_REVISION - 1))) {
      return res.status(400).json({ error: `Solo puedes pedir revisión de los últimos ${DIAS_REVISION} días. Para algo anterior, habla con RH.` });
    }
    const r2 = await solicitarCorreccion(db, t.empresa_id, {
      empleadoId: t.id, reemplaza, tipo: tipoFinal, hora: instanteLocal(dia, hl, z), motivo,
      solicitadoPor: `${t.nombre} (desde Mi checador)`, origen: 'mi_checador',
    });
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.status(201).json({ id: r2.id, estado: 'pendiente' });
  });

  // ---------- Firmar en la app (canal "app"): ver con el dispositivo vinculado, firmar con el NIP ----------
  const evidenciaApp = (req) => ({ canal: 'app', metodo: 'nip', dispositivo_id: req.trabajador.dispositivo_id, dispositivo: req.trabajador.descripcion, ip: req.ip, agente: req.get('user-agent') ?? null });
  const ref = (req) => ({ empresaId: req.trabajador.empresa_id, empleadoId: req.trabajador.id });
  const fallo = (res, x) => res.status(x.status).json({ error: x.error, ...(x.sin_nip ? { sin_nip: true } : {}) });

  r.get('/firmas', async (req, res) => {
    const { rows: [e] } = await db.query(`SELECT nip_hash IS NOT NULL AS tiene FROM empleados WHERE id = $1`, [req.trabajador.id]);
    res.json({ pendientes: await pendientesDe(db, req.trabajador.empresa_id, req.trabajador.id), tiene_nip: e.tiene });
  });

  r.post('/firmas/semana', async (req, res) => {
    const x = await resumenDe(db, { ...ref(req), resumenId: Number(req.body?.resumen_id) });
    if (x.error) return fallo(res, x);
    res.json({ tipo: 'semana', empleado: req.trabajador.nombre, resumen: x.resumen.datos.resumen, vigente: await resumenVigente(db, x.resumen) });
  });

  r.post('/firmas/semana/confirmar', async (req, res) => {
    if (req.body?.acepto !== true) return res.status(400).json({ error: 'Marca que revisaste tus registros de cada día' });
    const x = await resumenDe(db, { ...ref(req), resumenId: Number(req.body?.resumen_id) });
    if (x.error) return fallo(res, x);
    const v = await usarNipDispositivo(db, req.trabajador, req.body?.nip);
    if (v.error) return fallo(res, v);
    const f = await firmarSemana(db, x.resumen, evidenciaApp(req));
    if (f.error) return fallo(res, f);
    res.status(201).json({ estado: 'firmada', evento: f.evento.id, hora: f.evento.hora });
  });

  r.post('/firmas/semana/objetar', async (req, res) => {
    const x = await resumenDe(db, { ...ref(req), resumenId: Number(req.body?.resumen_id) });
    if (x.error) return fallo(res, x);
    const { canal, dispositivo_id, ip } = evidenciaApp(req);
    const f = await objetarSemana(db, x.resumen, req.body?.motivo, { canal, dispositivo_id, ip });
    if (f.error) return fallo(res, f);
    res.status(201).json({ estado: 'objetada', evento: f.evento.id });
  });

  r.post('/firmas/convenio', async (req, res) => {
    const x = await convenioDe(db, { ...ref(req), convenioId: Number(req.body?.convenio_id) });
    if (x.error) return fallo(res, x);
    const c = x.convenio;
    res.json({ tipo: 'convenio', empleado: req.trabajador.nombre, version: c.datos.version, documentos: c.datos.documentos.map(({ clave, titulo, version, texto }) => ({ clave, titulo, version, texto })) });
  });

  r.post('/firmas/convenio/firmar', async (req, res) => {
    const x = await convenioDe(db, { ...ref(req), convenioId: Number(req.body?.convenio_id) });
    if (x.error) return fallo(res, x);
    const v = await usarNipDispositivo(db, req.trabajador, req.body?.nip);
    if (v.error) return fallo(res, v);
    const f = await firmarConvenio(db, x.convenio, req.body?.aceptados, evidenciaApp(req));
    if (f.error) return fallo(res, f);
    res.status(201).json({ estado: 'firmado', evento: f.evento.id, hora: f.evento.hora });
  });

  r.post('/firmas/convenio/dudas', async (req, res) => {
    const motivo = String(req.body?.motivo ?? '').trim();
    if (!motivo) return res.status(400).json({ error: 'Cuéntanos qué dudas tienes' });
    const x = await convenioDe(db, { ...ref(req), convenioId: Number(req.body?.convenio_id) });
    if (x.error) return fallo(res, x);
    const c = x.convenio;
    const evento = await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: c.empresa_id, empleado_id: c.empleado_id, clase: 'convenio_rechazado',
      datos: { convenio_id: c.id, version: c.datos.version, hash_documentos: c.datos.hash_documentos, motivo: motivo.slice(0, 2000), canal: 'app', dispositivo_id: req.trabajador.dispositivo_id, ip: req.ip },
    }));
    res.status(201).json({ estado: 'rechazado', evento: evento.id });
  });

  // Crear o cambiar el NIP de firma desde la app (para cambiarlo pide el actual).
  r.post('/nip', async (req, res) => {
    const x = await nipDesdeApp(db, req.trabajador, { actual: req.body?.actual, nuevo: req.body?.nip });
    if (x.error) return fallo(res, x);
    res.status(201).json({ ok: true });
  });

  // ---------- Notificaciones ----------
  r.get('/push', async (req, res) => {
    const { rows: [d] } = await db.query(`SELECT push_suscripcion IS NOT NULL AS activas FROM dispositivos WHERE id = $1`, [req.trabajador.dispositivo_id]);
    res.json({ disponible: pushConfigurado(), clave: clavePublica(), activas: d.activas });
  });
  r.post('/push', async (req, res) => {
    if (!pushConfigurado()) return res.status(503).json({ error: 'Las notificaciones aún no están disponibles' });
    if (!suscripcionValida(req.body?.suscripcion)) return res.status(400).json({ error: 'Suscripción inválida' });
    const { endpoint, keys } = req.body.suscripcion;
    await db.query(`UPDATE dispositivos SET push_suscripcion = $1 WHERE id = $2`, [JSON.stringify({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }), req.trabajador.dispositivo_id]);
    await db.transaction((tx) => agregarEvento(tx, { empresa_id: req.trabajador.empresa_id, empleado_id: req.trabajador.id, clase: 'nota', datos: { asunto: 'notificaciones_activadas', dispositivo_id: req.trabajador.dispositivo_id } }));
    res.status(201).json({ ok: true });
  });
  r.delete('/push', async (req, res) => {
    await db.query(`UPDATE dispositivos SET push_suscripcion = NULL WHERE id = $1`, [req.trabajador.dispositivo_id]);
    res.json({ ok: true });
  });

  // El trabajador desvincula su dispositivo (p. ej. computadora prestada).
  r.post('/salir', async (req, res) => {
    const t = req.trabajador;
    await db.transaction(async (tx) => {
      await tx.query(`UPDATE dispositivos SET revocado_en = now() WHERE id = $1`, [t.dispositivo_id]);
      await agregarEvento(tx, {
        empresa_id: t.empresa_id, empleado_id: t.id, clase: 'nota',
        datos: { asunto: 'dispositivo_desvinculado', dispositivo_id: t.dispositivo_id, por: 'trabajador', ip: req.ip },
      });
    });
    res.json({ ok: true });
  });

  return r;
}

function describirDispositivo(ua = '') {
  const so = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone/iPad' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Dispositivo';
  const nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'navegador';
  return `${so} · ${nav}`;
}
