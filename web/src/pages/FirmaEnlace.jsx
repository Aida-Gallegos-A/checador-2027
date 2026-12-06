// Enlace de firma con NIP (#/e/<token>): antes del NIP solo se ve la empresa. Semana: detalle por día, casilla
// y confirmar con el NIP otra vez. Convenio: cada documento con su versión, uno por uno, y NIP al final.
import { useEffect, useRef, useState } from 'react';
import Marca from '../components/Marca.jsx';
import DetalleSemana from '../components/DetalleSemana.jsx';
import { enlace, fechaCorta } from '../api.js';

const INACTIVIDAD_MS = 5 * 60_000;
const MOTIVOS = ['Faltan horas extra', 'Una entrada o salida está mal', 'Falta un día', 'La comida está mal'];
const soloNum = (v, n) => v.replace(/\D/g, '').slice(0, n);

function CampoNip({ valor, cambiar, etiqueta = 'NIP de firma (6 números)', autoFocus = true }) {
  return (
    <label>{etiqueta}
      <input className="codigo" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={valor}
        onChange={(e) => cambiar(soloNum(e.target.value, 6))} autoFocus={autoFocus} />
    </label>
  );
}

export default function FirmaEnlace({ token }) {
  const [info, setInfo] = useState(null);
  const [paso, setPaso] = useState('cargando'); // cargando | invalido | crear | nip | semana | convenio | confirmar | objetar | dudas | hecho
  const [nip, setNip] = useState('');
  const [nip2, setNip2] = useState('');
  const [clave, setClave] = useState('');
  const [d, setD] = useState(null);
  const [reviso, setReviso] = useState(false);
  const [doc, setDoc] = useState(0);
  const [alFinal, setAlFinal] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [texto, setTexto] = useState('');
  const [hecho, setHecho] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const caja = useRef(null);

  useEffect(() => {
    enlace.info(token)
      .then((i) => { setInfo(i); setPaso(i.sin_nip ? 'crear' : 'nip'); if (i.bloqueado) setError(i.bloqueado); })
      .catch((e) => { setInfo({ empresa: e.datos?.empresa }); setError(e.message); setPaso('invalido'); });
  }, [token]);

  // Si se deja abierto sin usar, se ocultan los datos y hay que poner el NIP otra vez.
  const [toque, setToque] = useState(0);
  useEffect(() => {
    if (!['semana', 'convenio', 'confirmar', 'objetar', 'dudas'].includes(paso)) return undefined;
    const t = setTimeout(() => { setD(null); setNip(''); setNip2(''); setPaso('nip'); setError('Por seguridad se ocultaron tus datos. Escribe tu NIP otra vez.'); }, INACTIVIDAD_MS);
    return () => clearTimeout(t);
  }, [paso, toque]);

  const intentar = (fn) => async (e) => {
    e?.preventDefault();
    setError(null); setOcupado(true);
    try { await fn(); } catch (err) {
      setError(err.message);
      if (err.status === 410) setPaso('invalido');
      if (err.status === 409 && err.datos?.sin_nip) setPaso('crear');
    }
    setOcupado(false);
  };

  const abrir = intentar(async () => {
    const r = await enlace.abrir(token, nip);
    setD(r); setReviso(false); setDoc(0); setNip2('');
    setPaso(r.tipo === 'semana' ? 'semana' : 'convenio');
  });

  const crear = intentar(async () => {
    if (nip !== nip2) throw new Error('Los dos NIP no coinciden');
    await enlace.crearNip(token, clave, nip);
    setInfo({ ...info, sin_nip: false }); setNip(''); setNip2(''); setClave(''); setPaso('nip');
  });

  const firmar = intentar(async () => {
    if (nip2 !== nip) throw new Error('NIP incorrecto');
    if (d.tipo === 'semana') { await enlace.confirmar(token, nip2); setHecho('semana'); } else { await enlace.firmarConvenio(token, nip2, d.documentos.map((x) => x.clave)); setHecho('convenio'); }
    setD(null); setPaso('hecho');
  });

  const objetar = intentar(async () => {
    const m = [motivo, texto.trim()].filter(Boolean).join(': ');
    if (!m) throw new Error(paso === 'objetar' ? 'Elige o escribe qué no cuadra' : 'Cuéntanos qué dudas tienes');
    if (d.tipo === 'semana') { await enlace.objetar(token, nip, m); setHecho('objetada'); } else { await enlace.dudas(token, nip, m); setHecho('dudas'); }
    setD(null); setPaso('hecho');
  });

  const leer = () => { const el = caja.current; if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 24) setAlFinal(true); };
  useEffect(() => { if (paso === 'convenio') { setAlFinal(false); setTimeout(leer, 50); } }, [paso, doc]);

  const HECHO = {
    semana: ['Semana confirmada', 'Gracias. Tu confirmación quedó registrada con la fecha y hora.'],
    objetada: ['Enviado a RH', 'RH revisará tus registros y te enviará el resumen corregido.'],
    convenio: ['Convenio firmado', 'Gracias. Quedó registrado con la fecha, la hora y la versión de cada documento.'],
    dudas: ['Enviado a RH', 'Te contactarán para resolver tus dudas antes de firmar.'],
  };
  if (paso === 'hecho') {
    return (
      <main className="inicio">
        <Marca grande />
        <div className="palomita" aria-hidden>✓</div>
        <h1>{HECHO[hecho][0]}</h1>
        <p className="tenue">{HECHO[hecho][1]} Ya puedes cerrar esta página.</p>
      </main>
    );
  }

  const r = d?.resumen;
  return (
    <main className="inicio inicio-ancho firma-enlace" onPointerDown={() => setToque((n) => n + 1)} onKeyDown={() => setToque((n) => n + 1)}>
      <Marca grande />
      {info?.empresa && <p className="sobretitulo">{info.empresa}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {paso === 'cargando' && <p className="tenue">Abriendo…</p>}
      {paso === 'invalido' && <p className="tenue">Si todavía tienes algo por firmar, pide a RH un enlace nuevo o fírmalo en la tablet de tu trabajo.</p>}

      {paso === 'crear' && (
        <form className="formulario" onSubmit={crear}>
          <h1>Crea tu NIP de firma</h1>
          <p className="tenue">Es un número de 6 dígitos que solo tú conoces; con él firmas desde tu celular. Puedes crearlo en la tablet de tu trabajo
            («Tengo algo por firmar» → «Mi NIP de firma») o aquí, con la clave temporal que te dé RH.</p>
          <label>Clave temporal de RH (8 números)
            <input className="codigo" inputMode="numeric" autoComplete="off" maxLength={8} value={clave} onChange={(e) => setClave(soloNum(e.target.value, 8))} autoFocus />
          </label>
          <CampoNip valor={nip} cambiar={setNip} etiqueta="Elige tu NIP (6 números)" autoFocus={false} />
          <CampoNip valor={nip2} cambiar={setNip2} etiqueta="Escríbelo otra vez" autoFocus={false} />
          <button className="boton boton-grande" disabled={clave.length !== 8 || nip.length !== 6 || nip2.length !== 6 || ocupado}>{ocupado ? 'Guardando…' : 'Guardar mi NIP'}</button>
        </form>
      )}

      {paso === 'nip' && (
        <form className="formulario" onSubmit={abrir}>
          <h1>Escribe tu NIP de firma</h1>
          <p className="tenue">Para ver lo que tienes por firmar.{info?.vence && ` Este enlace vence el ${new Date(info.vence).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}.`}</p>
          <CampoNip valor={nip} cambiar={setNip} />
          <button className="boton boton-grande" disabled={nip.length !== 6 || ocupado}>{ocupado ? 'Abriendo…' : 'Abrir'}</button>
          <p className="tenue">¿Olvidaste tu NIP? Pide a RH que lo restablezca.</p>
        </form>
      )}

      {paso === 'semana' && r && (
        <>
          <h1>{d.empleado}: semana del {fechaCorta(r.semana)} al {fechaCorta(r.domingo)}</h1>
          {!d.vigente && <p className="nota-alerta" role="alert">Tus registros cambiaron después de este envío. No lo confirmes: RH te mandará el actualizado. Si algo no cuadra, puedes objetarlo.</p>}
          <DetalleSemana r={r} />
          {d.vigente && (
            <label className="casilla casilla-grande">
              <input type="checkbox" checked={reviso} onChange={(e) => setReviso(e.target.checked)} /> Revisé mis registros de cada día
            </label>
          )}
          <div className="acciones">
            {d.vigente && <button className="boton boton-grande" disabled={!reviso} onClick={() => { setNip2(''); setError(null); setPaso('confirmar'); }}>Confirmar</button>}
            <button className="boton-secundario boton-grande" onClick={() => { setMotivo(''); setTexto(''); setPaso('objetar'); }}>Algo no cuadra</button>
          </div>
          <p className="tenue">Confirmar no te impide reclamar después los derechos que te da la ley.</p>
        </>
      )}

      {paso === 'convenio' && d && (
        <>
          <p>Documento {doc + 1} de {d.documentos.length} · versión {d.documentos[doc].version}</p>
          <h1>{d.documentos[doc].titulo}</h1>
          <div className="documento-scroll" ref={caja} onScroll={leer}>
            {d.documentos[doc].texto.split('\n\n').map((t) => <p key={t}>{t}</p>)}
          </div>
          {!alFinal && <p className="tenue">Desliza hasta el final para continuar.</p>}
          <div className="acciones">
            <button className="boton boton-grande" disabled={!alFinal} onClick={() => { if (doc + 1 < d.documentos.length) setDoc(doc + 1); else { setNip2(''); setPaso('confirmar'); } }}>Acepto este documento</button>
            <button className="boton-secundario boton-grande" onClick={() => { setMotivo(''); setTexto(''); setPaso('dudas'); }}>Tengo dudas</button>
          </div>
        </>
      )}

      {paso === 'confirmar' && d && (
        <form className="formulario" onSubmit={firmar}>
          <h1>{d.tipo === 'semana' ? 'Confirma tu semana' : 'Firma tu convenio'}</h1>
          <p className="tenue">{d.tipo === 'semana' ? 'Escribe tu NIP otra vez para confirmar tus horas.' : `Aceptaste los ${d.documentos.length} documentos. Escribe tu NIP otra vez para firmar.`}</p>
          <CampoNip valor={nip2} cambiar={setNip2} />
          <div className="acciones">
            <button className="boton boton-grande" disabled={nip2.length !== 6 || ocupado}>{ocupado ? 'Guardando…' : 'Firmar'}</button>
            <button type="button" className="boton-secundario boton-grande" onClick={() => setPaso(d.tipo)}>Volver</button>
          </div>
        </form>
      )}

      {(paso === 'objetar' || paso === 'dudas') && d && (
        <form className="formulario" onSubmit={objetar}>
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
    </main>
  );
}
