// Plataforma: quien opera el servicio da de alta empresas cliente, su plan y su primer administrador.
// No ve la evidencia de nadie: solo datos de cuenta y conteos.
import { createHmac } from 'node:crypto';
import { Router } from 'express';
import { agregarEvento } from '../lib/cadena.js';
import { estadoCuenta } from '../lib/cuenta.js';
import { leerFiscales } from '../lib/fiscal.js';
import { ERROR_REGISTRO_PATRONAL, normalizarRegistroPatronal } from '../lib/identidad.js';
import { CATEGORIAS } from '../lib/tamano.js';
import { tamanoEmpresa } from '../cumplimiento.js';
import { fechaLocal, sumarDias } from '../lib/jornada.js';
import { limitador } from '../lib/limitador.js';
import { crearLlaves, FRASE_MIN } from '../lib/sobre.js';
import { cifrar as cifrarWa, configuracion as configWhatsapp, notificar, PLANTILLAS, urlBoton, VERSION_API } from '../lib/whatsapp.js';
import { urlApp } from '../lib/url.js';
import { normalizarTelefono } from './rh.js';
import { llaveActual } from './externa.js';
import { copiasEnDisco, eliminarEmpresa, respaldarEmpresa, restaurarEmpresa } from '../respaldos.js';
import { conservacionEmpresa } from '../lib/conservacion.js';
import { hashToken, nuevoTokenKiosco } from '../lib/seguridad.js';
import { usoDeEspacio } from '../espacio.js';
import {
  contrasenaTemporal, correoValido, crearUsuario, hashContrasena, normalizarCorreo, requiereSesion, verificarContrasena,
} from '../lib/sesiones.js';

export const PLANES = {
  esencial: { nombre: 'Esencial', limite: 10 },
  negocio: { nombre: 'Negocio', limite: 30 },
  empresa: { nombre: 'Empresa', limite: 100 },
  corporativo: { nombre: 'Corporativo', limite: null },
};
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const limpio = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const esDuplicado = (e) => e.code === '23505' || /unique|duplicate/i.test(String(e.message));

