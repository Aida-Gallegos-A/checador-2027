// Kiosco presencial: tipo de registro → PIN → "Hola, nombre" + cámara con cuenta regresiva → confirmación.
import { useCallback, useEffect, useRef, useState } from 'react';
import Marca from '../components/Marca.jsx';
import { AvisoEmpresa } from './Privacidad.jsx';
import KioscoFirma from './KioscoFirma.jsx';
import KioscoRegistros from '../components/KioscoRegistros.jsx';
import GuiaPantallas from '../components/GuiaPantallas.jsx';
import { ErrorApi, fechaCorta, hora, horaInput, kiosco, minutosTexto, MOTIVOS_REVISION, sinConexion, TIPOS, tokens } from '../api.js';
import { actualizarLlave, enviarPendientes, guardarSinConexion, pendientes } from '../colaKiosco.js';

const INACTIVIDAD_MS = 20_000;
const CONFIRMACION_MS = 6_000; // da tiempo de tocar "Pedir revisión"
const REVISAR_CONEXION_MS = 30_000;
const INFO = 'checador.kiosco.info'; // para seguir mostrando empresa y centro sin conexión
const infoGuardada = () => { try { return JSON.parse(localStorage.getItem(INFO)); } catch { return null; } };

function textoPendiente(lista) {
  const s = lista.find((p) => p.tipo === 'semana');
  const partes = [];
  if (lista.some((p) => p.tipo === 'convenio')) partes.push('tu convenio de registro de jornada');
  if (s) partes.push(`tu semana del ${fechaCorta(s.semana)} al ${fechaCorta(s.domingo)}`);
  const extra = lista.filter((p) => p.tipo === 'semana').length - 1;
  return `Tienes ${partes.join(' y ')}${extra > 0 ? ` (y ${extra} semana${extra > 1 ? 's' : ''} más)` : ''} por firmar`;
}

/** El enlace de configuración (#/kiosco?activar=…) deja guardado el token en la tablet y se quita de la barra. */
function tomarEnlaceDeActivacion() {
  const m = /[?&]activar=([^&]+)/.exec(location.hash);
  if (!m) return;
  tokens.setKiosco(decodeURIComponent(m[1]));
  history.replaceState(null, '', `${location.pathname}${location.search}#/kiosco`);
}

