// «Mis registros»: lo que el trabajador ve de los días de su plazo de aclaración (al menos 15) y cómo pide una
// aclaración. Lo usan Mi checador (con su celular vinculado) y la tablet (con PIN y NIP). Nada se borra.
import { useState } from 'react';
import { CATEGORIAS_CORRECCION, detalleAusencia, fechaCorta, hora, horaInput, LUGARES, MOTIVO_PERMISO, MOTIVOS_REVISION, sumarDias, TIPOS } from '../api.js';

const ESTADO_REVISION = { pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada' };

/** `d`: lo que devuelve «mis registros»; `onEnviar(datos)`: manda la aclaración (y recarga); `onActividad`: cualquier toque. */
export default function MisRegistrosLista({ d, onEnviar, onActividad = () => {} }) {
  const [form, setForm] = useState(null); // { reemplaza?, tipo, fecha, hora_local, motivo, otro }
  const [aviso, setAviso] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const conPermiso = !!(form?.reemplaza && form.tipo === 'entrada' && form.motivo === MOTIVO_PERMISO);

  async function enviar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try {
      await onEnviar({
        // Con permiso la hora no se cambia: RH solo justifica el retardo.
        reemplaza: form.reemplaza ?? null, tipo: form.tipo, fecha: form.fecha, hora_local: conPermiso ? form.hora_original : form.hora_local,
        motivo: form.motivo === 'otro' ? form.otro : form.motivo,
      });
      setForm(null);
      setAviso('Listo: RH revisará tu solicitud. Tu registro original se conserva hasta que decida.');
    } catch (err) { setError(err.message); }
    setOcupado(false);
  }

  const dias = Array.from({ length: d.dias }, (_, i) => sumarDias(d.hoy, -i));
  const porDia = Object.fromEntries(dias.map((f) => [f, d.registros.filter((r) => r.fecha === f)]));

  return (
    <div onPointerDown={onActividad} onKeyDown={onActividad}>
      <p className="tenue">Tienes {d.dias} días para pedir una aclaración: si una hora quedó mal o te faltó checar, pide revisión. RH la aprueba o la rechaza y nada se borra.</p>
      {aviso && <div className="aviso" role="status">✓ {aviso}<button onClick={() => setAviso(null)} aria-label="Cerrar">×</button></div>}

      {form && (
        <form className="formulario" onSubmit={enviar}>
          <h3>{form.reemplaza ? `Revisar ${TIPOS[form.tipo].toLowerCase()} del ${fechaCorta(form.fecha)}` : 'Me faltó un registro'}</h3>
          {!form.reemplaza && (
            <div className="dos-columnas">
              <label>Día
                <select value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })}>
                  {dias.map((f) => <option key={f} value={f}>{fechaCorta(f)}</option>)}
                </select>
              </label>
              <label>¿Qué te faltó?
                <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                  {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
            </div>
          )}
          {!conPermiso && <label>Hora correcta<input type="time" required value={form.hora_local} onChange={(e) => setForm({ ...form, hora_local: e.target.value })} /></label>}
          <label>¿Qué pasó?
            <select value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })}>
              {MOTIVOS_REVISION.map((m) => <option key={m} value={m}>{m}</option>)}
              <option value="otro">Otro motivo</option>
            </select>
          </label>
          {conPermiso && <p className="tenue">Tu hora de entrada ({form.hora_original}) se queda como está. RH revisará tu permiso y, si lo confirma, el retardo no contará como incidencia.</p>}
          {form.motivo === 'otro' && <input required maxLength={300} value={form.otro} onChange={(e) => setForm({ ...form, otro: e.target.value })} placeholder="Cuéntanos qué pasó" />}
          {error && <p className="error">{error}</p>}
          <div className="acciones">
            <button className="boton" disabled={ocupado}>{ocupado ? 'Enviando…' : 'Enviar a RH'}</button>
            <button type="button" className="boton-secundario" onClick={() => { setForm(null); setError(null); }}>Cancelar</button>
          </div>
        </form>
      )}

      {!form && (
        <button className="boton-secundario" onClick={() => setForm({ tipo: 'salida', fecha: d.hoy, hora_local: '', motivo: 'Olvidé checar', otro: '' })}>
          Me faltó un registro
        </button>
      )}

      <ul className="registros">
        {dias.filter((f) => porDia[f].length).map((f) => porDia[f].map((r) => (
          <li key={r.id}>
            <span>{fechaCorta(f)} · {hora(r.hora)}</span>
            <span>{TIPOS[r.tipo]}{r.lugar && !['oficina', 'sin_dato'].includes(r.lugar) ? ` · ${LUGARES[r.lugar] ?? r.lugar}` : ''}{r.alterno ? ' · hoja en papel' : r.sin_conexion ? ' · sin conexión' : ''}</span>
            <span className="tenue">{r.corregido ? 'Corregido por RH' : r.revision_pendiente ? 'Revisión pendiente' : ''}</span>
            {!r.revision_pendiente && !form && (
              <button className="enlace" onClick={() => setForm({
                reemplaza: r.id, tipo: r.tipo, fecha: f, hora_local: horaInput(r.hora), hora_original: horaInput(r.hora), motivo: MOTIVOS_REVISION[0], otro: '',
              })}>Pedir revisión</button>
            )}
          </li>
        )))}
        {d.registros.length === 0 && <li className="tenue">Sin registros en los últimos {d.dias} días.</li>}
      </ul>

      {d.revisiones.length > 0 && (
        <>
          <h3>Mis solicitudes</h3>
          <ul className="registros">
            {d.revisiones.map((r) => (
              <li key={r.id}>
                <span>{TIPOS[r.tipo]} {r.original ? `${hora(r.original.hora)} → ` : ''}{hora(r.hora_propuesta)}</span>
                <span className="tenue">{CATEGORIAS_CORRECCION[r.categoria] ? `${CATEGORIAS_CORRECCION[r.categoria]} · ` : ''}{fechaCorta(new Date(r.hora_propuesta).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }))} · “{r.motivo}”</span>
                <span className={`estado estado-${r.estado === 'aprobada' || r.justificada ? 'firmada' : r.estado === 'rechazada' ? 'objetada' : 'pendiente'}`}>{r.justificada ? 'Permiso registrado' : ESTADO_REVISION[r.estado]}</span>
                {r.justificada && <span className="tenue">Tu hora real se conserva y el retardo no cuenta como incidencia.</span>}
                {r.comentario && <span className="tenue">RH: “{r.comentario}”</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {d.incidencias?.length > 0 && (
        <>
          <h3>Mis incidencias</h3>
          <ul className="registros">
            {d.incidencias.map((x) => (
              <li key={`${x.tipo}-${x.desde}`}>
                <span>{x.desde === x.hasta ? fechaCorta(x.desde) : `${fechaCorta(x.desde)} al ${fechaCorta(x.hasta)}`}</span>
                <span>{x.nombre}</span>
                <span className="tenue">{x.tipo === 'incapacidad' ? detalleAusencia(x) : x.nota ?? ''}</span>
              </li>
            ))}
          </ul>
          <p className="tenue">Si una incidencia no es correcta, pide la aclaración a RH.</p>
        </>
      )}
    </div>
  );
}
