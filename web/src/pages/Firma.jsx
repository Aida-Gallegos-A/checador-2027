// Página que abre el trabajador desde el enlace de WhatsApp: revisa cada día de su semana y la confirma u objeta.
import { useEffect, useState } from 'react';
import Marca from '../components/Marca.jsx';
import DetalleSemana from '../components/DetalleSemana.jsx';
import { fechaCorta, firmas } from '../api.js';

const codigoDeUrl = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('c') ?? '';

export default function Firma({ resumenId }) {
  const [codigo, setCodigo] = useState(codigoDeUrl);
  const [d, setD] = useState(null);
  const [objetando, setObjetando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [reviso, setReviso] = useState(false);
  const [hecho, setHecho] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  const intentar = (fn) => async (e) => {
    e?.preventDefault();
    setError(null); setOcupado(true);
    try { await fn(); } catch (err) { setError(err.message); }
    setOcupado(false);
  };
  const ver = intentar(async () => setD(await firmas.ver(resumenId, codigo)));
  // Si el enlace trae el código, se abre directo y se quita de la barra de direcciones.
  useEffect(() => {
    if (!codigo) return;
    history.replaceState(null, '', `${location.pathname}#/firma/${resumenId}`);
    ver();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (hecho) {
    return (
      <main className="inicio">
        <Marca grande />
        <div className="palomita" aria-hidden>✓</div>
        <h1>{hecho === 'firmada' ? 'Semana confirmada' : 'Objeción enviada'}</h1>
        <p className="tenue">{hecho === 'firmada'
          ? 'Gracias. Tu confirmación quedó registrada con la fecha y hora.'
          : 'RH revisará tus registros y te enviará un resumen corregido.'}</p>
      </main>
    );
  }

  const r = d?.resumen;
  return (
    <main className="inicio inicio-ancho">
      <Marca grande />
      <p className="sobretitulo">{d ? d.empresa : 'Confirmación semanal de horas'}</p>
      {!r ? (
        <form className="formulario" onSubmit={ver}>
          <h1>Escribe tu código</h1>
          <p className="tenue">Te llegó por WhatsApp junto con el enlace.</p>
          <input className="codigo" inputMode="numeric" maxLength={6} value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} autoFocus aria-label="Código de 6 dígitos" />
          {error && <p className="error">{error}</p>}
          <button className="boton" disabled={codigo.length !== 6 || ocupado}>{ocupado ? 'Abriendo…' : 'Ver mi semana'}</button>
        </form>
      ) : (
        <>
          <h1>{d.empleado}: semana del {fechaCorta(r.semana)} al {fechaCorta(r.domingo)}</h1>
          {!d.vigente && <p className="nota-alerta" role="alert">Tus registros cambiaron después de que se te envió este resumen. No lo confirmes: RH te mandará el actualizado. Si algo no cuadra, puedes objetarlo.</p>}
          <DetalleSemana r={r} />
          {error && <p className="error" role="alert">{error}</p>}
          {!objetando ? (
            <>
              {d.vigente && (
                <label className="casilla casilla-grande">
                  <input type="checkbox" checked={reviso} onChange={(e) => setReviso(e.target.checked)} />
                  Revisé mis registros de cada día y estoy de acuerdo.
                </label>
              )}
              <div className="acciones">
                {d.vigente && <button className="boton" disabled={!reviso || ocupado} onClick={intentar(async () => { await firmas.confirmar(resumenId, codigo); setHecho('firmada'); })}>Confirmo mis horas</button>}
                <button className="boton-secundario" onClick={() => setObjetando(true)}>Algo no cuadra</button>
              </div>
              <p className="tenue">Confirmar no te impide reclamar después los derechos que te da la ley.</p>
            </>
          ) : (
            <form className="formulario" onSubmit={intentar(async () => { await firmas.objetar(resumenId, codigo, motivo); setHecho('objetada'); })}>
              <label>¿Qué no cuadra?
                <textarea required rows={4} value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={2000}
                  placeholder="Ej.: el jueves salí a las 7 p. m., no a las 6" />
              </label>
              <div className="acciones">
                <button className="boton" disabled={ocupado}>Enviar objeción</button>
                <button type="button" className="boton-secundario" onClick={() => setObjetando(false)}>Volver</button>
              </div>
            </form>
          )}
        </>
      )}
    </main>
  );
}
