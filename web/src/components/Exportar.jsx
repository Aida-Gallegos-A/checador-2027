// Exportar el registro de jornada (lineamientos de la STPS): JSON, CSV o PDF por centro, trabajador y periodo, y el
// «Documento para la autoridad» (ZIP con manifiesto SHA-256 que queda registrado en la bitácora).
import { useEffect, useState } from 'react';
import { rh, sumarDias } from '../api.js';

const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const FORMATOS = [
  ['pdf', 'PDF', 'Para leer o imprimir'],
  ['csv', 'Jornadas (CSV)', 'Un renglón por trabajador y día; se abre con Excel'],
  ['incidencias', 'Incidencias (CSV)', 'Faltas, permisos, incapacidades, comisiones…'],
  ['cambios', 'Historial de cambios (CSV)', 'Correcciones y cambios de datos: antes, después, quién'],
  ['json', 'JSON', 'Para otro sistema (formato documentado)'],
];

export default function Exportar() {
  const [centros, setCentros] = useState([]);
  const [empleados, setEmpleados] = useState([]);
  const [f, setF] = useState({ desde: sumarDias(hoy(), -30), hasta: hoy(), centro_id: '', empleado_id: '', motivo: '' });
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  const [entrega, setEntrega] = useState(null);

  useEffect(() => {
    rh.centros().then(setCentros).catch(() => {});
    rh.empleados().then(setEmpleados).catch(() => {});
  }, []);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value, ...(k === 'centro_id' ? { empleado_id: '' } : {}) });
  const filtros = () => ({ desde: f.desde, hasta: f.hasta, ...(f.centro_id ? { centro_id: f.centro_id } : {}), ...(f.empleado_id ? { empleado_id: f.empleado_id } : {}) });
  const visibles = empleados.filter((e) => !f.centro_id || String(e.centro_id) === f.centro_id);

  async function bajar(formato) {
    setOcupado(formato); setError(null);
    try { await rh.exportar(formato, filtros()); } catch (e) { setError(e.message); }
    setOcupado(null);
  }

  async function autoridad(e) {
    e.preventDefault();
    setOcupado('autoridad'); setError(null); setEntrega(null);
    try { setEntrega(await rh.documentoAutoridad({ ...filtros(), motivo: f.motivo })); } catch (err) { setError(err.message); }
    setOcupado(null);
  }

  return (
    <section className="tarjeta exportar">
      <h2>Exportar el registro de jornada</h2>
      <p className="tenue">Lo que piden los lineamientos de la STPS: fecha, inicio y término, descansos, horas ordinarias y extra e incidencias de cada trabajador, con el historial de cambios. Cada descarga queda en la bitácora.</p>
      <div className="formulario">
        <div className="dos-columnas">
          <label>Desde<input type="date" required value={f.desde} max={f.hasta} onChange={set('desde')} /></label>
          <label>Hasta<input type="date" required value={f.hasta} min={f.desde} onChange={set('hasta')} /></label>
        </div>
        <div className="dos-columnas">
          <label>Centro de trabajo
            <select value={f.centro_id} onChange={set('centro_id')}>
              <option value="">Todos</option>
              {centros.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
          </label>
          <label>Trabajador
            <select value={f.empleado_id} onChange={set('empleado_id')}>
              <option value="">Todos</option>
              {visibles.map((e) => <option key={e.id} value={e.id}>{e.numero} · {e.nombre}{e.activo ? '' : ' · baja'}</option>)}
            </select>
          </label>
        </div>
        <div className="exportar-formatos">
          {FORMATOS.map(([k, t, d]) => (
            <button type="button" key={k} className="boton-secundario" disabled={Boolean(ocupado)} onClick={() => bajar(k)}>
              <strong>{ocupado === k ? 'Generando…' : t}</strong><small>{d}</small>
            </button>
          ))}
        </div>
      </div>

      <form className="formulario autoridad" onSubmit={autoridad}>
        <h3>Documento para la autoridad</h3>
        <p className="tenue">Un ZIP con el PDF, el JSON y los tres CSV, más un manifiesto con la huella SHA-256 de cada archivo. La entrega queda registrada en la bitácora con esa huella: así se comprueba que nadie modificó lo entregado.</p>
        <label>Motivo o referencia (opcional)<input maxLength={300} value={f.motivo} onChange={set('motivo')} placeholder="Inspección STPS, oficio 123/2027" /></label>
        {error && <p className="error">{error}</p>}
        <div className="acciones"><button className="boton" disabled={Boolean(ocupado)}>{ocupado === 'autoridad' ? 'Generando…' : 'Generar documento para la autoridad'}</button></div>
      </form>
      {entrega && (
        <div className="resultado-cadena ok" role="status">
          <strong>Descargado: {entrega.nombre}</strong>
          <p>Quedó registrado en la bitácora (evento {entrega.evento}). Huella del manifiesto:</p>
          <p className="hash">SHA-256: {entrega.huella}</p>
        </div>
      )}
    </section>
  );
}