export function rutasPlataforma(db) {
  const r = Router();
  r.use(requiereSesion(db, ['plataforma']));
  r.use((req, res, next) => (req.usuario.debe_cambiar
    ? res.status(403).json({ error: 'Cambia tu contraseña temporal para continuar', debe_cambiar: true })
    : next()));

  r.get('/planes', (_req, res) => res.json(PLANES));

  // Prospectos del sitio de venta (checklist o demo). Lo más reciente primero.
  r.get('/prospectos', async (_req, res) => {
    const { rows } = await db.query('SELECT * FROM prospectos ORDER BY creado_en DESC LIMIT 500');
    res.json(rows);
  });
  r.post('/prospectos/:id/atendido', async (req, res) => {
    const { rows: [p] } = await db.query(
      'UPDATE prospectos SET atendido_en = CASE WHEN atendido_en IS NULL THEN now() ELSE NULL END WHERE id = $1 RETURNING *',
      [Number(req.params.id)],
    );
    if (!p) return res.status(404).json({ error: 'No existe ese prospecto' });
    res.json(p);
  });
  // Borrado definitivo (por ejemplo, si la persona lo pide).
  r.delete('/prospectos/:id', async (req, res) => {
    const { rows: [p] } = await db.query('DELETE FROM prospectos WHERE id = $1 RETURNING id', [Number(req.params.id)]);
    if (!p) return res.status(404).json({ error: 'No existe ese prospecto' });
    res.json({ ok: true });
  });

  r.get('/empresas', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT e.id, e.nombre, e.rfc, e.registro_patronal, e.criterio_tamano, e.plantilla_declarada, e.categoria_manual, e.regimen_fiscal, e.codigo_postal, e.regimen_capital, e.correo_facturacion, e.domicilio, e.plan, e.limite_empleados, e.activa, e.prueba_hasta, e.pagado_hasta, e.eliminar_desde, e.conservar_hasta, e.retencion_legal, e.zona_horaria, e.creado_en,
              (SELECT max(r.creado_en) FROM respaldos r WHERE r.empresa_id = e.id AND r.integro) AS ultimo_respaldo,
              (SELECT count(*)::int FROM empleados x WHERE x.empresa_id = e.id AND x.activo) AS empleados_activos,
              (SELECT count(*)::int FROM usuarios u WHERE u.empresa_id = e.id AND u.activo) AS usuarios,
              (SELECT count(*)::int FROM centros c WHERE c.empresa_id = e.id AND c.token_kiosco_hash IS NOT NULL) AS kioscos,
              (SELECT max(b.hora_servidor) FROM bitacora b WHERE b.empresa_id = e.id AND b.clase = 'checada') AS ultima_checada,
              (SELECT max(u.ultimo_acceso) FROM usuarios u WHERE u.empresa_id = e.id) AS ultimo_acceso
         FROM empresas e ORDER BY e.activa DESC, e.nombre`,
    );
    res.json(rows.map((e) => ({ ...e, cuenta: estadoCuenta(e) })));
  });

  r.get('/empresas/:id/usuarios', async (req, res) => {
    const { rows } = await db.query(
      `SELECT id, nombre, correo, rol, activo, debe_cambiar, ultimo_acceso FROM usuarios WHERE empresa_id = $1 ORDER BY rol, nombre`,
      [Number(req.params.id)],
    );
    res.json(rows);
  });

  // Alta completa: empresa + primer administrador (contraseña temporal) + un kiosco listo para la tablet.
  r.post('/empresas', async (req, res) => {
    const b = req.body ?? {};
    const nombre = limpio(b.nombre);
    const plan = PLANES[b.plan] ? b.plan : 'esencial';
    const limite = Number(b.limite_empleados) || PLANES[plan].limite;
    const adminNombre = limpio(b.admin_nombre);
    const adminCorreo = normalizarCorreo(b.admin_correo);
    const diasPrueba = Number(b.dias_prueba) || 0;
    if (!nombre) return res.status(400).json({ error: 'Escribe la razón social o el nombre de la empresa' });
    if (!Number.isInteger(limite) || limite < 1 || limite > 100000) return res.status(400).json({ error: 'Límite de empleados inválido' });
    if (!adminNombre) return res.status(400).json({ error: 'Escribe el nombre de quien administrará la cuenta' });
    if (!correoValido(adminCorreo)) return res.status(400).json({ error: 'Correo del administrador inválido' });
    if (diasPrueba < 0 || diasPrueba > 90) return res.status(400).json({ error: 'La prueba puede ser de 0 a 90 días' });
    const fiscal = leerFiscales(b, {}, { obligatorios: true });
    if (fiscal.error) return res.status(400).json({ error: fiscal.error });
    const f = fiscal.datos;
    const domicilio = limpio(b.domicilio);
    const registroPatronal = normalizarRegistroPatronal(b.registro_patronal);
    if (registroPatronal === undefined) return res.status(400).json({ error: ERROR_REGISTRO_PATRONAL });

    const { rows: [ya] } = await db.query(`SELECT 1 FROM usuarios WHERE correo = $1`, [adminCorreo]);
    if (ya) return res.status(409).json({ error: 'Ese correo ya tiene un usuario en la plataforma' });

    const contrasena = contrasenaTemporal();
    const tokenKiosco = nuevoTokenKiosco();
    const pruebaHasta = diasPrueba ? new Date(Date.now() + diasPrueba * 86400000).toISOString().slice(0, 10) : null;
    const hash = await hashContrasena(contrasena);
    try {
      const resultado = await db.transaction(async (tx) => {
        const { rows: [e] } = await tx.query(
          `INSERT INTO empresas (nombre, rfc, regimen_fiscal, codigo_postal, regimen_capital, correo_facturacion, domicilio, plan, limite_empleados, prueba_hasta, registro_patronal)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
          [nombre, f.rfc, f.regimen_fiscal, f.codigo_postal, f.regimen_capital, f.correo_facturacion ?? adminCorreo, domicilio, plan, limite, pruebaHasta, registroPatronal],
        );
        const { rows: [u] } = await tx.query(
          `INSERT INTO usuarios (empresa_id, nombre, correo, contrasena_hash, rol, debe_cambiar)
           VALUES ($1, $2, $3, $4, 'admin', true) RETURNING id, nombre, correo, rol`,
          [e.id, adminNombre, adminCorreo, hash],
        );
        const { rows: [c] } = await tx.query(
          `INSERT INTO centros (empresa_id, nombre, token_kiosco_hash) VALUES ($1, 'Entrada principal', $2) RETURNING id, nombre`,
          [e.id, hashToken(tokenKiosco)],
        );
        // Primer evento de su cadena: deja constancia de cuándo y con qué plan se abrió la cuenta.
        await agregarEvento(tx, {
          empresa_id: e.id, clase: 'nota',
          datos: { asunto: 'empresa_alta', nombre, rfc: f.rfc, registro_patronal: registroPatronal, regimen_fiscal: f.regimen_fiscal, codigo_postal: f.codigo_postal, constancia_id_cif: limpio(b.csf_id_cif), plan, limite_empleados: limite, prueba_hasta: pruebaHasta, administrador: adminCorreo, registrado_por: req.usuario.correo },
        });
        return { empresa: e, admin: u, kiosco: c };
      });
      res.status(201).json({
        empresa: resultado.empresa,
        admin: { ...resultado.admin, contrasena_temporal: contrasena },
        kiosco: { ...resultado.kiosco, token: tokenKiosco },
      });
    } catch (e) {
      if (esDuplicado(e)) return res.status(409).json({ error: 'Ese correo ya tiene un usuario en la plataforma' });
      throw e;
    }
  });

  // Plan, límite, suspensión y fin de la prueba.
  r.patch('/empresas/:id', async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body ?? {};
    const { rows: [antes] } = await db.query(`SELECT * FROM empresas WHERE id = $1`, [id]);
    if (!antes) return res.status(404).json({ error: 'Empresa no encontrada' });
    const plan = b.plan !== undefined ? (PLANES[b.plan] ? b.plan : null) : antes.plan;
    if (!plan) return res.status(400).json({ error: 'Plan inválido' });
    const limite = b.limite_empleados !== undefined ? Number(b.limite_empleados) : antes.limite_empleados;
    if (!Number.isInteger(limite) || limite < 1 || limite > 100000) return res.status(400).json({ error: 'Límite de empleados inválido' });
    const activa = typeof b.activa === 'boolean' ? b.activa : antes.activa;
    let prueba = antes.prueba_hasta ? new Date(antes.prueba_hasta).toISOString().slice(0, 10) : null;
    if (b.prueba_hasta !== undefined) {
      if (b.prueba_hasta !== null && !FECHA.test(b.prueba_hasta)) return res.status(400).json({ error: 'Fecha de prueba inválida' });
      prueba = b.prueba_hasta;
    }
    const nuevo = { plan, limite_empleados: limite, activa, prueba_hasta: prueba };
    const previo = { plan: antes.plan, limite_empleados: antes.limite_empleados, activa: antes.activa, prueba_hasta: antes.prueba_hasta ? new Date(antes.prueba_hasta).toISOString().slice(0, 10) : null };
    const cambios = Object.fromEntries(Object.entries(nuevo).filter(([k, v]) => v !== previo[k]).map(([k, v]) => [k, { antes: previo[k], despues: v }]));
    if (Object.keys(cambios).length === 0) return res.json(antes);
    const despues = await db.transaction(async (tx) => {
      const { rows: [e] } = await tx.query(
        `UPDATE empresas SET plan = $2, limite_empleados = $3, activa = $4, prueba_hasta = $5 WHERE id = $1 RETURNING *`,
        [id, plan, limite, activa, prueba],
      );
      await agregarEvento(tx, { empresa_id: id, clase: 'nota', datos: { asunto: 'cuenta_cambio', cambios, registrado_por: req.usuario.correo } });
      return e;
    });
    res.json(despues);
  });

  // Datos para facturarle (razón social, RFC, régimen, C.P., domicilio fiscal, correo de facturas).
  r.patch('/empresas/:id/fiscales', async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body ?? {};
    const { rows: [antes] } = await db.query(`SELECT * FROM empresas WHERE id = $1`, [id]);
    if (!antes) return res.status(404).json({ error: 'Empresa no encontrada' });
    if (b.nombre !== undefined && !limpio(b.nombre)) return res.status(400).json({ error: 'La razón social no puede quedar vacía' });
    const fiscal = leerFiscales(b, antes, { obligatorios: true });
    if (fiscal.error) return res.status(400).json({ error: fiscal.error });
    const registroPatronal = b.registro_patronal !== undefined ? normalizarRegistroPatronal(b.registro_patronal) : antes.registro_patronal;
    if (registroPatronal === undefined) return res.status(400).json({ error: ERROR_REGISTRO_PATRONAL });
    const nuevo = {
      nombre: b.nombre !== undefined ? limpio(b.nombre) : antes.nombre,
      domicilio: b.domicilio !== undefined ? limpio(b.domicilio) : antes.domicilio,
      ...fiscal.datos,
      registro_patronal: registroPatronal,
    };
    const cambios = Object.fromEntries(Object.entries(nuevo).filter(([k, v]) => v !== antes[k]).map(([k, v]) => [k, { antes: antes[k], despues: v }]));
    if (Object.keys(cambios).length === 0) return res.json(antes);
    const despues = await db.transaction(async (tx) => {
      const { rows: [e] } = await tx.query(
        `UPDATE empresas SET nombre = $2, domicilio = $3, rfc = $4, regimen_fiscal = $5, codigo_postal = $6, regimen_capital = $7, correo_facturacion = $8, registro_patronal = $9
          WHERE id = $1 RETURNING *`,
        [id, nuevo.nombre, nuevo.domicilio, nuevo.rfc, nuevo.regimen_fiscal, nuevo.codigo_postal, nuevo.regimen_capital, nuevo.correo_facturacion, nuevo.registro_patronal],
      );
      await agregarEvento(tx, {
        empresa_id: id, clase: 'nota',
        datos: { asunto: 'cambio_empresa', cambios, constancia_id_cif: limpio(b.csf_id_cif), registrado_por: req.usuario.correo },
      });
      return e;
    });
    res.json(despues);
  });

  // ---------- Tamaño ante la STPS ----------
  // La ley no aclara si el tamaño se cuenta por empresa o por centro de trabajo: aquí se elige (por omisión, empresa).
  // También se puede declarar la plantilla total y corregir la categoría a mano, siempre con una nota. Todo queda en la bitácora.
  r.get('/empresas/:id/tamano', async (req, res) => {
    const e = await empresaDe(req.params.id);
    if (!e) return res.status(404).json({ error: 'Empresa no encontrada' });
    res.json(await tamanoEmpresa(db, e));
  });

  r.patch('/empresas/:id/tamano', async (req, res) => {
    const e = await empresaDe(req.params.id);
    if (!e) return res.status(404).json({ error: 'Empresa no encontrada' });
    const b = req.body ?? {};
    const nuevo = {
      criterio_tamano: b.criterio_tamano ?? e.criterio_tamano,
      plantilla_declarada: b.plantilla_declarada !== undefined ? (b.plantilla_declarada === null || b.plantilla_declarada === '' ? null : Number(b.plantilla_declarada)) : e.plantilla_declarada,
      categoria_manual: b.categoria_manual !== undefined ? (b.categoria_manual || null) : e.categoria_manual,
    };
    if (!['empresa', 'centro'].includes(nuevo.criterio_tamano)) return res.status(400).json({ error: 'El criterio es por empresa o por centro de trabajo' });
    if (nuevo.plantilla_declarada !== null && !(Number.isInteger(nuevo.plantilla_declarada) && nuevo.plantilla_declarada >= 0 && nuevo.plantilla_declarada <= 1000000)) {
      return res.status(400).json({ error: 'Plantilla declarada inválida' });
    }
    if (nuevo.categoria_manual !== null && !CATEGORIAS[nuevo.categoria_manual]) return res.status(400).json({ error: 'Categoría inválida' });
    const cambios = Object.fromEntries(Object.entries(nuevo).filter(([k, v]) => v !== e[k]).map(([k, v]) => [k, { antes: e[k], despues: v }]));
    if (!Object.keys(cambios).length) return res.json(await tamanoEmpresa(db, e));
    const nota = limpio(b.nota)?.slice(0, 500) ?? null;
    if (!nota) return res.status(400).json({ error: 'Escribe una nota: por qué se cambia (queda en la bitácora de la empresa)' });
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE empresas SET criterio_tamano = $2, plantilla_declarada = $3, categoria_manual = $4, nota_tamano = $5 WHERE id = $1`,
        [e.id, nuevo.criterio_tamano, nuevo.plantilla_declarada, nuevo.categoria_manual, nota],
      );
      await anotar(tx, req, e.id, { asunto: 'cambio_tamano', cambios, nota });
    });
    res.json(await tamanoEmpresa(db, await empresaDe(e.id)));
  });

  // ---------- Pagos, cierre, eliminación y restauración ----------
  const falla = (res, e) => { if (!e.status) throw e; res.status(e.status).json({ error: e.message }); };
  const empresaDe = async (id) => (await db.query(`SELECT * FROM empresas WHERE id = $1`, [Number(id) || 0])).rows[0];
  const anotar = (tx, req, id, datos) => agregarEvento(tx, { empresa_id: id, clase: 'nota', datos: { ...datos, registrado_por: req.usuario.correo } });

  r.post('/empresas/:id/pagos', async (req, res) => {
    const e = await empresaDe(req.params.id);
    if (!e) return res.status(404).json({ error: 'Empresa no encontrada' });
    const b = req.body ?? {};
    const monto = b.monto === undefined || b.monto === null || b.monto === '' ? null : Number(b.monto);
    if (!FECHA.test(String(b.pagado_hasta)) || Number.isNaN(Date.parse(b.pagado_hasta))) return res.status(400).json({ error: 'Indica hasta qué fecha queda pagado' });
    if (monto !== null && !(monto >= 0 && monto < 1e9)) return res.status(400).json({ error: 'Monto inválido' });
    await db.transaction(async (tx) => {
      await tx.query(`UPDATE empresas SET pagado_hasta = $2 WHERE id = $1`, [e.id, b.pagado_hasta]);
      await tx.query(`INSERT INTO pagos (empresa_id, pagado_hasta, monto, referencia, registrado_por) VALUES ($1, $2, $3, $4, $5)`, [e.id, b.pagado_hasta, monto, limpio(b.referencia)?.slice(0, 120) ?? null, req.usuario.correo]);
      await anotar(tx, req, e.id, { asunto: 'pago_registrado', pagado_hasta: b.pagado_hasta });
    });
    res.status(201).json({ cuenta: estadoCuenta(await empresaDe(e.id)) });
  });

  // Cierre: deja de registrar y queda de solo lectura y descargable. Con registros, todo se conserva al menos un año
  // desde el cierre (o desde la última baja, si es posterior): antes no se puede eliminar. Se puede cancelar.
  r.post('/empresas/:id/cierre', async (req, res) => {
    const e = await empresaDe(req.params.id);
    if (!e) return res.status(404).json({ error: 'Empresa no encontrada' });
    const cancelar = req.body?.cancelar === true;
    const dias = Number(req.body?.dias ?? 0);
    let desde = null;
    let cierre = null;
    let conservar = null;
    if (!cancelar) {
      if (!Number.isInteger(dias) || dias < 0 || dias > 3650) return res.status(400).json({ error: 'Los días deben ser de 0 a 3650' });
      const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM bitacora WHERE empresa_id = $1 AND clase = 'checada'`, [e.id]);
      cierre = fechaLocal(new Date(), 'America/Mexico_City');
      // Sin ningún registro de jornada no hay nada que conservar (p. ej. una prueba que nunca se usó).
      if (n > 0) conservar = (await conservacionEmpresa(db, e, cierre)).conservar_hasta;
      desde = sumarDias(cierre, dias);
      if (conservar && desde < conservar) desde = conservar;
      await respaldarEmpresa(db, e.id, { tipo: 'cierre', por: req.usuario.correo });
    }
    await db.transaction(async (tx) => {
      await tx.query(`UPDATE empresas SET eliminar_desde = $2, cierre_en = $3, conservar_hasta = $4 WHERE id = $1`, [e.id, desde, cierre, conservar]);
      await anotar(tx, req, e.id, { asunto: cancelar ? 'cierre_cancelado' : 'cierre_iniciado', eliminar_desde: desde, ...(cancelar ? {} : { conservar_hasta: conservar }) });
    });
    res.json({ eliminar_desde: desde, conservar_hasta: conservar });
  });

  // Retención legal: un juicio o requerimiento en curso impide eliminar.
  r.post('/empresas/:id/retencion', async (req, res) => {
    const e = await empresaDe(req.params.id);
    if (!e) return res.status(404).json({ error: 'Empresa no encontrada' });
    const motivo = limpio(req.body?.motivo)?.slice(0, 300) ?? null;
    await db.transaction(async (tx) => {
      await tx.query(`UPDATE empresas SET retencion_legal = $2 WHERE id = $1`, [e.id, motivo]);
      await anotar(tx, req, e.id, { asunto: motivo ? 'retencion_legal' : 'retencion_legal_retirada', motivo });
    });
    res.json({ retencion_legal: motivo });
  });

  const intentos = limitador(5, 15 * 60 * 1000);
  async function confirmarContrasena(req, res) {
    if (!intentos(`c${req.usuario.id}`)) { res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' }); return false; }
    const { rows: [u] } = await db.query(`SELECT contrasena_hash FROM usuarios WHERE id = $1`, [req.usuario.id]);
    if (await verificarContrasena(String(req.body?.contrasena ?? ''), u.contrasena_hash)) return true;
    res.status(403).json({ error: 'Tu contraseña no es correcta' });
    return false;
  }

  r.post('/empresas/:id/eliminar', async (req, res) => {
    const e = await empresaDe(req.params.id);
    if (!e) return res.status(404).json({ error: 'Empresa no encontrada' });
    if (String(req.body?.nombre ?? '').trim() !== e.nombre) return res.status(400).json({ error: 'Escribe el nombre de la empresa exactamente igual' });
    if (!await confirmarContrasena(req, res)) return;
    try { res.json(await eliminarEmpresa(db, e.id, { por: req.usuario.correo })); } catch (err) { falla(res, err); }
  });

  r.get('/bajas', async (_req, res) => {
    res.json((await db.query(`SELECT id, empresa_id, nombre, rfc, eventos, empleados, ultimo_hash, eliminado_por, eliminado_en, jsonb_array_length(archivos_pendientes) AS archivos_pendientes FROM bajas_empresa ORDER BY id DESC`)).rows);
  });

  // ---------- Copia externa ----------
  const publicaCopia = (c) => c && {
    creado_en: c.creado_en, creado_por: c.creado_por, ultimo_intento: c.ultimo_intento, ultima_copia: c.ultima_copia, archivos: c.archivos, errores: c.errores,
  };
  r.get('/copia-externa', async (_req, res) => res.json(publicaCopia(await llaveActual(db)) ?? null));

  // Crea la llave y la conexión. La conexión anterior deja de servir. La frase se usa aquí y no se guarda.
  r.post('/copia-externa', async (req, res) => {
    const frase = String(req.body?.frase ?? '');
    if (frase.trim().length < FRASE_MIN) return res.status(400).json({ error: `La frase debe tener al menos ${FRASE_MIN} caracteres` });
    if (!await confirmarContrasena(req, res)) return;
    if (frase === String(req.body?.contrasena ?? '')) return res.status(400).json({ error: 'La frase debe ser distinta de tu contraseña' });
    const ll = await crearLlaves(frase);
    const token = nuevoTokenKiosco();
    await db.transaction(async (tx) => {
      await tx.query(`UPDATE copia_externa SET activa = false`);
      await tx.query(
        `INSERT INTO copia_externa (llave_id, publica, privada_cifrada, token_hash, creado_por) VALUES ($1, $2, $3::jsonb, $4, $5)`,
        [ll.id, ll.publica, JSON.stringify(ll.privada_cifrada), hashToken(`externa:${token}`), req.usuario.correo],
      );
    });
    res.status(201).json({ token });
  });

  // ---------- WhatsApp ----------
  const vistaWhatsapp = (c) => c && {
    phone_number_id: c.phone_number_id, waba_id: c.waba_id, version_api: c.version_api, activo: c.activo, verificacion: c.verificacion,
    con_secreto: Boolean(c.secreto_app_cifrado), respuestas_recibidas: c.respuestas_recibidas, actualizado_en: c.actualizado_en,
  };
  r.get('/whatsapp', async (_req, res) => {
    const { rows } = await db.query(`SELECT estado, count(*)::int AS n FROM mensajes WHERE creado_en > now() - interval '7 days' GROUP BY estado ORDER BY estado`);
    res.json({
      config: vistaWhatsapp(await configWhatsapp(db)), version_api: VERSION_API, plantillas: PLANTILLAS,
      webhook_url: `${urlApp()}/api/whatsapp/webhook`, url_botones: urlBoton(), ultimos_7_dias: rows,
    });
  });

  r.put('/whatsapp', async (req, res) => {
    const b = req.body ?? {};
    const actual = await configWhatsapp(db);
    if (!/^\d{5,30}$/.test(String(b.phone_number_id ?? ''))) return res.status(400).json({ error: 'Identificador del número inválido' });
    if (b.waba_id && !/^\d{5,30}$/.test(String(b.waba_id))) return res.status(400).json({ error: 'Identificador de la cuenta inválido' });
    if (!/^v\d{1,3}\.\d$/.test(String(b.version_api ?? ''))) return res.status(400).json({ error: 'Versión de la API inválida (ejemplo: v23.0)' });
    const token = String(b.token ?? '').trim();
    const secreto = String(b.secreto_app ?? '').trim();
    if (!actual && !token) return res.status(400).json({ error: 'Falta el token de acceso' });
    if (token && !/^[A-Za-z0-9_-]{20,1000}$/.test(token)) return res.status(400).json({ error: 'El token no tiene el formato esperado' });
    if (secreto && !/^[0-9a-f]{32}$/i.test(secreto)) return res.status(400).json({ error: 'El secreto de la app debe tener 32 caracteres (0-9, a-f)' });
    if (!await confirmarContrasena(req, res)) return;
    await db.query(
      `INSERT INTO config_whatsapp (id, phone_number_id, waba_id, version_api, token_cifrado, secreto_app_cifrado, verificacion, activo, actualizado_por, actualizado_en)
       VALUES (1, $1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, now())
       ON CONFLICT (id) DO UPDATE SET phone_number_id = $1, waba_id = $2, version_api = $3, token_cifrado = $4::jsonb,
         secreto_app_cifrado = $5::jsonb, activo = $7, actualizado_por = $8, actualizado_en = now()`,
      [b.phone_number_id, b.waba_id || null, b.version_api, JSON.stringify(token ? cifrarWa(token) : actual.token_cifrado),
        secreto ? JSON.stringify(cifrarWa(secreto)) : actual?.secreto_app_cifrado ? JSON.stringify(actual.secreto_app_cifrado) : null,
        actual?.verificacion ?? nuevoTokenKiosco(), b.activo === true, req.usuario.correo],
    );
    res.json(vistaWhatsapp(await configWhatsapp(db)));
  });

  // Prueba con la plantilla "hello_world" que Meta da a toda cuenta nueva (en inglés, sin variables).
  r.post('/whatsapp/prueba', async (req, res) => {
    const c = await configWhatsapp(db);
    if (!c) return res.status(400).json({ error: 'Primero guarda la configuración' });
    const telefono = normalizarTelefono(req.body?.telefono);
    if (!telefono) return res.status(400).json({ error: 'Teléfono inválido' });
    if (!c.activo) await db.query(`UPDATE config_whatsapp SET activo = true WHERE id = 1`);
    try {
      res.json(await notificar(db, { telefono, plantilla: 'hello_world', idioma: 'en_US', consola: 'prueba' }));
    } finally { if (!c.activo) await db.query(`UPDATE config_whatsapp SET activo = false WHERE id = 1`); }
  });

  r.get('/copias', async (_req, res) => res.json(await copiasEnDisco(db)));

  // Espacio y capacidad: tamaños por empresa y cuándo cambiar de infraestructura. plan_gb = capacidad del hosting.
  r.get('/espacio', async (req, res) => {
    const planGb = Number(req.query.plan_gb ?? 50);
    if (!Number.isFinite(planGb) || planGb < 1 || planGb > 100000) return res.status(400).json({ error: 'Capacidad del plan inválida (GB)' });
    res.json(await usoDeEspacio(db, { planGb, fresco: req.query.fresco === '1' }));
  });

  r.post('/copias/restaurar', async (req, res) => {
    if (!await confirmarContrasena(req, res)) return;
    try { res.status(201).json(await restaurarEmpresa(db, Number(req.body?.empresa_id) || 0, String(req.body?.archivo ?? ''), { por: req.usuario.correo })); } catch (err) { falla(res, err); }
  });

  // Recuperar el acceso de un cliente: si el correo ya es usuario de la empresa, se le da una contraseña temporal;
  // si no, se crea como administrador.
  r.post('/empresas/:id/acceso', async (req, res) => {
    const id = Number(req.params.id);
    const correo = normalizarCorreo(req.body?.correo);
    const nombre = limpio(req.body?.nombre);
    if (!correoValido(correo)) return res.status(400).json({ error: 'Correo inválido' });
    const { rows: [empresa] } = await db.query(`SELECT id FROM empresas WHERE id = $1`, [id]);
    if (!empresa) return res.status(404).json({ error: 'Empresa no encontrada' });
    const { rows: [u] } = await db.query(`SELECT id, empresa_id FROM usuarios WHERE correo = $1`, [correo]);
    if (u && u.empresa_id !== id) return res.status(409).json({ error: 'Ese correo pertenece a otra cuenta' });
    const contrasena = contrasenaTemporal();
    if (u) {
      await db.transaction(async (tx) => {
        await tx.query(`UPDATE usuarios SET contrasena_hash = $2, debe_cambiar = true, activo = true WHERE id = $1`, [u.id, await hashContrasena(contrasena)]);
        await tx.query(`UPDATE sesiones SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL`, [u.id]);
        await agregarEvento(tx, { empresa_id: id, clase: 'nota', datos: { asunto: 'usuario_contrasena_restablecida', usuario_id: u.id, correo, registrado_por: req.usuario.correo } });
      });
      return res.json({ correo, contrasena_temporal: contrasena, creado: false });
    }
    if (!nombre) return res.status(400).json({ error: 'Para crear un usuario nuevo escribe su nombre' });
    const nuevo = await crearUsuario(db, { empresaId: id, nombre, correo, contrasena, rol: 'admin' });
    await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: id, clase: 'nota', datos: { asunto: 'usuario_alta', usuario_id: nuevo.id, nombre, correo, rol: 'admin', registrado_por: req.usuario.correo },
    }));
    res.status(201).json({ correo, contrasena_temporal: contrasena, creado: true });
  });

  return r;
}