export default function Kiosco() {
  useState(tomarEnlaceDeActivacion); // antes del primer efecto, que ya usa el token
  const [paso, setPaso] = useState('tipo'); // tipo | pin | camara | enviando | listo
  const [tipo, setTipo] = useState(null);
  const [pin, setPin] = useState('');
  const [empleado, setEmpleado] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [error, setError] = useState(null);
  const [resultado, setResultado] = useState(null);
  const [info, setInfo] = useState(infoGuardada);
  const [enLinea, setEnLinea] = useState(true);
  const [porEnviar, setPorEnviar] = useState(0);
  const [desfase, setDesfase] = useState(0);
  const [ahora, setAhora] = useState(Date.now());
  const [firma, setFirma] = useState(null); // pendientes por firmar en la tablet
  const [nip, setNip] = useState('');
  const [registros, setRegistros] = useState(null); // «Mis registros» abiertos con PIN y NIP
  const [guia, setGuia] = useState(null); // guía de capacitación
  const [constancia, setConstancia] = useState(null);

  const reiniciar = useCallback(() => {
    setPaso('tipo'); setTipo(null); setPin(''); setEmpleado(null); setAviso(null); setError(null); setResultado(null); setFirma(null);
    setNip(''); setRegistros(null); setGuia(null); setConstancia(null);
  }, []);

  async function abrirGuia() {
    setError(null);
    try { setGuia(await kiosco.guia()); setPaso('guia'); } catch (e) { setError(e.message); }
  }

  // Al terminar la guía, el PIN confirma la constancia de capacitación.
  async function confirmarCapacitacion(valor) {
    try {
      setConstancia(await kiosco.capacitacion(valor, guia));
      setPaso('guia_lista');
    } catch (e) {
      setPin('');
      setError(e instanceof ErrorApi && e.status === 404 ? 'PIN no encontrado. Intenta de nuevo.' : e.message);
    }
  }

  // Conexión: al abrir, cada 30 s y cuando el sistema avisa que volvió. Con conexión se envía lo guardado.
  const revisarConexion = useCallback(async () => {
    try {
      const i = await kiosco.info();
      setInfo(i); setDesfase(new Date(i.hora_servidor).getTime() - Date.now()); setEnLinea(true);
      localStorage.setItem(INFO, JSON.stringify({ empresa: i.empresa, centro: i.centro, domicilio: i.domicilio }));
      await actualizarLlave();
      setPorEnviar(await enviarPendientes());
    } catch (e) {
      if (sinConexion(e)) {
        setEnLinea(false);
        setPorEnviar((await pendientes().catch(() => [])).filter((x) => !x.error).length);
        return;
      }
      setError(e.status === 401 ? 'Esta tablet no está configurada como kiosco. Abre aquí el enlace del kiosco que te dio el administrador de tu empresa.' : e.message);
    }
  }, []);

  // Reloj con la hora del servidor (la tablet puede estar mal; el registro usa la del servidor).
  useEffect(() => {
    revisarConexion();
    const t = setInterval(() => setAhora(Date.now()), 1000);
    const c = setInterval(revisarConexion, REVISAR_CONEXION_MS);
    const volvio = () => revisarConexion();
    const seFue = () => setEnLinea(false);
    addEventListener('online', volvio);
    addEventListener('offline', seFue);
    return () => { clearInterval(t); clearInterval(c); removeEventListener('online', volvio); removeEventListener('offline', seFue); };
  }, [revisarConexion]);

  // Si alguien deja el kiosco a medias, vuelve al inicio.
  useEffect(() => {
    if (paso !== 'pin' && paso !== 'nip' && !(paso === 'camara' && empleado && !empleado.foto)) return;
    const t = setTimeout(reiniciar, INACTIVIDAD_MS);
    return () => clearTimeout(t);
  }, [paso, pin, nip, empleado, reiniciar]);

  useEffect(() => {
    if (paso !== 'listo' && paso !== 'revision_enviada' && paso !== 'guia_lista') return;
    // Con algo por firmar se deja más tiempo para decidir; si no toca nada, queda para el siguiente registro.
    const t = setTimeout(reiniciar, paso === 'listo' && resultado?.pendientes?.length ? INACTIVIDAD_MS : CONFIRMACION_MS);
    return () => clearTimeout(t);
  }, [paso, resultado, reiniciar]);

  // Firma de lo pendiente: desde "Tengo algo por firmar" o desde el aviso después de checar.
  async function abrirFirma(valor) {
    setError(null);
    try {
      // Aunque no tenga nada pendiente, entra: ahí crea o cambia su NIP de firma.
      const r = await kiosco.pendientes(valor);
      setEmpleado(r.empleado); setFirma(r.pendientes); setPaso('firma');
    } catch (e) {
      setPin('');
      setError(e instanceof ErrorApi && e.status === 404 ? 'PIN no encontrado. Intenta de nuevo.' : e.message);
    }
  }

  // «Mis registros»: con el PIN pide además el NIP de firma (6 dígitos).
  async function abrirRegistros(valorNip) {
    setError(null);
    try {
      setRegistros(await kiosco.misRegistros(pin, valorNip));
      setPaso('registros');
    } catch (e) {
      setNip('');
      if (e instanceof ErrorApi && e.status === 404) { setPin(''); setPaso('pin'); setError('PIN no encontrado. Intenta de nuevo.'); return; }
      if (e instanceof ErrorApi && e.status === 409) { setError('Aún no tienes NIP de firma. Créalo en «Tengo algo por firmar» con tu PIN.'); return; }
      setError(e.datos?.intentos_restantes ? `NIP incorrecto. Te quedan ${e.datos.intentos_restantes} intentos.` : e.message);
    }
  }

  function teclearNip(d) {
    if (nip.length >= 6) return;
    const nuevo = nip + d;
    setNip(nuevo);
    if (nuevo.length === 6) abrirRegistros(nuevo);
  }

  // Sin conexión no se sabe de quién es el PIN: no se muestra ningún nombre y la foto se toma igual.
  function seguirSinConexion() {
    setEnLinea(false);
    setEmpleado({ nombre: null, foto: true, sinConexion: true });
    setPaso('camara');
  }

  async function identificar(valor) {
    setError(null);
    if (!enLinea && (tipo === 'firmar' || tipo === 'registros')) { setPin(''); setError('Sin conexión: esto necesita internet. Tu registro de entrada y salida sí funciona.'); return; }
    if (tipo === 'capacitacion') return confirmarCapacitacion(valor);
    if (tipo === 'firmar') return abrirFirma(valor);
    if (tipo === 'registros') { setPaso('nip'); return; }
    if (!enLinea) return seguirSinConexion();
    try {
      const r = await kiosco.identificar(valor);
      if (r.no_registra) { setPin(''); setError(r.no_registra); return; }
      setEmpleado({ ...r.empleado, foto: r.tomar_foto !== false });
      if (!r.permitidos.includes(tipo)) {
        setAviso(r.ultima
          ? `Tu último registro fue "${TIPOS[r.ultima.tipo]}" a las ${hora(r.ultima.hora)}. Se registrará y RH lo revisará.`
          : 'No tienes una entrada registrada hoy. Se registrará y RH lo revisará.');
      }
      setPaso('camara');
    } catch (e) {
      if (sinConexion(e)) return seguirSinConexion();
      setPin('');
      setError(e instanceof ErrorApi && e.status === 404 ? 'PIN no encontrado. Intenta de nuevo.' : e.message);
    }
  }

  async function guardarEnTablet(foto) {
    setPaso('enviando');
    try {
      const r = await guardarSinConexion({ pin, tipo, foto });
      setResultado({ ...r, sinConexion: true });
      setPorEnviar((n) => n + 1);
      setPaso('listo');
    } catch (e) {
      setError(`No se pudo guardar: ${e.message}`);
      setPaso('pin');
      setPin('');
    }
  }

  function teclear(d) {
    if (pin.length >= 8) return;
    const nuevo = pin + d;
    setPin(nuevo);
    if (nuevo.length === 4) identificar(nuevo);
  }

  async function registrar(foto) {
    if (empleado?.sinConexion) return guardarEnTablet(foto);
    setPaso('enviando');
    try {
      const r = await kiosco.checar({ pin, tipo, foto, hora_dispositivo: new Date().toISOString() });
      setResultado(r);
      setPaso('listo');
    } catch (e) {
      if (sinConexion(e)) { setEnLinea(false); return guardarEnTablet(foto); }
      setError(`No se pudo registrar: ${e.message}`);
      setPaso('pin');
      setPin('');
    }
  }

  return (
    <main className="kiosco">
      <header className="kiosco-barra">
        <span className="con-marca"><Marca />{info && <span>{info.empresa} · {info.centro}</span>}</span>
        <span className="kiosco-reloj">{hora(ahora + desfase)}</span>
      </header>
      {!enLinea && <p className="kiosco-sin-conexion" role="status">Sin conexión: tus registros se guardan y se enviarán.{porEnviar > 0 && ` (${porEnviar} por enviar)`}</p>}
      {enLinea && porEnviar > 0 && <p className="kiosco-sin-conexion enviando" role="status">Enviando {porEnviar} {porEnviar === 1 ? 'registro guardado' : 'registros guardados'} sin conexión…</p>}

      {paso === 'tipo' && (
        <section className="kiosco-centro">
          <h1>¿Qué vas a registrar?</h1>
          {error && <p className="kiosco-error">{error}</p>}
          <div className="kiosco-tipos">
            {Object.entries(TIPOS).map(([k, v]) => (
              <button key={k} className={`kiosco-tipo tipo-${k}`} onClick={() => { setTipo(k); setPaso('pin'); setError(null); }}>
                {v}
              </button>
            ))}
          </div>
          {info && enLinea && (
            <div className="kiosco-extras">
              <button className="boton-secundario boton-grande kiosco-firmar" onClick={() => { setTipo('firmar'); setPaso('pin'); setError(null); }}>Tengo algo por firmar</button>
              <button className="boton-secundario boton-grande kiosco-mis-registros" onClick={() => { setTipo('registros'); setPaso('pin'); setError(null); }}>Mis registros</button>
              <button className="boton-secundario boton-grande kiosco-guia" onClick={abrirGuia}>Cómo usar el registro</button>
            </div>
          )}
          {info && <AvisoEmpresa empresa={`${info.empresa}${info.domicilio ? `, ${info.domicilio},` : ''}`} cargar={kiosco.aviso}
            resumen="Al registrar se toma tu fotografía, sin reconocimiento facial, junto con tu nombre y hora, para llevar el control de tu jornada." />}
        </section>
      )}

      {paso === 'pin' && (
        <section className="kiosco-centro">
          <p className="sobretitulo">{tipo === 'firmar' ? 'Firmar pendientes' : tipo === 'registros' ? 'Mis registros' : tipo === 'capacitacion' ? 'Constancia de capacitación' : TIPOS[tipo]}</p>
          <h1>Teclea tu PIN</h1>
          {tipo === 'capacitacion' && <p className="kiosco-frase">Con tu PIN confirmas: «{guia?.frase}».</p>}
          <div className="pin-puntos" aria-label={`${pin.length} dígitos`}>
            {[0, 1, 2, 3].map((i) => <span key={i} className={i < pin.length ? 'lleno' : ''} />)}
          </div>
          {error && <p className="kiosco-error">{error}</p>}
          <div className="teclado">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => teclear(d)}>{d}</button>)}
            <button className="tecla-sec" onClick={reiniciar}>Cancelar</button>
            <button onClick={() => teclear('0')}>0</button>
            <button className="tecla-sec" onClick={() => setPin(pin.slice(0, -1))}>Borrar</button>
          </div>
        </section>
      )}

      {paso === 'nip' && (
        <section className="kiosco-centro">
          <p className="sobretitulo">Mis registros</p>
          <h1>Teclea tu NIP de firma</h1>
          <p className="tenue">Son los 6 números que usas para firmar tu semana. Así nadie más ve tus registros.</p>
          <div className="pin-puntos" aria-label={`${nip.length} dígitos`}>
            {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={i < nip.length ? 'lleno' : ''} />)}
          </div>
          {error && <p className="kiosco-error">{error}</p>}
          <div className="teclado">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => teclearNip(d)}>{d}</button>)}
            <button className="tecla-sec" onClick={reiniciar}>Cancelar</button>
            <button onClick={() => teclearNip('0')}>0</button>
            <button className="tecla-sec" onClick={() => setNip(nip.slice(0, -1))}>Borrar</button>
          </div>
        </section>
      )}

      {paso === 'registros' && registros && <KioscoRegistros pin={pin} nip={nip} datos={registros} alSalir={reiniciar} />}

      {paso === 'guia' && guia && (
        <section className="kiosco-centro kiosco-guia-hoja">
          <GuiaPantallas guia={guia} inactividadMs={120_000} alSalir={reiniciar} textoTerminar="Terminé: confirmar con mi PIN"
            alTerminar={() => { setTipo('capacitacion'); setPin(''); setPaso('pin'); }} />
        </section>
      )}

      {paso === 'guia_lista' && constancia && (
        <section className="kiosco-centro kiosco-listo">
          <div className="palomita" aria-hidden>✓</div>
          <h1>Listo, {constancia.empleado.nombre.split(' ')[0]}</h1>
          <p>Quedó tu constancia de capacitación del registro de jornada.</p>
        </section>
      )}

      {paso === 'camara' && empleado.sinConexion && (
        <section className="kiosco-centro">
          <p className="sobretitulo">{TIPOS[tipo]} · sin conexión</p>
          <h1>Mira a la cámara</h1>
          <p className="tenue">Sin internet no se puede mostrar tu nombre. Tu registro se guarda en la tablet y se envía solo cuando vuelva la conexión.</p>
          <Camara onFoto={registrar} />
          <button className="boton-secundario" onClick={reiniciar}>Cancelar</button>
        </section>
      )}

      {paso === 'camara' && !empleado.sinConexion && (
        <section className="kiosco-centro">
          <h1>Hola, {empleado.nombre}</h1>
          {aviso && <p className="kiosco-aviso">{aviso}</p>}
          {empleado.foto ? <Camara onFoto={registrar} /> : <button className="boton boton-grande" onClick={() => registrar(null)}>Soy yo, registrar sin foto</button>}
          <button className="boton-secundario" onClick={reiniciar}>No soy yo</button>
        </section>
      )}

      {paso === 'enviando' && <section className="kiosco-centro"><h1>Registrando…</h1></section>}

      {paso === 'listo' && resultado?.sinConexion && (
        <section className="kiosco-centro kiosco-listo">
          <div className="palomita" aria-hidden>✓</div>
          <h1>{TIPOS[resultado.tipo]} guardada en la tablet</h1>
          <p className="kiosco-hora">{hora(resultado.hora)}</p>
          <p>Hora de la tablet. Se enviará sola cuando vuelva la conexión; la verás en tu resumen semanal.</p>
        </section>
      )}

      {paso === 'listo' && resultado && !resultado.sinConexion && (
        <section className="kiosco-centro kiosco-listo">
          <div className="palomita" aria-hidden>✓</div>
          <h1>{TIPOS[resultado.tipo]} registrada</h1>
          <p className="kiosco-hora">{hora(resultado.hora)}</p>
          <p>{resultado.empleado.nombre}</p>
          {resultado.retardo_min && <p className="kiosco-aviso">Entrada con retardo de {minutosTexto(resultado.retardo_min)}.</p>}
          {resultado.pendientes?.length > 0 && (
            <div className="kiosco-por-firmar">
              <p><strong>{textoPendiente(resultado.pendientes)}</strong></p>
              <p className="tenue">Tu registro ya quedó guardado.</p>
              <div className="acciones">
                <button className="boton boton-grande" onClick={() => abrirFirma(pin)}>Revisar y firmar</button>
                <button className="boton-secundario boton-grande" onClick={async () => { try { await kiosco.posponer(pin); } catch { /* sigue pendiente */ } reiniciar(); }}>Más tarde</button>
              </div>
            </div>
          )}
          <button className="boton-secundario" onClick={() => setPaso('revision')}>¿La hora no es correcta? Pedir revisión</button>
        </section>
      )}

      {paso === 'firma' && firma && <KioscoFirma pin={pin} empleado={empleado} pendientes={firma} alSalir={reiniciar} />}

      {paso === 'revision' && resultado && (
        <Revision resultado={resultado} pin={pin} onCancelar={reiniciar} onEnviada={() => setPaso('revision_enviada')} />
      )}

      {paso === 'revision_enviada' && (
        <section className="kiosco-centro kiosco-listo">
          <div className="palomita" aria-hidden>✓</div>
          <h1>Revisión enviada a RH</h1>
          <p>Tu registro de las {hora(resultado.hora)} se conserva. Si RH aprueba la revisión, se corrige; lo verás en tu resumen semanal.</p>
        </section>
      )}
    </main>
  );
}

