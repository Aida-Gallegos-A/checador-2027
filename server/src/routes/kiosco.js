// Kiosco presencial: tablet en la entrada con PIN y foto automática.
import { Router } from 'express';
import { agregarEvento } from '../lib/cadena.js';
import { guardarFoto } from '../lib/almacen.js';
import { abrirSobre, llaveKiosco } from '../lib/llaveKiosco.js';
import { guiaDeEmpresa, registrarConstancia } from '../capacitacion.js';
import { horaDeEnvio, ID_CLIENTE } from '../lib/campo.js';
import { hashToken, indicePin } from '../lib/seguridad.js';
import { estadoCuenta } from '../lib/cuenta.js';
import { convenioDe, firmarConvenio, firmarSemana, objetarSemana, pendientesDe, resumenDe, resumenVigente } from '../lib/firmar.js';
import { avisoPrivacidad } from '../documentos/convenio.js';
import { guardarNip, usarNipTablet } from '../lib/enlaces.js';
import { fechaLocal, minutosDeRetardo, normalizarHora } from '../lib/jornada.js';
import {
  instanteLocal, obtenerEmpresa, pedirAclaracion, registrosParaTrabajador, secuenciaValida, solicitarCorreccion, TIPOS_CHECADA, tiposPermitidos, ultimaChecada,
  ultimaChecadaAntes,
} from '../servicios.js';
import { diasAclaracion, marcaVoluntario, NO_REGISTRA, noRegistra } from '../cumplimiento.js';

const DESFASE_MAX_MS = 5 * 60 * 1000;
const INTENTOS_MAX = 10;
const VENTANA_MS = 5 * 60 * 1000;

