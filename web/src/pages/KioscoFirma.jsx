// Tablet · firmar lo pendiente: semana (detalle por día) o convenio (cada documento). Se confirma con PIN y foto.
// Sin tocar la pantalla 90 s, vuelve al inicio sin firmar y sin dejar datos a la vista.
import { useCallback, useEffect, useRef, useState } from 'react';
import DetalleSemana from '../components/DetalleSemana.jsx';
import { fechaCorta, kiosco } from '../api.js';
import { Camara } from './Kiosco.jsx';

const INACTIVIDAD_MS = 90_000;
const MOTIVOS_OBJECION = ['Faltan horas extra', 'Una entrada o salida está mal', 'Falta un día', 'La comida está mal'];

const nombreDe = (p) => (p.tipo === 'convenio' ? 'Tu convenio de registro de jornada' : `Tu semana del ${fechaCorta(p.semana)} al ${fechaCorta(p.domingo)}`);

export default function KioscoFirma({ pin, empleado, pendientes: iniciales, alSalir }) {
  const [pendientes, setPendientes] = useState(iniciales);
  const [paso, setPaso] = useState('lista'); // lista | semana | convenio | pin | foto | objetar | dudas | enviando | hecho
  const [actual, setActual] = useState(null);
  const [datos, setDatos] = useState(null);
  const [reviso, setReviso] = useState(false);
  const [doc, setDoc] = useState(0);
  const [aceptados, setAceptados] = useState([]);
  const [alFinal, setAlFinal] = useState(false);
  const [pin2, setPin2] = useState('');
  const [motivo, setMotivo] = useState('');
  const [texto, setTexto] = useState('');
  const [mensaje, setMensaje] = useState(null);
  const [error, setError] = useState(null);
  const caja = useRef(null);
  const [nipNuevo, setNipNuevo] = useState('');
  const [nip2, setNip2] = useState('');
  const [tieneNip, setTieneNip] = useState(Boolean(empleado.tiene_nip));

  // NIP de firma: se teclea dos veces y se guarda con el PIN con el que entró.
  async function teclearNip(x) {
    if (paso === 'nip1') {
      const n = nipNuevo + x;
      if (n.length > 6) return;
      setNipNuevo(n);
      if (n.length === 6) { setNip2(''); setPaso('nip2'); }
      return;
    }
    const n = nip2 + x;
    if (n.length > 6) return;
    setNip2(n);
    if (n.length < 6) return;
    if (n !== nipNuevo) { setError('No coinciden. Vuelve a elegirlo.'); setNipNuevo(''); setNip2(''); setPaso('nip1'); return; }
    setPaso('enviando'); setError(null);
    try {
      await kiosco.nip(pin, n);
      setTieneNip(true); setNipNuevo(''); setNip2('');
      setMensaje('Tu NIP de firma quedó guardado'); setPaso('hecho');
      setTimeout(() => setPaso('lista'), 3000);
    } catch (e) { setError(e.message); setNipNuevo(''); setNip2(''); setPaso('nip1'); }
  }

  // Inactividad: cualquier toque reinicia la cuenta.
  const salir = useRef(alSalir);
  salir.current = alSalir;
  const [toque, setToque] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => salir.current(), INACTIVIDAD_MS);
    return () => clearTimeout(t);
  }, [toque, paso]);
  const tocar = useCallback(() => setToque((n) => n + 1), []);

  async function abrir(p) {
    setError(null); setActual(p); setReviso(false); setPin2(''); setMotivo(''); setTexto('');
    try {
      if (p.tipo === 'semana') { setDatos(await kiosco.semana(pin, p.id)); setPaso('semana'); }
      else { setDatos(await kiosco.convenio(pin, p.id)); setDoc(0); setAceptados([]); setAlFinal(false); setPaso('convenio'); }
    } catch (e) { setError(e.message); }
  }

  async function enviar(foto, conPin = pin2) {
    setPaso('enviando'); setError(null);
    try {
      if (actual.tipo === 'semana') await kiosco.firmarSemana(conPin, actual.id, foto);
      else await kiosco.firmarConvenio(conPin, actual.id, aceptados, foto);
      terminar(actual.tipo === 'semana' ? 'Semana confirmada' : 'Convenio firmado');
    } catch (e) { setError(e.status === 404 ? 'PIN incorrecto. Inténtalo de nuevo.' : e.message); setPin2(''); setPaso('pin'); }
  }

  async function mandarObjecion(e) {
    e.preventDefault();
    const m = [motivo, texto.trim()].filter(Boolean).join(': ');
    if (!m) { setError('Elige o escribe qué no cuadra'); return; }
    setPaso('enviando'); setError(null);
    try {
      if (actual.tipo === 'semana') { await kiosco.objetarSemana(pin, actual.id, m); terminar('Enviado a RH: revisará tus registros y te enviará el resumen corregido'); }
      else { await kiosco.dudasConvenio(pin, actual.id, m); terminar('Enviado a RH: te contactarán para resolver tus dudas antes de firmar'); }
    } catch (x) { setError(x.message); setPaso(actual.tipo === 'semana' ? 'objetar' : 'dudas'); }
  }

  function terminar(msg) {
    const quedan = pendientes.filter((p) => p !== actual);
    setPendientes(quedan); setMensaje(msg); setActual(null); setDatos(null); setPaso('hecho');
    setTimeout(() => (quedan.length ? setPaso('lista') : salir.current()), 4000);
  }

  // El PIN se pide otra vez para firmar; tiene que ser el mismo con el que entró (el servidor lo vuelve a validar).
  function teclear(d) {
    const n = pin2 + d;
    if (n.length > 4) return;
    setPin2(n);
    if (n.length < 4) return;
    if (n !== pin) { setError('PIN incorrecto. Inténtalo de nuevo.'); setPin2(''); return; }
    setError(null);
    if (empleado.foto) setPaso('foto'); else enviar(null, n);
  }

  const leer = () => { const el = caja.current; if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 24) setAlFinal(true); };
  useEffect(() => { if (paso === 'convenio') { setAlFinal(false); setTimeout(leer, 50); } }, [paso, doc]);

  return (
    <section className="kiosco-centro kiosco-firma" onPointerDown={tocar} onKeyDown={tocar}>
      <p className="sobretitulo">{empleado.nombre}</p>
      {error && <p className="kiosco-error" role="alert">{error}</p>}

      {paso === 'lista' && (
        <>
          <h1>{pendientes.length ? 'Tienes por firmar' : 'No tienes nada por firmar'}</h1>
          {pendientes.length > 0 && (
            <ul className="kiosco-pendientes">
              {pendientes.map((p) => (
                <li key={`${p.tipo}${p.id}`}><span>{nombreDe(p)}</span><button className="boton boton-grande" onClick={() => abrir(p)}>Revisar y firmar</button></li>
              ))}
            </ul>
          )}
          <div className="acciones">
            {pendientes.length > 0
              ? <button className="boton-secundario boton-grande" onClick={async () => { try { await kiosco.posponer(pin); } catch { /* se registra al siguiente */ } salir.current(); }}>Más tarde</button>
              : <button className="boton-secundario boton-grande" onClick={() => salir.current()}>Salir</button>}
            <button className="boton-secundario boton-grande" onClick={() => { setNipNuevo(''); setError(null); setPaso('nip1'); }}>{tieneNip ? 'Cambiar mi NIP de firma' : 'Crear mi NIP de firma'}</button>
          </div>
          {!tieneNip && <p className="tenue">Con tu NIP de firma puedes firmar desde tu celular cuando RH te mande un enlace.</p>}
        </>
      )}

      {paso === 'semana' && datos && (
        <>
          <h1>{nombreDe(actual)}</h1>
          {!datos.vigente && <p className="kiosco-aviso">Tus registros cambiaron después de este envío. No lo confirmes: RH te enviará el actualizado.</p>}
          <div className="kiosco-scroll"><DetalleSemana r={datos.resumen} /></div>
          {datos.vigente && (
            <label className="casilla casilla-grande kiosco-casilla"><input type="checkbox" checked={reviso} onChange={(e) => setReviso(e.target.checked)} /> Revisé mis registros de cada día</label>
          )}
          <div className="acciones">
            {datos.vigente && <button className="boton boton-grande" disabled={!reviso} onClick={() => { setPin2(''); setPaso('pin'); }}>Confirmar</button>}
            <button className="boton-secundario boton-grande" onClick={() => setPaso('objetar')}>Algo no cuadra</button>
            <button className="boton-secundario boton-grande" onClick={() => setPaso('lista')}>Volver</button>
          </div>
        </>
      )}

      {paso === 'convenio' && datos && (
        <>
          <p>Documento {doc + 1} de {datos.documentos.length} · versión {datos.documentos[doc].version}</p>
          <h1>{datos.documentos[doc].titulo}</h1>
          <div className="kiosco-scroll kiosco-documento" ref={caja} onScroll={leer}>
            {datos.documentos[doc].texto.split('\n\n').map((t) => <p key={t}>{t}</p>)}
          </div>
          {!alFinal && <p className="tenue">Desliza hasta el final para continuar.</p>}
          <div className="acciones">
            <button className="boton boton-grande" disabled={!alFinal} onClick={() => {
              const a = [...aceptados, datos.documentos[doc].clave];
              setAceptados(a);
              if (doc + 1 < datos.documentos.length) setDoc(doc + 1); else { setPin2(''); setPaso('pin'); }
            }}>Acepto este documento</button>
            <button className="boton-secundario boton-grande" onClick={() => setPaso('dudas')}>Tengo dudas</button>
          </div>
        </>
      )}

      {paso === 'pin' && (
        <>
          <h1>Para firmar, teclea tu PIN</h1>
          <div className="pin-puntos" aria-label={`${pin2.length} dígitos`}>{[0, 1, 2, 3].map((i) => <span key={i} className={i < pin2.length ? 'lleno' : ''} />)}</div>
          <div className="teclado">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => teclear(d)}>{d}</button>)}
            <button className="tecla-sec" onClick={() => setPaso(actual.tipo === 'semana' ? 'semana' : 'lista')}>Cancelar</button>
            <button onClick={() => teclear('0')}>0</button>
            <button className="tecla-sec" onClick={() => setPin2(pin2.slice(0, -1))}>Borrar</button>
          </div>
        </>
      )}

      {paso === 'foto' && (
        <>
          <h1>Mira a la cámara para firmar</h1>
          <Camara onFoto={enviar} />
        </>
      )}

      {(paso === 'objetar' || paso === 'dudas') && (
        <form className="formulario kiosco-revision" onSubmit={mandarObjecion}>
          <h1>{paso === 'objetar' ? '¿Qué no cuadra?' : '¿Qué dudas tienes?'}</h1>
          {paso === 'objetar' && (
            <fieldset className="chips-motivo">
              {MOTIVOS_OBJECION.map((m) => (
                <label key={m} className={motivo === m ? 'activo' : ''}><input type="radio" name="motivo" checked={motivo === m} onChange={() => setMotivo(m)} /> {m}</label>
              ))}
            </fieldset>
          )}
          <textarea rows={3} maxLength={1000} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Cuéntanos (opcional si elegiste un motivo)" />
          <div className="acciones">
            <button className="boton boton-grande">Enviar a RH</button>
            <button type="button" className="boton-secundario boton-grande" onClick={() => setPaso(actual.tipo === 'semana' ? 'semana' : 'convenio')}>Volver</button>
          </div>
        </form>
      )}

      {(paso === 'nip1' || paso === 'nip2') && (
        <>
          <h1>{paso === 'nip1' ? 'Elige tu NIP de firma (6 números)' : 'Escríbelo otra vez'}</h1>
          <p className="tenue">Solo tú lo sabes; RH no lo ve. No uses tu fecha de nacimiento ni números seguidos.</p>
          <div className="pin-puntos">{[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={i < (paso === 'nip1' ? nipNuevo : nip2).length ? 'lleno' : ''} />)}</div>
          <div className="teclado">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((x) => <button key={x} onClick={() => teclearNip(x)}>{x}</button>)}
            <button className="tecla-sec" onClick={() => setPaso('lista')}>Cancelar</button>
            <button onClick={() => teclearNip('0')}>0</button>
            <button className="tecla-sec" onClick={() => (paso === 'nip1' ? setNipNuevo(nipNuevo.slice(0, -1)) : setNip2(nip2.slice(0, -1)))}>Borrar</button>
          </div>
        </>
      )}

      {paso === 'enviando' && <h1>Guardando…</h1>}
      {paso === 'hecho' && (<><div className="palomita" aria-hidden>✓</div><h1>{mensaje}</h1></>)}
    </section>
  );
}
