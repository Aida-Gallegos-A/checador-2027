// Plataforma: quien opera el servicio da de alta empresas cliente, su plan y su primer administrador.
// No ve la evidencia de nadie: solo datos de cuenta y conteos.
import { createHmac } from 'node:crypto';
import { Router } from 'express';
import { agregarEvento } from '../lib/cadena.js';
import { hashToken, nuevoTokenKiosco } from '../lib/seguridad.js';
import {
  contrasenaTemporal, correoValido, crearUsuario, hashContrasena, normalizarCorreo, requiereSesion,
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

  r.get('/empresas', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT e.id, e.nombre, e.rfc, e.plan, e.limite_empleados, e.activa, e.prueba_hasta, e.creado_en,
              (SELECT count(*)::int FROM empleados x WHERE x.empresa_id = e.id AND x.activo) AS empleados_activos,
              (SELECT count(*)::int FROM usuarios u WHERE u.empresa_id = e.id AND u.activo) AS usuarios,
              (SELECT count(*)::int FROM centros c WHERE c.empresa_id = e.id AND c.token_kiosco_hash IS NOT NULL) AS kioscos,
              (SELECT max(b.hora_servidor) FROM bitacora b WHERE b.empresa_id = e.id AND b.clase = 'checada') AS ultima_checada,
              (SELECT max(u.ultimo_acceso) FROM usuarios u WHERE u.empresa_id = e.id) AS ultimo_acceso
         FROM empresas e ORDER BY e.activa DESC, e.nombre`,
    );
    res.json(rows);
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

    const { rows: [ya] } = await db.query(`SELECT 1 FROM usuarios WHERE correo = $1`, [adminCorreo]);
    if (ya) return res.status(409).json({ error: 'Ese correo ya tiene un usuario en la plataforma' });

    const contrasena = contrasenaTemporal();
    const tokenKiosco = nuevoTokenKiosco();
    const pruebaHasta = diasPrueba ? new Date(Date.now() + diasPrueba * 86400000).toISOString().slice(0, 10) : null;
    const hash = await hashContrasena(contrasena);
    try {
      const resultado = await db.transaction(async (tx) => {
        const { rows: [e] } = await tx.query(
          `INSERT INTO empresas (nombre, rfc, plan, limite_empleados, prueba_hasta) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [nombre, limpio(b.rfc)?.toUpperCase() ?? null, plan, limite, pruebaHasta],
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
          datos: { asunto: 'empresa_alta', nombre, plan, limite_empleados: limite, prueba_hasta: pruebaHasta, administrador: adminCorreo, registrado_por: req.usuario.correo },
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