export function rutasKiosco(db) {
  const r = Router();
  const fallos = new Map(); // centro → marcas de tiempo de PINs incorrectos

  // El kiosco se identifica con su token (se configura una vez en la tablet).
  r.use(async (req, res, next) => {
    const token = req.get('x-kiosco-token');
    if (!token) return res.status(401).json({ error: 'Falta el token del kiosco' });
    const { rows: [centro] } = await db.query(
      `SELECT c.id, c.nombre, c.empresa_id, e.nombre AS empresa, e.activa, e.pagado_hasta, e.prueba_hasta, e.eliminar_desde, e.zona_horaria, e.tolerancia_retardo_min, e.domicilio, e.firma_en_tablet
         FROM centros c JOIN empresas e ON e.id = c.empresa_id
        WHERE c.token_kiosco_hash = $1`,
      [hashToken(token)],
    );
    if (!centro) return res.status(401).json({ error: 'Kiosco no reconocido' });
    if (!estadoCuenta(centro).registra) return res.status(403).json({ error: 'La cuenta de esta empresa no está activa. Avisa a Recursos Humanos.' });
    req.centro = centro;
    next();
  });

  /** { emp } o { status, error }. Cuenta los PIN incorrectos por centro: muchos seguidos bloquean unos minutos. */
  async function encontrarPorPin(centro, valor) {
    const ahora = Date.now();
    const recientes = (fallos.get(centro.id) ?? []).filter((t) => ahora - t < VENTANA_MS);
    if (recientes.length >= INTENTOS_MAX) return { status: 429, error: 'Demasiados PIN incorrectos. Espera unos minutos.' };
    const pin = String(valor ?? '');
    const { rows: [emp] } = /^\d{4,8}$/.test(pin)
      ? await db.query(
        `SELECT id, nombre, modalidad, hora_entrada, sin_evidencia, exento, registro_voluntario FROM empleados WHERE empresa_id = $1 AND pin_indice = $2 AND activo`,
        [centro.empresa_id, indicePin(centro.empresa_id, pin)],
      )
      : { rows: [] };
    if (!emp) {
      fallos.set(centro.id, [...recientes, ahora]);
      return { status: 404, error: 'PIN no encontrado' };
    }
    return { emp };
  }

  async function buscarPorPin(req, res) {
    const r2 = await encontrarPorPin(req.centro, req.body?.pin);
    if (r2.emp) return r2.emp;
    res.status(r2.status).json({ error: r2.error });
    return null;
  }

  // ---------- Sin conexión (lineamientos de la STPS) ----------
  // La tablet guarda la llave pública y con ella cifra PIN y foto de cada registro que hace sin internet.
  r.get('/llave', async (req, res) => {
    res.json({ publica: (await llaveKiosco(db)).publica, algoritmo: 'RSA-OAEP-256 + AES-256-GCM' });
  });

  const yaRecibido = async (q, empresaId, idCliente) => (await q.query(
    `SELECT id, clase, hora, datos FROM bitacora WHERE empresa_id = $1 AND datos->>'id_cliente' = $2 ORDER BY id LIMIT 1`, [empresaId, idCliente],
  )).rows[0];
  const respuestaSinConexion = (e) => (e.clase === 'checada'
    ? { resultado: 'registrado', id: e.id, tipo: e.datos.tipo, hora: e.hora, banderas: e.datos.banderas ?? [] }
    : { resultado: 'no_aplicado', motivo: e.datos.motivo, id: e.id });

  // Registro hecho sin conexión que la tablet envía al volver el internet. Reenviar nunca duplica (id_cliente).
  // Si el PIN ya no existe o la persona no registra, no se pierde: queda una nota para RH y la tablet lo da por enviado.
  r.post('/checar-sin-conexion', async (req, res) => {
    const b = req.body ?? {};
    const c = req.centro;
    const idCliente = String(b.id_cliente ?? '');
    if (!ID_CLIENTE.test(idCliente)) return res.status(400).json({ error: 'Falta el identificador del registro' });
    const previo = await yaRecibido(db, c.empresa_id, idCliente);
    if (previo) return res.json(respuestaSinConexion(previo));

    const sobre = await abrirSobre(db, b.sobre ?? {});
    if (!sobre || sobre.id_cliente !== idCliente || !TIPOS_CHECADA.includes(sobre.tipo)) {
      return res.status(400).json({ error: 'No se pudo leer el registro guardado en la tablet' });
    }
    const h = new Date(b.hora_dispositivo ?? NaN);
    const e = new Date(b.enviado_en ?? NaN);
    if (Number.isNaN(+h) || Number.isNaN(+e) || h > e) return res.status(400).json({ error: 'Hora del dispositivo inválida' });
    const envio = horaDeEnvio({ sin_conexion: true, hora_dispositivo: h.toISOString(), enviado_en: e.toISOString() });

    let emp = null;
    let motivo = envio.error ? 'vencido' : null;
    if (!motivo) {
      const p = await encontrarPorPin(c, sobre.pin);
      if (p.status === 429) return res.status(429).json({ error: p.error });
      emp = p.emp ?? null;
      motivo = !emp ? 'pin_desconocido' : noRegistra(emp) ? 'no_registra' : null;
    }
    const evidencia = (!motivo && !emp.sin_evidencia && await guardarFoto(sobre.foto)) || {};
    const comun = { centro_id: c.id, hora_dispositivo: h.toISOString(), id_cliente: idCliente };

    try {
      const evento = await db.transaction(async (tx) => {
        await tx.query(`SELECT 1 FROM cadena_cabeza WHERE empresa_id = $1 FOR UPDATE`, [c.empresa_id]);
        const ya = await yaRecibido(tx, c.empresa_id, idCliente);
        if (ya) return ya;
        if (motivo) {
          return agregarEvento(tx, {
            empresa_id: c.empresa_id, empleado_id: emp?.id ?? null, clase: 'nota',
            datos: {
              asunto: 'sin_conexion_no_aplicado', motivo, tipo: sobre.tipo, canal: 'tablet', ...comun,
              enviado_en: e.toISOString(), recibido_en: new Date().toISOString(),
            },
          });
        }
        const banderas = [...envio.banderas];
        if (!evidencia.foto_sha256 && !emp.sin_evidencia) banderas.push('sin_foto');
        const ultima = await ultimaChecadaAntes(tx, c.empresa_id, emp.id, envio.hora);
        if (!secuenciaValida(ultima?.datos.tipo, sobre.tipo)) banderas.push('secuencia_irregular');
        return agregarEvento(tx, {
          empresa_id: c.empresa_id, empleado_id: emp.id, clase: 'checada', hora: envio.hora,
          datos: { tipo: sobre.tipo, origen: 'kiosco', lugar: 'oficina', ...marcaVoluntario(emp), ...comun, ...envio.datos, evidencia, banderas },
        });
      });
      res.status(previo ? 200 : 201).json(respuestaSinConexion(evento));
    } catch (err) {
      const ya = err.code === '23505' ? await yaRecibido(db, c.empresa_id, idCliente) : null;
      if (!ya) throw err;
      res.json(respuestaSinConexion(ya));
    }
  });

  // ---------- Capacitación (lineamientos de la STPS) ----------
  r.get('/guia', async (req, res) => res.json(guiaDeEmpresa(await obtenerEmpresa(db, req.centro.empresa_id))));
  // Al terminar la guía, el trabajador confirma con su PIN: queda su constancia con fecha, canal y versión.
  r.post('/capacitacion', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const x = await registrarConstancia(db, await obtenerEmpresa(db, req.centro.empresa_id), emp, req.body ?? {}, { canal: 'tablet', metodo: 'pin', centro_id: req.centro.id });
    if (x.error) return res.status(x.status).json({ error: x.error });
    res.status(201).json({ ...x, empleado: { nombre: emp.nombre } });
  });

  r.get('/info', (req, res) => {
    res.json({ centro: req.centro.nombre, empresa: req.centro.empresa, domicilio: req.centro.domicilio, hora_servidor: new Date() });
  });

  // Aviso de privacidad de la empresa para quien registra en la tablet.
  r.get('/aviso', async (req, res) => res.json({ texto: avisoPrivacidad(await obtenerEmpresa(db, req.centro.empresa_id), 'presencial') }));

  // Paso 1: el PIN devuelve el nombre (para que el trabajador confirme "soy yo") y qué puede checar.
  r.post('/identificar', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const ultima = await ultimaChecada(db, req.centro.empresa_id, emp.id);
    res.json({
      empleado: { id: emp.id, nombre: emp.nombre },
      tomar_foto: !emp.sin_evidencia,
      ultima: ultima ? { tipo: ultima.datos.tipo, hora: ultima.hora } : null,
      permitidos: tiposPermitidos(ultima?.datos.tipo),
      ...(noRegistra(emp) ? { no_registra: NO_REGISTRA } : {}),
    });
  });

  // Paso 2: registrar la checada con la foto. La hora siempre es la del servidor.
  r.post('/checar', async (req, res) => {
    const { tipo, foto, hora_dispositivo } = req.body ?? {};
    if (!TIPOS_CHECADA.includes(tipo)) return res.status(400).json({ error: 'Tipo de registro inválido' });
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    if (noRegistra(emp)) return res.status(422).json({ error: NO_REGISTRA });

    const evidencia = (!emp.sin_evidencia && await guardarFoto(foto)) || {};
    const banderas = [];
    if (!evidencia.foto_sha256 && !emp.sin_evidencia) banderas.push('sin_foto');

    const dispositivo = hora_dispositivo ? new Date(hora_dispositivo) : null;
    if (dispositivo && !Number.isNaN(+dispositivo) && Math.abs(Date.now() - dispositivo) > DESFASE_MAX_MS) {
      banderas.push('hora_dispositivo_no_cuadra');
    }

    const evento = await db.transaction(async (tx) => {
      const ultima = await ultimaChecada(tx, req.centro.empresa_id, emp.id);
      // No se bloquea: se registra y se marca para revisión. Bloquear haría perder evidencia.
      if (!secuenciaValida(ultima?.datos.tipo, tipo)) banderas.push('secuencia_irregular');
      return agregarEvento(tx, {
        empresa_id: req.centro.empresa_id,
        empleado_id: emp.id,
        clase: 'checada',
        datos: {
          tipo,
          origen: 'kiosco',
          lugar: 'oficina',
          ...marcaVoluntario(emp),
          centro_id: req.centro.id,
          hora_dispositivo: dispositivo && !Number.isNaN(+dispositivo) ? dispositivo.toISOString() : null,
          evidencia,
          banderas,
        },
      });
    });

    const c = req.centro;
    res.status(201).json({
      id: evento.id,
      tipo,
      hora: evento.hora,
      empleado: { id: emp.id, nombre: emp.nombre },
      banderas,
      hash: evento.hash,
      pendientes: await mostrarPendientes(req, emp, tipo),
      retardo_min: tipo === 'entrada'
        ? minutosDeRetardo(evento.hora, fechaLocal(evento.hora, c.zona_horaria), emp.hora_entrada, c.tolerancia_retardo_min, c.zona_horaria)
        : null,
    });
  });

  // ---------- Firma en la tablet ----------
  // Lo que tiene por firmar se ofrece DESPUÉS de guardar el registro: nunca lo bloquea.
  const CUANDO = { salida: ['salida'], entrada: ['entrada'], ambos: ['entrada', 'salida'] };
  const nota = (req, emp, datos) => db.transaction((tx) => agregarEvento(tx, {
    empresa_id: req.centro.empresa_id, empleado_id: emp.id, clase: 'nota', datos: { ...datos, canal: 'tablet', centro_id: req.centro.id },
  }));
  async function mostrarPendientes(req, emp, tipo) {
    if (!(CUANDO[req.centro.firma_en_tablet] ?? CUANDO.salida).includes(tipo)) return [];
    const lista = await pendientesDe(db, req.centro.empresa_id, emp.id);
    for (const p of lista) await nota(req, emp, { asunto: 'aviso_mostrado', evento: p.tipo === 'convenio' ? 'convenio_por_firmar' : 'semana_por_firmar', referencia: p.id });
    return lista;
  }
  const evidenciaTablet = async (req, emp) => {
    const foto = emp.sin_evidencia ? null : await guardarFoto(req.body?.foto);
    return {
      canal: 'tablet', metodo: 'pin_tablet', centro_id: req.centro.id, centro: req.centro.nombre,
      evidencia: foto ?? {}, banderas: foto || emp.sin_evidencia ? [] : ['sin_foto'],
    };
  };
  const responder = (res, r2, ok) => (r2.error ? res.status(r2.status).json({ error: r2.error }) : res.status(201).json(ok(r2)));

  // "Tengo algo por firmar" desde el inicio de la tablet, o al tocar "Revisar" después de checar.
  r.post('/pendientes', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const { rows: [n] } = await db.query(`SELECT nip_hash IS NOT NULL AS tiene FROM empleados WHERE id = $1`, [emp.id]);
    res.json({ empleado: { nombre: emp.nombre, foto: !emp.sin_evidencia, tiene_nip: n.tiene }, pendientes: await pendientesDe(db, req.centro.empresa_id, emp.id) });
  });

  // Crear o cambiar el NIP de firma (para firmar desde un enlace). Se identifica con su PIN en la tablet de su empresa.
  r.post('/nip', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const x = await guardarNip(db, { id: emp.id, empresa_id: req.centro.empresa_id }, req.body?.nip, { canal: 'tablet', centro_id: req.centro.id, centro: req.centro.nombre });
    if (x.error) return res.status(x.status).json({ error: x.error });
    res.status(201).json({ ok: true });
  });

  r.post('/posponer', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const lista = await pendientesDe(db, req.centro.empresa_id, emp.id);
    for (const p of lista) await nota(req, emp, { asunto: 'aviso_pospuesto', evento: p.tipo === 'convenio' ? 'convenio_por_firmar' : 'semana_por_firmar', referencia: p.id });
    res.json({ ok: true });
  });

  const semanaDe = async (req, emp) => resumenDe(db, { empresaId: req.centro.empresa_id, empleadoId: emp.id, resumenId: Number(req.body?.resumen_id) });

  r.post('/semana/ver', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const r2 = await semanaDe(req, emp);
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.json({ resumen_id: r2.resumen.id, resumen: r2.resumen.datos.resumen, vigente: await resumenVigente(db, r2.resumen) });
  });

  r.post('/semana/confirmar', async (req, res) => {
    if (req.body?.acepto !== true) return res.status(400).json({ error: 'Marca que revisaste tus registros de cada día' });
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const r2 = await semanaDe(req, emp);
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    responder(res, await firmarSemana(db, r2.resumen, await evidenciaTablet(req, emp)), (x) => ({ estado: 'firmada', evento: x.evento.id, hora: x.evento.hora }));
  });

  r.post('/semana/objetar', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const r2 = await semanaDe(req, emp);
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    responder(res, await objetarSemana(db, r2.resumen, req.body?.motivo, { canal: 'tablet', centro_id: req.centro.id, centro: req.centro.nombre }), (x) => ({ estado: 'objetada', evento: x.evento.id }));
  });

  const convenioDeTablet = async (req, emp) => convenioDe(db, { empresaId: req.centro.empresa_id, empleadoId: emp.id, convenioId: Number(req.body?.convenio_id) });

  r.post('/convenio/ver', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const r2 = await convenioDeTablet(req, emp);
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    const c = r2.convenio;
    res.json({ convenio_id: c.id, version: c.datos.version, documentos: c.datos.documentos.map(({ clave, titulo, version, texto }) => ({ clave, titulo, version, texto })) });
  });

  r.post('/convenio/firmar', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const r2 = await convenioDeTablet(req, emp);
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    responder(res, await firmarConvenio(db, r2.convenio, req.body?.aceptados, await evidenciaTablet(req, emp)), (x) => ({ estado: 'firmado', evento: x.evento.id, hora: x.evento.hora }));
  });

  // "Tengo dudas": no firma; queda la constancia y RH lo atiende, igual que en el enlace.
  r.post('/convenio/dudas', async (req, res) => {
    const motivo = String(req.body?.motivo ?? '').trim();
    if (!motivo) return res.status(400).json({ error: 'Cuéntanos qué dudas tienes' });
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const r2 = await convenioDeTablet(req, emp);
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    const c = r2.convenio;
    const evento = await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: c.empresa_id, empleado_id: c.empleado_id, clase: 'convenio_rechazado',
      datos: { convenio_id: c.id, version: c.datos.version, hash_documentos: c.datos.hash_documentos, motivo: motivo.slice(0, 2000), canal: 'tablet', centro_id: req.centro.id },
    }));
    res.status(201).json({ estado: 'rechazado', evento: evento.id });
  });

  // ---------- «Mis registros» en la tablet (lineamientos de la STPS) ----------
  // El trabajador consulta sus registros del plazo de aclaración (al menos 15 días) y pide aclaraciones.
  // Pide el PIN y además el NIP de firma en cada paso: la tablet es compartida y no guarda sesión.
  async function conNip(req, res) {
    const emp = await buscarPorPin(req, res);
    if (!emp) return null;
    const v = await usarNipTablet(db, req.centro.empresa_id, emp.id, req.body?.nip, { centro_id: req.centro.id, centro: req.centro.nombre });
    if (v.error) {
      res.status(v.status).json({ error: v.error, ...(v.sin_nip ? { sin_nip: true } : {}), ...(v.intentos_restantes ? { intentos_restantes: v.intentos_restantes } : {}) });
      return null;
    }
    return emp;
  }

  r.post('/mis-registros', async (req, res) => {
    const emp = await conNip(req, res);
    if (!emp) return;
    const empresa = await obtenerEmpresa(db, req.centro.empresa_id);
    const dias = diasAclaracion(empresa);
    await nota(req, emp, { asunto: 'registros_consultados', dias });
    res.json({ empleado: { nombre: emp.nombre }, ...await registrosParaTrabajador(db, empresa, emp.id, dias) });
  });

  r.post('/mis-registros/aclaracion', async (req, res) => {
    const emp = await conNip(req, res);
    if (!emp) return;
    const empresa = await obtenerEmpresa(db, req.centro.empresa_id);
    const { reemplaza, tipo, fecha, hora_local, motivo, categoria } = req.body ?? {};
    const r2 = await pedirAclaracion(db, empresa, emp, { reemplaza, tipo, fecha, hora_local, motivo, categoria }, {
      dias: diasAclaracion(empresa), solicitadoPor: `${emp.nombre} (desde Mis registros en la tablet ${req.centro.nombre})`, origen: 'kiosco',
    });
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.status(201).json({ id: r2.id, estado: 'pendiente' });
  });

  // Justo después de checar, el trabajador puede pedir que RH revise la hora (p. ej. el PIN no entró a la primera).
  // Solo sobre la checada que acaba de hacer (últimos 15 min) y con su PIN otra vez. Queda pendiente de aprobación.
  r.post('/correccion', async (req, res) => {
    const emp = await buscarPorPin(req, res);
    if (!emp) return;
    const { reemplaza, hora_local, motivo } = req.body ?? {};
    const { rows: [orig] } = await db.query(
      `SELECT id, hora, datos FROM bitacora
        WHERE id = $1 AND empresa_id = $2 AND empleado_id = $3 AND clase = 'checada' AND hora_servidor > now() - interval '15 minutes'`,
      [Number(reemplaza), req.centro.empresa_id, emp.id],
    );
    if (!orig) return res.status(400).json({ error: 'Solo puedes pedir revisión de la checada que acabas de hacer. Para otra, avisa a RH.' });
    if (normalizarHora(hora_local) == null) return res.status(400).json({ error: 'Indica la hora correcta' });
    const hora = instanteLocal(fechaLocal(orig.hora, req.centro.zona_horaria), normalizarHora(hora_local), req.centro.zona_horaria);
    if (Math.abs(hora - new Date(orig.hora)) > 3 * 3600 * 1000) return res.status(400).json({ error: 'La hora debe estar cerca de la que se registró (máximo 3 horas de diferencia)' });
    const r2 = await solicitarCorreccion(db, req.centro.empresa_id, {
      empleadoId: emp.id, reemplaza: orig.id, tipo: orig.datos.tipo, hora, motivo,
      solicitadoPor: `${emp.nombre} (desde el kiosco ${req.centro.nombre})`, origen: 'kiosco',
    });
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.status(201).json({ id: r2.id, estado: 'pendiente', hora_propuesta: hora });
  });

  return r;
}
