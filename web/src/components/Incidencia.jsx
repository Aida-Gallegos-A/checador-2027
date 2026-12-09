// Registrar una incidencia (falta, vacaciones, incapacidad, permiso) para un día o un rango. La usan «Hoy» y el detalle del empleado.
import { useState } from 'react';
import { fechaCorta, rh, TIPOS_INCIDENCIA } from '../api.js';

const AYUDA = {
  falta_injustificada: 'No se paga y cuenta como falta.',
  falta_justificada: 'Se paga y no cuenta como falta (permiso con goce).',
  permiso_sin_goce: 'No se paga, pero no cuenta como falta.',
  vacaciones: 'Se descuenta de su saldo: solo cuentan sus días hábiles (sin descansos ni festivos).',
  incapacidad: 'La paga el IMSS; no cuenta como falta. Anota el folio en el motivo.',
};

export default function Incidencia({ empleado, fecha, tipo: tipoInicial = 'vacaciones', onListo, onCerrar }) {
  const [f, setF] = useState({ tipo: tipoInicial, desde: fecha, hasta: fecha, motivo: '' });
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value, ...(k === 'desde' && f.hasta < e.target.value ? { hasta: e.target.value } : {}) });

  async function guardar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try {
      const r = await rh.registrarIncidencia({ empleado_id: empleado.id, ...f });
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
          <label>Motivo o nota (opcional)<input maxLength={500} value={f.motivo} onChange={set('motivo')} placeholder={f.tipo === 'incapacidad' ? 'Folio de incapacidad del IMSS' : 'Lo verás en su expediente'} /></label>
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
