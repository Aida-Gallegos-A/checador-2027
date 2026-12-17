// Registrar una incidencia (falta, vacaciones, incapacidad, permiso) para un día o un rango. La usan «Hoy» y el detalle del empleado.
import { useState } from 'react';
import { fechaCorta, rh, TIPOS_INCAPACIDAD, TIPOS_INCIDENCIA } from '../api.js';

const AYUDA = {
  falta_injustificada: 'No se paga y cuenta como falta.',
  falta_justificada: 'Se paga y no cuenta como falta.',
  permiso_con_goce: 'Se paga y no cuenta como falta.',
  permiso_sin_goce: 'No se paga, pero no cuenta como falta.',
  vacaciones: 'Se descuenta de su saldo: solo cuentan sus días hábiles (sin descansos ni festivos).',
  incapacidad: 'La paga el IMSS; no cuenta como falta. Solo se registran fechas, tipo y folio.',
  comision: 'Trabajó fuera por encargo de la empresa: se paga y no cuenta como falta.',
  falla_tecnica: 'El sistema de registro no funcionó: se paga y no cuenta como falta. Las horas que faltan se agregan con una corrección.',
};
/** Tipos en los que la descripción es obligatoria. */
const PIDE_NOTA = { comision: 'Describe la comisión: a dónde fue o qué fue a hacer', falla_tecnica: 'Describe la falla: qué no funcionó y desde cuándo' };

export default function Incidencia({ empleado, fecha, tipo: tipoInicial = 'vacaciones', onListo, onCerrar }) {
  const [f, setF] = useState({ tipo: tipoInicial, desde: fecha, hasta: fecha, motivo: '', tipo_incapacidad: '', folio: '' });
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value, ...(k === 'desde' && f.hasta < e.target.value ? { hasta: e.target.value } : {}) });

  async function guardar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try {
      const { tipo_incapacidad, folio, motivo, ...resto } = f;
      const r = await rh.registrarIncidencia({
        empleado_id: empleado.id, ...resto, ...(f.tipo === 'incapacidad' ? { tipo_incapacidad, folio } : { motivo }),
      });
      const saldo = f.tipo === 'vacaciones' && r.vacaciones ? ` Le quedan ${r.vacaciones.disponibles} días de vacaciones.` : '';
      onListo(`${TIPOS_INCIDENCIA[f.tipo]} de ${empleado.nombre} registrada${f.desde === f.hasta ? ` el ${fechaCorta(f.desde)}` : ` del ${fechaCorta(f.desde)} al ${fechaCorta(f.hasta)} (${r.dias} días hábiles)`}.${saldo}`);
    } catch (err) { setError(err.message); }
    setOcupado(false);
  }

  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Registrar incidencia">
        <header className="modal-cabeza"><h2>Incidencia de {empleado.nombre}</h2><button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button></header>
        <form className="formulario" onSubmit={guardar}>
          <label>¿Qué fue?
            <select value={f.tipo} onChange={set('tipo')}>
              {Object.entries(TIPOS_INCIDENCIA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <small className="tenue">{AYUDA[f.tipo]}</small>
          </label>
          <div className="dos-columnas">
            <label>Desde<input type="date" required value={f.desde} onChange={set('desde')} /></label>
            <label>Hasta<input type="date" required value={f.hasta} min={f.desde} onChange={set('hasta')} /></label>
          </div>
          {f.tipo === 'incapacidad' ? (
            <>
              <div className="dos-columnas">
                <label>Tipo de incapacidad
                  <select required value={f.tipo_incapacidad} onChange={set('tipo_incapacidad')}>
                    <option value="">Elige…</option>
                    {Object.entries(TIPOS_INCAPACIDAD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                <label>Folio del certificado (IMSS)<input className="mono" maxLength={20} value={f.folio} onChange={set('folio')} placeholder="Si aún no lo tienes, déjalo vacío" /></label>
              </div>
              <p className="nota-alerta">No anotes diagnóstico ni padecimiento: de una incapacidad solo se guardan fechas, tipo y folio.</p>
            </>
          ) : (
            <label>{PIDE_NOTA[f.tipo] ?? 'Motivo o nota (opcional)'}
              <input maxLength={500} required={Boolean(PIDE_NOTA[f.tipo])} value={f.motivo} onChange={set('motivo')} placeholder={f.tipo === 'comision' ? 'Visita a cliente en Toluca' : f.tipo === 'falla_tecnica' ? 'La tablet no encendió' : 'Lo verás en su expediente'} />
            </label>
          )}
          {error && <p className="error">{error}</p>}
          <div className="acciones">
            <button className="boton" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar'}</button>
            <button type="button" className="boton-secundario" onClick={onCerrar}>Cancelar</button>
          </div>
          <p className="tenue">Queda en la bitácora con tu nombre. Si te equivocas, se cancela desde el detalle del empleado (no se borra).</p>
        </form>
      </div>
    </div>
  );
}