/** El trabajador pide que RH revise la hora de la checada que acaba de hacer. */
function Revision({ resultado, pin, onCancelar, onEnviada }) {
  const [horaReal, setHoraReal] = useState(() => horaInput(resultado.hora));
  const [motivo, setMotivo] = useState(MOTIVOS_REVISION[0]);
  const [otro, setOtro] = useState('');
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  // Si nadie termina la revisión, el kiosco vuelve al inicio.
  useEffect(() => { const t = setTimeout(onCancelar, 90_000); return () => clearTimeout(t); }, [onCancelar]);

  async function enviar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try {
      await kiosco.correccion({ pin, reemplaza: resultado.id, hora_local: horaReal, motivo: motivo === 'otro' ? otro : motivo });
      onEnviada();
    } catch (err) { setError(err.message); setOcupado(false); }
  }

  return (
    <section className="kiosco-centro">
      <p className="sobretitulo">{TIPOS[resultado.tipo]} · {resultado.empleado.nombre}</p>
      <h1>Pedir revisión</h1>
      <p>Se registró a las <strong>{hora(resultado.hora)}</strong>. RH revisará tu solicitud; el registro original no se borra.</p>
      <form className="formulario kiosco-revision" onSubmit={enviar}>
        <label>¿A qué hora llegaste realmente?
          <input type="time" required value={horaReal} onChange={(e) => setHoraReal(e.target.value)} />
        </label>
        <fieldset className="chips-motivo">
          <legend>¿Qué pasó?</legend>
          {[...MOTIVOS_REVISION, 'otro'].map((m) => (
            <label key={m} className={motivo === m ? 'activo' : ''}>
              <input type="radio" name="motivo" checked={motivo === m} onChange={() => setMotivo(m)} /> {m === 'otro' ? 'Otro motivo' : m}
            </label>
          ))}
        </fieldset>
        {motivo === 'otro' && <input required value={otro} onChange={(e) => setOtro(e.target.value)} placeholder="Cuéntanos qué pasó" maxLength={300} autoFocus />}
        {error && <p className="kiosco-error">{error}</p>}
        <div className="acciones">
          <button className="boton boton-grande" disabled={ocupado}>{ocupado ? 'Enviando…' : 'Enviar a RH'}</button>
          <button type="button" className="boton-secundario boton-grande" onClick={onCancelar}>Cancelar</button>
        </div>
      </form>
    </section>
  );
}

