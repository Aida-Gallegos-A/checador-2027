// "Mi checador": el trabajador registra desde su celular o computadora cuando no está en la oficina.
// Se vincula una vez escaneando el QR que le muestra RH. Se guarda IP y dispositivo, nunca su ubicación.
// También es donde firma su semana y su convenio (con su NIP) y recibe avisos.
import { useCallback, useEffect, useRef, useState } from 'react';
import Marca from '../components/Marca.jsx';
import { AvisoEmpresa } from './Privacidad.jsx';
import {
  confirmarOtraJornada, confirmarPausa, ErrorApi, fechaCorta, h, hora, horaInput, LUGARES, minutosTexto, MOTIVO_PERMISO, MOTIVOS_REVISION, sumarDias, TIPOS, tokens, yo,
} from '../api.js';
import { listar } from '../cola.js';
import MiCampo, { SIGUIENTES, useCola } from './MiCampo.jsx';
import { esIos, instalada, Instalar, Notificaciones, PorFirmar } from './MiApp.jsx';
import EscanearQr from '../components/EscanearQr.jsx';

// Último estado conocido (solo campo), para poder registrar sin señal aunque se cierre la app.
const COPIA = 'checador.estado_campo';
const leerCopia = () => { try { return JSON.parse(localStorage.getItem(COPIA)); } catch { return null; } };
const guardarCopia = (d) => { try { if (d?.campo) localStorage.setItem(COPIA, JSON.stringify(d)); else localStorage.removeItem(COPIA); } catch { /* sin almacenamiento */ } };

