// RH muestra en su pantalla el QR para que el trabajador vincule su celular a Mi checador (un solo uso, 10 min).
import { useEffect, useState } from 'react';
import { rh } from '../api.js';

export default function VincularCelular({ empleado, onCerrar }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [ahora, setAhora] = useState(Date.now());

  const generar = () => { setError(null); setD(null); rh.vincularCelular(empleado.id).then(setD).catch((e) => setError(e.message)); };
  useEffect(generar, [empleado.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(() => setAhora(Date.now()), 1000); return () => clearInterval(t); }, []);

  const resta = d ? Math.max(0, Math.round((new Date(d.expira) - ahora) / 1000)) : 0;
  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Vincular celular">
        <header className="modal-cabeza">
          <h2>Vincular el celular de {empleado.nombre}</h2>
          <button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button>
        </header>
        {error && <p className="error">{error}</p>}
        {!d && !error && <p>Generando…</p>}
        {d && (resta > 0 ? (
          <>
            <p>Que {empleado.nombre.split(' ')[0]} abra <strong>Mi checador</strong> en su celular, toque <strong>Escanear el QR</strong> y apunte a este código.
              (También sirve la cámara del celular, pero en iPhone queda vinculado en Safari y no en el ícono de la pantalla de inicio).</p>
            {/* SVG generado por el servidor (librería qrcode), sin datos del usuario más que el enlace */}
            <div className="qr-vincular" dangerouslySetInnerHTML={{ __html: d.qr }} />
            <p className="tenue">Sirve una sola vez y vence en {Math.floor(resta / 60)}:{String(resta % 60).padStart(2, '0')} min.
              Muéstralo en persona; no lo envíes por mensaje. Si ya tenía otro celular vinculado, ese deja de funcionar.</p>
          </>
        ) : (
          <div className="acciones"><p className="tenue">El código venció.</p><button className="boton" onClick={generar}>Generar otro</button></div>
        ))}
      </div>
    </div>
  );
}