/** Cámara frontal con óvalo guía y cuenta regresiva 3-2-1; toma la foto sola. */
export function Camara({ onFoto }) {
  const video = useRef(null);
  const [cuenta, setCuenta] = useState(null);
  const [sinCamara, setSinCamara] = useState(false);
  const enviado = useRef(false);
  const alTomar = useRef(onFoto);
  alTomar.current = onFoto;

  useEffect(() => {
    let flujo;
    let cancelado = false;
    let intervalo;

    const empezarCuenta = () => {
      let n = 3;
      setCuenta(n);
      intervalo = setInterval(() => {
        n -= 1;
        if (n > 0) return setCuenta(n);
        clearInterval(intervalo);
        setCuenta(0);
        if (enviado.current) return;
        enviado.current = true;
        alTomar.current(capturar(video.current));
      }, 1000);
    };

    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 }, audio: false })
      .then((s) => {
        if (cancelado) { s.getTracks().forEach((t) => t.stop()); return; }
        flujo = s;
        video.current.srcObject = s;
        video.current.onloadeddata = empezarCuenta;
      })
      .catch(() => { if (!cancelado) { setSinCamara(true); empezarCuenta(); } });
    if (!navigator.mediaDevices) { setSinCamara(true); empezarCuenta(); }

    return () => {
      cancelado = true;
      clearInterval(intervalo);
      flujo?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="camara">
      <video ref={video} autoPlay playsInline muted />
      <div className="camara-ovalo" />
      {sinCamara && <p className="camara-sin">Cámara no disponible: el registro quedará marcado “sin foto”.</p>}
      {cuenta > 0 && <div className="camara-cuenta">{cuenta}</div>}
    </div>
  );
}

function capturar(video) {
  if (!video?.videoWidth) return null;
  const lienzo = document.createElement('canvas');
  lienzo.width = 480;
  lienzo.height = Math.round((480 * video.videoHeight) / video.videoWidth);
  lienzo.getContext('2d').drawImage(video, 0, 0, lienzo.width, lienzo.height);
  return lienzo.toDataURL('image/jpeg', 0.8);
}
