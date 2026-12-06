// Pasos para responder una semana o un convenio, iguales en el enlace y en la app:
// semana (detalle por día + casilla) o convenio (cada documento con su versión) → NIP → firmado; o "algo no cuadra" / "tengo dudas".
import { useEffect, useRef, useState } from 'react';
import DetalleSemana from './DetalleSemana.jsx';
import { fechaCorta } from '../api.js';

const MOTIVOS = ['Faltan horas extra', 'Una entrada o salida está mal', 'Falta un día', 'La comida está mal'];
export const soloNum = (v, n) => v.replace(/\D/g, '').slice(0, n);

export function CampoNip({ valor, cambiar, etiqueta = 'NIP de firma (6 números)', autoFocus = true }) {
  return (
    <label>{etiqueta}
      <input className="codigo" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={valor}
        onChange={(e) => cambiar(soloNum(e.target.value, 6))} autoFocus={autoFocus} />
    </label>
  );
}

/**
 * d = { tipo: 'semana', empleado, resumen, vigente } | { tipo: 'convenio', documentos }
 * onFirmar(nip, aceptados) y onResponder(motivo) lanzan error si algo falla; onVolver es opcional.
 */
export default function PasosFirma({ d, onFirmar, onResponder, onVolver }) {
  const [paso, setPaso] = useState(d.tipo);
  const [reviso, setReviso] = useState(false);
  const [doc, setDoc] = useState(0);
  const [alFinal, setAlFinal] = useState(false);
  const [nip, setNip] = useState('');
  const [motivo, setMotivo] = useState('');
  const [texto, setTexto] = useState('');
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const caja = useRef(null);

  const intentar = (fn) => async (e) => {
    e?.preventDefault();
    setError(null); setOcupado(true);
    try { await fn(); } catch (err) { setError(err.message); if (err.status === 403) setNip(''); }
    setOcupado(false);
  };

  const leer = () => { const el = caja.current; if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 24) setAlFinal(true); };
  useEffect(() => { if (paso === 'convenio') { setAlFinal(false); setTimeout(leer, 50); } }, [paso, doc]);

  const r = d.resumen;
  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}

      {paso === 'semana' && (
        <>
          <h1>{d.empleado ? `${d.empleado}: ` : ''}semana del {fechaCorta(r.semana)} al {fechaCorta(r.domingo)}</h1>
          {!d.vigente && <p className="nota-alerta" role="alert">Tus registros cambiaron después de este envío. No lo confirmes: RH te mandará el actualizado. Si algo no cuadra, puedes objetarlo.</p>}
          <DetalleSemana r={r} />
          {d.vigente && (
            <label className="casilla casilla-grande">
              <input type="checkbox" checked={reviso} onChange={(e) => setReviso(e.target.checked)} /> Revisé mis registros de cada día
            </label>
          )}
          <div className="acciones">
            {d.vigente && <button className="boton boton-grande" disabled={!reviso} onClick={() => { setNip(''); setError(null); setPaso('confirmar'); }}>Confirmar</button>}
            <button className="boton-secundario boton-grande" onClick={() => { setMotivo(''); setTexto(''); setError(null); setPaso('objetar'); }}>Algo no cuadra</button>
            {onVolver && <button className="boton-secundario boton-grande" onClick={onVolver}>Volver</button>}
          </div>
          <p className="tenue">Confirmar no te impide reclamar después los derechos que te da la ley.</p>
        </>
      )}

      {paso === 'convenio' && (
        <>
          <p>Documento {doc + 1} de {d.documentos.length} · versión {d.documentos[doc].version}</p>
          <h1>{d.documentos[doc].titulo}</h1>
          <div className="documento-scroll" ref={caja} onScroll={leer}>
            {d.documentos[doc].texto.split('\n\n').map((t) => <p key={t}>{t}</p>)}
          </div>
          {!alFinal && <p className="tenue">Desliza hasta el final para continuar.</p>}
          <div className="acciones">
            <button className="boton boton-grande" disabled={!alFinal} onClick={() => { if (doc + 1 < d.documentos.length) setDoc(doc + 1); else { setNip(''); setPaso('confirmar'); } }}>Acepto este documento</button>
            <button className="boton-secundario boton-grande" onClick={() => { setTexto(''); setError(null); setPaso('dudas'); }}>Tengo dudas</button>
            {onVolver && <button className="boton-secundario boton-grande" onClick={onVolver}>Volver</button>}
          </div>
        </>
      )}

      {paso === 'confirmar' && (
        <form className="formulario" onSubmit={intentar(() => onFirmar(nip, d.documentos?.map((x) => x.clave)))}>
          <h1>{d.tipo === 'semana' ? 'Confirma tu semana' : 'Firma tu convenio'}</h1>
          <p className="tenue">{d.tipo === 'semana' ? 'Escribe tu NIP de firma para confirmar tus horas.' : `Aceptaste los ${d.documentos.length} documentos. Escribe tu NIP de firma para firmar.`}</p>
          <CampoNip valor={nip} cambiar={setNip} />
          <div className="acciones">
            <button className="boton boton-grande" disabled={nip.length !== 6 || ocupado}>{ocupado ? 'Guardando…' : 'Firmar'}</button>
            <button type="button" className="boton-secundario boton-grande" onClick={() => { setDoc(0); setPaso(d.tipo); }}>Volver</button>
          </div>
        </form>
      )}

      {(paso === 'objetar' || paso === 'dudas') && (
        <form className="formulario" onSubmit={intentar(() => {
          const m = [motivo, texto.trim()].filter(Boolean).join(': ');
          if (!m) throw new Error(paso === 'objetar' ? 'Elige o escribe qué no cuadra' : 'Cuéntanos qué dudas tienes');
          return onResponder(m);
        })}>
          <h1>{paso === 'objetar' ? '¿Qué no cuadra?' : '¿Qué dudas tienes?'}</h1>
          {paso === 'objetar' && (
            <fieldset className="chips-motivo">
              {MOTIVOS.map((m) => (
                <label key={m} className={motivo === m ? 'activo' : ''}><input type="radio" name="motivo" checked={motivo === m} onChange={() => setMotivo(m)} /> {m}</label>
              ))}
            </fieldset>
          )}
          <textarea rows={4} maxLength={1000} value={texto} onChange={(e) => setTexto(e.target.value)}
            placeholder={paso === 'objetar' ? 'Ej.: el jueves salí a las 7 p. m., no a las 6 (opcional si elegiste un motivo)' : 'Cuéntanos qué dudas tienes'} />
          <div className="acciones">
            <button className="boton boton-grande" disabled={ocupado}>Enviar a RH</button>
            <button type="button" className="boton-secundario boton-grande" onClick={() => setPaso(d.tipo)}>Volver</button>
          </div>
        </form>
      )}
    </>
  );
}

export const HECHO = {
  semana: ['Semana confirmada', 'Gracias. Tu confirmación quedó registrada con la fecha y hora.'],
  objetada: ['Enviado a RH', 'RH revisará tus registros y te enviará el resumen corregido.'],
  convenio: ['Convenio firmado', 'Gracias. Quedó registrado con la fecha, la hora y la versión de cada documento.'],
  dudas: ['Enviado a RH', 'Te contactarán para resolver tus dudas antes de firmar.'],
};
