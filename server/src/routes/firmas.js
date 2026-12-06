// Firma semanal del trabajador: confirma u objeta su resumen con el código que le llegó por WhatsApp.
// Esta firma es la constancia de que el trabajador aceptó el registro electrónico de su jornada.
import { Router } from 'express';
import { crearValidador } from '../lib/codigos.js';
import { resumenParaFirmar } from '../servicios.js';
import { firmarSemana, objetarSemana, resumenVigente } from '../lib/firmar.js';

export function rutasFirmas(db) {
  const r = Router();
  const validar = crearValidador();

  async function cargar(req, res) {
    const id = Number(req.params.resumenId);
    const resumen = Number.isInteger(id) ? await resumenParaFirmar(db, id) : null;
    return validar(res, resumen, req.body?.codigo) ? resumen : null;
  }

  // Ver el resumen (requiere el código, para no exponer horas de otros).
  r.post('/:resumenId/ver', async (req, res) => {
    const resumen = await cargar(req, res);
    if (!resumen) return;
    const { rows: [info] } = await db.query(`SELECT e.nombre AS empleado, x.nombre AS empresa FROM empleados e JOIN empresas x ON x.id = e.empresa_id WHERE e.id = $1`, [resumen.empleado_id]);
    res.json({ resumen_id: resumen.id, resumen: resumen.datos.resumen, vigente: await resumenVigente(db, resumen), ...info });
  });

  r.post('/:resumenId/confirmar', async (req, res) => {
    if (req.body?.acepto !== true) return res.status(400).json({ error: 'Marca que revisaste tus registros de cada día' });
    const resumen = await cargar(req, res);
    if (!resumen) return;
    const r2 = await firmarSemana(db, resumen, { canal: 'enlace_codigo', metodo: 'codigo_whatsapp', ip: req.ip, agente: req.get('user-agent') ?? null });
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.status(201).json({ estado: 'firmada', evento: r2.evento.id, hora: r2.evento.hora });
  });

  r.post('/:resumenId/objetar', async (req, res) => {
    if (!String(req.body?.motivo ?? '').trim()) return res.status(400).json({ error: 'Escribe qué no cuadra' });
    const resumen = await cargar(req, res);
    if (!resumen) return;
    const r2 = await objetarSemana(db, resumen, req.body.motivo, { canal: 'enlace_codigo', ip: req.ip });
    if (r2.error) return res.status(r2.status).json({ error: r2.error });
    res.status(201).json({ estado: 'objetada', evento: r2.evento.id });
  });

  return r;
}