const AVISOS = {
  jornada_abierta: 'Tu jornada sigue abierta. Si ya terminaste, regístralo; si olvidaste hacerlo a tiempo, pide revisión en "Mis registros".',
  sin_comida: 'No has registrado tu comida. Si ya comiste, pide agregarla en "Mis registros".',
  comida_corta: 'Tu comida registrada dura menos de 30 minutos. Si no es correcto, pide revisión en "Mis registros".',
};
const ESTADO_REVISION = { pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada' };

/** Registros de los últimos 7 días: pedir revisión de una hora o agregar uno que faltó. Nada se borra. */
function MisRegistros({ version }) {
  const [abierto, setAbierto] = useState(false);
  const [d, setD] = useState(null);
  const [form, setForm] = useState(null); // { reemplaza?, tipo, fecha, hora_local, motivo, otro }
  const [aviso, setAviso] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(() => yo.registros().then(setD).catch((e) => setError(e.message)), []);
  useEffect(() => { if (abierto) cargar(); }, [abierto, version, cargar]);

  const conPermiso = !!(form?.reemplaza && form.tipo === 'entrada' && form.motivo === MOTIVO_PERMISO);

  async function enviar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try {
      await yo.correccion({
        // Con permiso la hora no se cambia: RH solo justifica el retardo.
        reemplaza: form.reemplaza ?? null, tipo: form.tipo, fecha: form.fecha, hora_local: conPermiso ? form.hora_original : form.hora_local,
        motivo: form.motivo === 'otro' ? form.otro : form.motivo,
      });
      setForm(null);
      setAviso('Listo: RH revisará tu solicitud. Tu registro original se conserva hasta que decida.');
      await cargar();
    } catch (err) { setError(err.message); }
    setOcupado(false);
  }

  if (!abierto) {
    return <button className="boton-secundario mi-registros-abrir" onClick={() => setAbierto(true)}>Mis registros y revisiones</button>;
  }
  if (!d) return <section className="tarjeta"><p className="tenue">{error ?? 'Cargando…'}</p></section>;

  const dias = Array.from({ length: d.dias }, (_, i) => sumarDias(d.hoy, -i));
  const porDia = Object.fromEntries(dias.map((f) => [f, d.registros.filter((r) => r.fecha === f)]));

  return (
    <section className="tarjeta mi-registros">
      <div className="acciones acciones-entre">
        <h2>Mis registros</h2>
        <button className="enlace" onClick={() => { setAbierto(false); setForm(null); }}>Cerrar</button>
      </div>
      <p className="tenue">¿Una hora quedó mal o te faltó checar? Pide revisión; RH la aprueba o la rechaza y nada se borra.</p>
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
            <span>{TIPOS[r.tipo]}{r.lugar && r.lugar !== 'oficina' ? ` · ${LUGARES[r.lugar] ?? r.lugar}` : ''}</span>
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
                <span className="tenue">{fechaCorta(new Date(r.hora_propuesta).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }))} · “{r.motivo}”</span>
                <span className={`estado estado-${r.estado === 'aprobada' || r.justificada ? 'firmada' : r.estado === 'rechazada' ? 'objetada' : 'pendiente'}`}>{r.justificada ? 'Permiso registrado' : ESTADO_REVISION[r.estado]}</span>
                {r.justificada && <span className="tenue">Tu hora real se conserva y el retardo no cuenta como incidencia.</span>}
                {r.comentario && <span className="tenue">RH: “{r.comentario}”</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const qrDeUrl = () => /[?&]vincular=([A-Za-z0-9_-]{20,40})/.exec(location.hash)?.[1] ?? null;

export default function MiChecador() {
  const [vinculado, setVinculado] = useState(() => Boolean(tokens.dispositivo()));
  const [qr] = useState(qrDeUrl);
  const [vinculando, setVinculando] = useState(Boolean(qr));
  const [errorQr, setErrorQr] = useState(null);

  // Abrió el enlace del QR de RH: se vincula este celular (si había otro, ese se desvincula).
  useEffect(() => {
    if (!qr) return;
    history.replaceState(null, '', `${location.pathname}#/mi`);
    yo.vincular(qr)
      .then((r) => { tokens.setDispositivo(r.token); setVinculado(true); })
      .catch((e) => setErrorQr(e.message))
      .finally(() => setVinculando(false));
  }, [qr]);

  if (vinculando) return <main className="inicio mi"><Marca grande /><p>Vinculando tu celular…</p></main>;
  if (errorQr && !vinculado) return <Activar error={errorQr} onListo={(token) => { tokens.setDispositivo(token); setVinculado(true); }} />;
  return vinculado
    ? <Checador onDesvincular={() => { tokens.setDispositivo(''); setVinculado(false); }} />
    : <Activar onListo={(token) => { tokens.setDispositivo(token); setVinculado(true); }} />;
}

function Activar({ onListo, error: errorInicial = null }) {
  const [paso, setPaso] = useState('qr');
  const [escaneando, setEscaneando] = useState(false);
  // Escaneado dentro de la app: se vincula aquí mismo (en iPhone, la app de inicio no comparte datos con Safari).
  const conQr = useCallback(async (token) => {
    setEscaneando(false); setError(null); setOcupado(true);
    try { onListo((await yo.vincular(token)).token); } catch (err) { setError(err.message); }
    setOcupado(false);
  }, [onListo]);
  const [conWhatsapp, setConWhatsapp] = useState(false);
  useEffect(() => { yo.opciones().then((o) => setConWhatsapp(o.whatsapp)).catch(() => {}); }, []);
  const [telefono, setTelefono] = useState('');
  const [codigo, setCodigo] = useState('');
  const [demo, setDemo] = useState(null);
  const [avisoDemo, setAvisoDemo] = useState(null);
  const [error, setError] = useState(errorInicial);
  const [ocupado, setOcupado] = useState(false);

  const intentar = (fn) => async (e) => {
    e.preventDefault();
    setError(null); setOcupado(true);
    try { await fn(); } catch (err) { setError(err.message); }
    setOcupado(false);
  };

  return (
    <main className="inicio mi">
      <Marca grande />
      <p className="sobretitulo">Mi checador</p>
      {paso === 'qr' ? (
        <section className="formulario">
          <h1>Activa Mi checador</h1>
          {error && <p className="error">{error}</p>}
          {escaneando ? <EscanearQr onToken={conQr} onCancelar={() => setEscaneando(false)} /> : (
            <>
              <ol className="pasos-qr">
                <li>Pide a Recursos Humanos que te muestre tu <strong>código QR</strong> en su pantalla.</li>
                <li>Toca <strong>Escanear el QR</strong> y apunta la cámara al código.</li>
                <li>Listo: queda vinculado aquí. Verás lo que tienes por firmar y, si trabajas a distancia, registrarás tu jornada.</li>
              </ol>
              <button type="button" className="boton" disabled={ocupado} onClick={() => setEscaneando(true)}>{ocupado ? 'Vinculando…' : 'Escanear el QR'}</button>
              {esIos() && !instalada() && (
                <p className="nota-alerta">¿Tienes iPhone y quieres Codiwork en tu pantalla de inicio? Agrégalo primero (Compartir → Agregar a pantalla de inicio),
                  ábrelo desde el ícono y escanea el QR ahí. Si lo vinculas aquí en Safari, el ícono no lo sabrá y te lo volverá a pedir.</p>
              )}
            </>
          )}
          <p className="tenue">El código sirve una sola vez y vence en 10 minutos. Si ya tenías otro celular vinculado, ese deja de funcionar.</p>
          {conWhatsapp && <button type="button" className="enlace" onClick={() => setPaso('telefono')}>Activar con un código</button>}
          <p className="aviso-corto">Tu empresa es responsable de tus datos de jornada; verás su aviso al entrar. Sobre Codiwork: <a href="#/privacidad" target="_blank" rel="noreferrer">aviso de privacidad</a>.</p>
        </section>
      ) : paso === 'telefono' ? (
        <form className="formulario" onSubmit={intentar(async () => {
          const r = await yo.solicitar(telefono);
          if (r.demo_aviso) { setAvisoDemo(r.demo_aviso); return; }
          setAvisoDemo(null);
          setDemo(r.codigo_demo ?? null);
          setPaso('codigo');
        })}>
          <h1>Activa tu checador</h1>
          <p className="tenue">Para registrar tu jornada cuando trabajas fuera de la oficina. Solo lo haces una vez en este dispositivo.</p>
          <label>Tu celular
            <input inputMode="tel" autoComplete="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} placeholder="55 1234 5678" autoFocus required />
          </label>
          {avisoDemo && <p className="nota-alerta">{avisoDemo}</p>}
          {error && <p className="error">{error}</p>}
          <button className="boton" disabled={ocupado}>Enviarme un código</button>
          <p className="aviso-corto">Tu celular se usa para verificar que trabajas en una empresa que usa Codiwork y vincular este dispositivo. Tu empresa es responsable de tus datos de jornada; verás su aviso al entrar. Sobre Codiwork: <a href="#/privacidad" target="_blank" rel="noreferrer">aviso de privacidad</a>.</p>
        </form>
      ) : (
        <form className="formulario" onSubmit={intentar(async () => onListo((await yo.confirmar(telefono, codigo)).token))}>
          <h1>Escribe tu código</h1>
          <p className="tenue">Si tu número está registrado en tu empresa, te llegó un código. Vence en 10 minutos.</p>
          {demo && <p className="nota-alerta">Modo demo: el código es <strong>{demo}</strong></p>}
          <input className="codigo" inputMode="numeric" maxLength={6} value={codigo} autoFocus aria-label="Código de 6 dígitos"
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} />
          {error && <p className="error">{error}</p>}
          <button className="boton" disabled={codigo.length !== 6 || ocupado}>Activar</button>
          <button type="button" className="enlace" onClick={() => { setPaso('telefono'); setCodigo(''); setError(null); }}>Cambiar número o pedir otro código</button>
        </form>
      )}
    </main>
  );
}