/**
 * Al arrancar: si están PLATAFORMA_CORREO y PLATAFORMA_CONTRASENA y ese usuario no existe, lo crea.
 * Así el primer acceso de quien opera el servicio no depende de tocar la base a mano.
 */
export async function asegurarUsuarioPlataforma(db) {
  const correo = normalizarCorreo(process.env.PLATAFORMA_CORREO);
  const contrasena = process.env.PLATAFORMA_CONTRASENA;
  if (!correo || !contrasena) return;
  const { rows: [u] } = await db.query(`SELECT id FROM usuarios WHERE correo = $1`, [correo]);
  if (u) return;
  await crearUsuario(db, { nombre: 'Plataforma', correo, contrasena, rol: 'plataforma', debeCambiar: false });
  console.log(`Plataforma: se creó el usuario ${correo}`);
}

export async function hayUsuarioPlataforma(db) {
  const { rows: [u] } = await db.query(`SELECT 1 FROM usuarios WHERE rol = 'plataforma' LIMIT 1`);
  return Boolean(u);
}

/**
 * Código de alta inicial de la plataforma: se deriva de APP_SECRET (no cambia entre reinicios) y solo
 * se publica en el registro del servidor, que únicamente ve quien administra el hosting.
 * Sirve una sola vez: en cuanto existe un usuario de plataforma deja de aceptarse.
 */
export function codigoAltaPlataforma() {
  const h = createHmac('sha256', process.env.APP_SECRET ?? 'secreto-de-desarrollo').update('alta-plataforma').digest();
  const letras = 'abcdefghjkmnpqrstuvwxyz23456789';
  const t = Array.from(h.subarray(0, 12), (b) => letras[b % letras.length]).join('');
  return `${t.slice(0, 4)}-${t.slice(4, 8)}-${t.slice(8, 12)}`;
}

export async function avisarAltaPendiente(db) {
  if (await hayUsuarioPlataforma(db)) return;
  console.log(`Plataforma sin usuario: abre /#/plataforma y crea el tuyo con el código de alta ${codigoAltaPlataforma()}`);
}
