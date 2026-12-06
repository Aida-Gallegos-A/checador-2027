// Página pública del enlace de firma. Antes del NIP solo se muestra el nombre de la empresa.
// Cada acción pide el NIP otra vez; los fallos se cuentan por enlace (ver lib/enlaces.js).
import { Router } from 'express';
import { agregarEvento } from '../lib/cadena.js';
import { cerrarEnlace, crearNipConClave, enlacePorToken, estadoEnlace, usarNip } from '../lib/enlaces.js';
import { convenioDe, firmarConvenio, firmarSemana, objetarSemana, resumenDe, resumenVigente } from '../lib/firmar.js';

export function rutasEnlace(db) {
  const r = Router();
  const contexto = (req, e) => ({ enlace_id: e.id, ip: req.ip, agente: req.get('user-agent') ?? null });
  const evidencia = (req, e) => ({ canal: 'enlace', metodo: 'nip', ...contexto(req, e) });
  const responder = (res, x) => res.status(x.status).json({ error: x.error, ...(x.sin_nip ? { sin_nip: true } : {}), ...(x.intentos_restantes ? { intentos_restantes: x.intentos_restantes } : {}) });

  /** Enlace + NIP correcto + el documento todavía pendiente. Si algo falla, ya respondió. */
  async function abrir(req, res) {
    const e = await enlacePorToken(db, req.params.token);
    const v = await usarNip(db, e, req.body?.nip);
    if (v.error) { responder(res, v); return null; }
    const ref = { empresaId: e.empresa_id, empleadoId: e.empleado_id };
    const d = e.tipo === 'semana'
      ? await resumenDe(db, { ...ref, resumenId: e.referencia })
      : await convenioDe(db, { ...ref, convenioId: e.referencia });
    if (d.error) { await cerrarEnlace(db, e); responder(res, d); return null; }
    return { e, emp: v.emp, ...d };
  }

  r.get('/:token', async (req, res) => {
    const e = await enlacePorToken(db, req.params.token);
    const problema = estadoEnlace(e);
    if (problema && problema.status !== 429) return res.status(problema.status).json({ error: problema.error, empresa: e?.empresa ?? null });
    const { rows: [emp] } = await db.query(`SELECT nip_hash IS NOT NULL AS tiene_nip FROM empleados WHERE id = $1`, [e.empleado_id]);
    res.json({ empresa: e.empresa, sin_nip: !emp.tiene_nip, bloqueado: problema?.error ?? null, vence: e.expira });
  });

  r.post('/:token/abrir', async (req, res) => {
    const a = await abrir(req, res);
    if (!a) return;
    if (a.e.tipo === 'semana') {
      const s = a.resumen;
      return res.json({ tipo: 'semana', empleado: a.emp.nombre, empresa: a.e.empresa, semana: s.datos.semana, resumen: s.datos.resumen, vigente: await resumenVigente(db, s) });
    }
    const c = a.convenio;
    res.json({
      tipo: 'convenio', empleado: a.emp.nombre, empresa: a.e.empresa, version: c.datos.version,
      documentos: c.datos.documentos.map(({ clave, titulo, version, texto }) => ({ clave, titulo, version, texto })),
    });
  });

  r.post('/:token/confirmar', async (req, res) => {
    if (req.body?.acepto !== true) return res.status(400).json({ error: 'Marca que revisaste tus registros de cada día' });
    const a = await abrir(req, res);
    if (!a) return;
    if (a.e.tipo !== 'semana') return res.status(400).json({ error: 'Este enlace no es de una semana' });
    const x = await firmarSemana(db, a.resumen, evidencia(req, a.e));
    if (x.error) return responder(res, x);
    await cerrarEnlace(db, a.e);
    res.status(201).json({ estado: 'firmada', evento: x.evento.id, hora: x.evento.hora });
  });

  r.post('/:token/objetar', async (req, res) => {
    if (!String(req.body?.motivo ?? '').trim()) return res.status(400).json({ error: 'Escribe qué no cuadra' });
    const a = await abrir(req, res);
    if (!a) return;
    if (a.e.tipo !== 'semana') return res.status(400).json({ error: 'Este enlace no es de una semana' });
    const x = await objetarSemana(db, a.resumen, req.body.motivo, { canal: 'enlace', ...contexto(req, a.e) });
    if (x.error) return responder(res, x);
    await cerrarEnlace(db, a.e);
    res.status(201).json({ estado: 'objetada', evento: x.evento.id });
  });

  r.post('/:token/firmar-convenio', async (req, res) => {
    const a = await abrir(req, res);
    if (!a) return;
    if (a.e.tipo !== 'convenio') return res.status(400).json({ error: 'Este enlace no es de un convenio' });
    const x = await firmarConvenio(db, a.convenio, req.body?.aceptados, evidencia(req, a.e));
    if (x.error) return responder(res, x);
    await cerrarEnlace(db, a.e);
    res.status(201).json({ estado: 'firmado', evento: x.evento.id, hora: x.evento.hora });
  });

  r.post('/:token/dudas', async (req, res) => {
    const motivo = String(req.body?.motivo ?? '').trim();
    if (!motivo) return res.status(400).json({ error: 'Cuéntanos qué dudas tienes' });
    const a = await abrir(req, res);
    if (!a) return;
    if (a.e.tipo !== 'convenio') return res.status(400).json({ error: 'Este enlace no es de un convenio' });
    const c = a.convenio;
    const evento = await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: c.empresa_id, empleado_id: c.empleado_id, clase: 'convenio_rechazado',
      datos: { convenio_id: c.id, version: c.datos.version, hash_documentos: c.datos.hash_documentos, motivo: motivo.slice(0, 2000), canal: 'enlace', ...contexto(req, a.e) },
    }));
    await cerrarEnlace(db, a.e);
    res.status(201).json({ estado: 'rechazado', evento: evento.id });
  });

  // Sin NIP todavía: lo crea con la clave temporal que le dio RH.
  r.post('/:token/crear-nip', async (req, res) => {
    const e = await enlacePorToken(db, req.params.token);
    const problema = estadoEnlace(e);
    if (problema) return responder(res, problema);
    const x = await crearNipConClave(db, e, req.body?.clave, req.body?.nip, { ip: req.ip });
    if (x.error) return responder(res, x);
    res.status(201).json({ ok: true });
  });

  return r;
}