function Checador({ onDesvincular }) {
  const [d, setD] = useState(null);
  const [desfase, setDesfase] = useState(0);
  const [sinSenal, setSinSenal] = useState(false);
  const [ahora, setAhora] = useState(Date.now());
  const [lugar, setLugar] = useState('casa');
  const [confirmacion, setConfirmacion] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [firmando, setFirmando] = useState(false);
  const alDesvincular = useRef(onDesvincular);
  alDesvincular.current = onDesvincular;

  const cargar = useCallback(async () => {
    try {
      const r = await yo.estado();
      setD(r);
      setSinSenal(false);
      setError(null);
      guardarCopia(r);
      setDesfase(new Date(r.hora_servidor).getTime() - Date.now());
    } catch (e) {
      if (e instanceof ErrorApi && e.status === 401) alDesvincular.current();
      else if (!(e instanceof ErrorApi) && leerCopia()) { setD((x) => x ?? leerCopia()); setSinSenal(true); }
      else setError(e instanceof ErrorApi ? e.message : 'Sin conexión. Inténtalo cuando tengas señal.');
    }
  }, []);

  const { cola, enviar, recargar } = useCola(d?.campo ? d.empleado.id : null, { alEnviar: cargar, alTerminarSesion: () => alDesvincular.current() });

  useEffect(() => {
    cargar();
    const reloj = setInterval(() => setAhora(Date.now()), 1000);
    const refresco = setInterval(cargar, 60_000);
    return () => { clearInterval(reloj); clearInterval(refresco); };
  }, [cargar]);

  useEffect(() => {
    if (!confirmacion) return;
    const t = setTimeout(() => setConfirmacion(null), 4000);
    return () => clearTimeout(t);
  }, [confirmacion]);

  async function checar(tipo) {
    if (tipo === 'salida' && !confirm('¿Terminar tu jornada de hoy?')) return;
    if (tipo === 'entrada' && !confirmarOtraJornada(d.ultima)) return;
    if (tipo === 'salida_comida' && !confirmarPausa()) return;
    setError(null); setOcupado(true);
    try {
      const r = await yo.checar(tipo, tipo === 'entrada' || tipo === 'regreso_comida' ? lugar : undefined);
      setConfirmacion(`${TIPOS[tipo]} registrada a las ${hora(r.hora)}${r.lugar && r.lugar !== 'oficina' ? ` · ${LUGARES[r.lugar]}` : ''}${r.retardo_min ? ` · retardo de ${minutosTexto(r.retardo_min)}` : ''}`);
      await cargar();
    } catch (e) { setError(e.message); }
    setOcupado(false);
  }

  async function desvincular() {
    if (d?.campo && (await listar(d.empleado.id)).length) {
      alert('Hay registros guardados en este teléfono que aún no se envían. Conéctate y espera a que se envíen antes de desvincularlo.');
      return;
    }
    if (!confirm('¿Desvincular este dispositivo? Para volver a usarlo, RH tendrá que mostrarte un código QR nuevo.')) return;
    try { await yo.salir(); } catch { /* si ya no estaba vinculado, igual se limpia */ }
    guardarCopia(null);
    onDesvincular();
  }

  if (!d) return <main className="inicio mi"><p>{error ?? 'Cargando…'}</p></main>;

  // Campo: lo guardado sin enviar también cuenta para saber qué sigue (entrada, pausa, salida).
  const enCola = cola.filter((x) => x.ruta === 'checar' && !x.error).at(-1);
  const ultimaReal = enCola && (!d.ultima || enCola.hora_dispositivo > d.ultima.hora)
    ? { tipo: enCola.cuerpo.tipo, hora: enCola.hora_dispositivo } : null;
  const ultima = ultimaReal ?? d.ultima;
  const estado = ultimaReal
    ? { entrada: 'trabajando', regreso_comida: 'trabajando', salida_comida: 'en_pausa', salida: 'fuera' }[ultimaReal.tipo] : d.estado;
  const permitidos = ultimaReal ? SIGUIENTES[ultimaReal.tipo] : d.permitidos;
  const reloj = ahora + desfase;
  const minutosHoy = d.hoy.minutos_cerrados
    + (estado === 'trabajando' && !ultimaReal && d.ultima ? Math.max(0, (reloj - new Date(d.ultima.hora).getTime()) / 60000) : 0);
  const pct = Math.min(100, (minutosHoy / d.hoy.jornada_diaria_min) * 100);
  const extra = minutosHoy > d.hoy.jornada_diaria_min;
  const hhmm = (m) => `${Math.floor(m / 60)} h ${String(Math.floor(m % 60)).padStart(2, '0')} min`;
  const lugarTexto = d.lugar_actual === 'oficina' ? 'en la oficina' : d.lugar_actual === 'casa' ? 'desde casa' : d.lugar_actual === 'otro' ? 'desde otro lugar' : d.campo ? 'en campo' : '';

  const ESTADO = {
    fuera: { titulo: 'Fuera de turno', detalle: ultima?.tipo === 'salida' ? `Terminaste a las ${hora(ultima.hora)}` : 'Aún no inicias tu jornada' },
    trabajando: { titulo: `Trabajando ${lugarTexto}`, detalle: ultima ? `Desde las ${hora(ultima.hora)}` : '' },
    en_pausa: { titulo: 'En pausa', detalle: ultima ? `Desde las ${hora(ultima.hora)}` : '' },
  }[estado];

  const necesitaLugar = d.permitidos.includes('entrada') || d.permitidos.includes('regreso_comida');

  return (
    <main className="inicio mi">
      <Marca />
      <header className="mi-cabeza">
        <div>
          <p className="sobretitulo">{d.empresa}</p>
          <h1>Hola, {d.empleado.nombre.split(' ')[0]}</h1>
        </div>
        <span className="mi-reloj">{hora(reloj)}</span>
      </header>

      {sinSenal && <p className="nota-alerta">Sin señal. Puedes registrar: se guarda en tu teléfono y se envía al reconectar.</p>}

      {!sinSenal && <PorFirmar onAbierto={setFirmando} />}
      {!firmando && <>

      <section className={`tarjeta mi-estado mi-${estado}`}>
        <strong>{ESTADO.titulo}</strong>
        <span className="tenue">{ESTADO.detalle}</span>
        {!ultimaReal && !sinSenal && (estado !== 'fuera' || d.hoy.minutos_cerrados > 0) ? (
          <>
            <div className="barra-pista mi-barra"><div className={`barra-relleno ${extra ? 'sobre' : pct > 90 ? 'cerca' : ''}`} style={{ width: `${pct}%` }} /></div>
            <span>Hoy: <strong>{hhmm(minutosHoy)}</strong> de {hhmm(d.hoy.jornada_diaria_min)}</span>
            {extra && estado === 'trabajando' && (
              <p className="nota-alerta">Ya cumpliste tu jornada. Si continúas, se registrará como <strong>tiempo extra</strong> y tu supervisor lo verá.</p>
            )}
          </>
        ) : null}
        {!ultimaReal && !sinSenal && (d.avisos ?? []).map((a) => <p key={a} className="nota-alerta">{AVISOS[a]}</p>)}
        {d.hoy.retardo_min && d.hoy.retardo_con_permiso && (
          <p className="tenue">Hoy llegaste {minutosTexto(d.hoy.retardo_min)} tarde con permiso registrado por RH: no cuenta como retardo.</p>
        )}
        {d.hoy.retardo_min && !d.hoy.retardo_con_permiso && (
          <p className="nota-alerta">Hoy tu entrada quedó con <strong>retardo de {minutosTexto(d.hoy.retardo_min)}</strong> (entras a las {d.hoy.hora_entrada}, con {d.hoy.tolerancia_min} min de tolerancia).
            ¿No es correcto? Pide revisión en "Mis registros".</p>
        )}
      </section>

      {confirmacion && <div className="aviso" role="status">✓ {confirmacion}</div>}
      {error && <p className="error">{error}</p>}

      {d.campo ? (
        <MiCampo d={d} ultima={ultima} permitidos={permitidos} cola={cola} enviar={enviar} recargar={recargar} />
      ) : !d.puede_remoto ? (
        <p className="tenue">Tu entrada y salida se registran en la tablet de tu centro de trabajo. Aquí ves tus horas y firmas lo que tengas pendiente.</p>
      ) : (
        <section className="mi-acciones">
          {necesitaLugar && (
            <fieldset className="mi-lugar">
              <legend>¿Desde dónde trabajas{d.permitidos.includes('regreso_comida') ? ' ahora' : ' hoy'}?</legend>
              {[['casa', 'En casa'], ['otro', 'Otro lugar']].map(([k, v]) => (
                <label key={k} className={lugar === k ? 'activo' : ''}>
                  <input type="radio" name="lugar" value={k} checked={lugar === k} onChange={() => setLugar(k)} /> {v}
                </label>
              ))}
              <small className="tenue">Solo guardamos la IP y el tipo de dispositivo, nunca tu ubicación. ¿Estás en la oficina? Checa en el kiosco de la entrada.</small>
            </fieldset>
          )}
          {d.permitidos.includes('entrada') && <button className="boton boton-grande" disabled={ocupado} onClick={() => checar('entrada')}>Iniciar jornada</button>}
          {d.permitidos.includes('regreso_comida') && <button className="boton boton-grande" disabled={ocupado} onClick={() => checar('regreso_comida')}>Regresar de la pausa</button>}
          {d.permitidos.includes('salida_comida') && <button className="boton-secundario boton-grande" disabled={ocupado} onClick={() => checar('salida_comida')}>Pausa para comer</button>}
          {d.permitidos.includes('salida') && <button className="boton boton-grande boton-terminar" disabled={ocupado} onClick={() => checar('salida')}>Terminar jornada</button>}
        </section>
      )}

      <section className="tarjeta mi-semana">
        <div><span className="tenue">Esta semana</span><strong>{h(d.semana.total)}</strong><small>de {d.semana.tope} h</small></div>
        <div><span className="tenue">Extra</span><strong>{h(d.semana.extra)}</strong></div>
        {d.puede_remoto && <div><span className="tenue">A distancia</span><strong>{d.semana.porcentaje_remoto}%</strong><small>del tiempo</small></div>}
      </section>

      <MisRegistros version={d.ultima?.hora} />

      {!sinSenal && <Notificaciones />}
      <Instalar />

      <AvisoEmpresa empresa={`${d.empresa}${d.domicilio ? `, ${d.domicilio},` : ''}`} cargar={yo.aviso}
        resumen={d.campo ? 'Se usan tu nombre, hora, dispositivo e IP y, al iniciar, terminar o registrar visitas, tu selfie o ubicación, para llevar tu jornada.' : 'Se usan tu nombre, hora, dispositivo e IP para llevar tu jornada; nunca la ubicación de tu domicilio.'} />

      <footer className="mi-pie">
        <span className="tenue">{d.empleado.nombre} · {d.dispositivo}</span>
        <button className="enlace" onClick={desvincular}>Desvincular este dispositivo</button>
      </footer>
      </>}
    </main>
  );
}
