// Mi checador como app: lo pendiente por firmar (canal "app"), el NIP de firma, las notificaciones y la ayuda para instalar.
import { useCallback, useEffect, useState } from 'react';
import PasosFirma, { CampoNip, HECHO } from '../components/PasosFirma.jsx';
import { fechaCorta, yo } from '../api.js';

const nombreDe = (p) => (p.tipo === 'convenio' ? 'Tu convenio de registro de jornada' : `Tu semana del ${fechaCorta(p.semana)} al ${fechaCorta(p.domingo)}`);

/** Tarjeta "Por firmar". Cuando abre un documento, ocupa la pantalla (onAbierto avisa para ocultar lo demás). */
export function PorFirmar({ onAbierto }) {
  const [f, setF] = useState(null);
  const [d, setD] = useState(null);
  const [actual, setActual] = useState(null);
  const [hecho, setHecho] = useState(null);
  const [nipForm, setNipForm] = useState(null); // null | { actual, nuevo, otra }
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(() => yo.firmas().then(setF).catch((e) => setError(e.message)), []);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { onAbierto?.(Boolean(d)); }, [d, onAbierto]);

  async function abrir(p) {
    setError(null); setHecho(null);
    try {
      setActual(p);
      setD(p.tipo === 'semana' ? await yo.semana(p.id) : await yo.convenio(p.id));
    } catch (e) { setError(e.message); }
  }
  const cerrar = (h) => { setD(null); setActual(null); setHecho(h); cargar(); window.scrollTo(0, 0); };

  async function guardarNip(e) {
    e.preventDefault();
    if (nipForm.nuevo !== nipForm.otra) { setError('Los dos NIP no coinciden'); return; }
    setOcupado(true); setError(null);
    try {
      await yo.nip(nipForm.actual || undefined, nipForm.nuevo);
      setNipForm(null); setHecho('nip'); cargar();
    } catch (err) { setError(err.message); }
    setOcupado(false);
  }

  if (d) {
    return (
      <section className="mi-firma">
        <PasosFirma d={d} onVolver={() => { setD(null); setActual(null); }}
          onFirmar={async (nip, aceptados) => {
            try {
              if (d.tipo === 'semana') { await yo.confirmarSemana(actual.id, nip); cerrar('semana'); } else { await yo.firmarConvenio(actual.id, nip, aceptados); cerrar('convenio'); }
            } catch (err) { if (err.datos?.sin_nip) { setD(null); setNipForm({ actual: '', nuevo: '', otra: '' }); } throw err; }
          }}
          onResponder={async (m) => {
            if (d.tipo === 'semana') { await yo.objetarSemana(actual.id, m); cerrar('objetada'); } else { await yo.dudasConvenio(actual.id, m); cerrar('dudas'); }
          }} />
      </section>
    );
  }
  if (!f) return error ? <p className="error">{error}</p> : null;

  return (
    <section className={`tarjeta mi-porfirmar${f.pendientes.length ? ' con-pendientes' : ''}`}>
      {hecho && <p className="texto-ok" role="status">✓ {hecho === 'nip' ? 'Tu NIP de firma quedó guardado.' : `${HECHO[hecho][0]}. ${HECHO[hecho][1]}`}</p>}
      {error && <p className="error">{error}</p>}
      {f.pendientes.length > 0 ? (
        <>
          <strong>Tienes por firmar</strong>
          <ul className="mi-pendientes">
            {f.pendientes.map((p) => (
              <li key={`${p.tipo}${p.id}`}><span>{nombreDe(p)}</span><button className="boton" onClick={() => abrir(p)}>Revisar y firmar</button></li>
            ))}
          </ul>
          {!f.tiene_nip && <p className="nota-alerta">Para firmar necesitas tu NIP de firma. Créalo aquí abajo.</p>}
        </>
      ) : <span className="tenue">No tienes nada por firmar.</span>}

      {nipForm ? (
        <form className="formulario" onSubmit={guardarNip}>
          <strong>{f.tiene_nip ? 'Cambiar mi NIP de firma' : 'Crear mi NIP de firma'}</strong>
          <p className="tenue">6 números que solo tú conoces; RH no lo ve. No uses tu fecha de nacimiento ni números seguidos.</p>
          {f.tiene_nip && <CampoNip valor={nipForm.actual} cambiar={(v) => setNipForm({ ...nipForm, actual: v })} etiqueta="Tu NIP actual" />}
          <CampoNip valor={nipForm.nuevo} cambiar={(v) => setNipForm({ ...nipForm, nuevo: v })} etiqueta="NIP nuevo" autoFocus={!f.tiene_nip} />
          <CampoNip valor={nipForm.otra} cambiar={(v) => setNipForm({ ...nipForm, otra: v })} etiqueta="Escríbelo otra vez" autoFocus={false} />
          <div className="acciones">
            <button className="boton boton-grande" disabled={ocupado || nipForm.nuevo.length !== 6 || nipForm.otra.length !== 6 || (f.tiene_nip && nipForm.actual.length !== 6)}>Guardar</button>
            <button type="button" className="boton-secundario boton-grande" onClick={() => { setNipForm(null); setError(null); }}>Cancelar</button>
          </div>
        </form>
      ) : (
        <button className="enlace" onClick={() => { setHecho(null); setNipForm({ actual: '', nuevo: '', otra: '' }); }}>{f.tiene_nip ? 'Cambiar mi NIP de firma' : 'Crear mi NIP de firma'}</button>
      )}
    </section>
  );
}

export const esIos = () => /iPhone|iPad|iPod/i.test(navigator.userAgent);
export const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const llave = (b64) => { const p = '='.repeat((4 - (b64.length % 4)) % 4); const s = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };

/** Notificaciones: solo aparece si el servidor tiene llaves VAPID. En iPhone requiere tener la app instalada. */
export function Notificaciones() {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { yo.push().then(setInfo).catch(() => setInfo(null)); }, []);
  if (!info?.disponible) return null;
  const soporta = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  async function activar() {
    setOcupado(true); setError(null);
    try {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('No diste permiso. Puedes activarlo en los ajustes del navegador, en Notificaciones.');
      const reg = await navigator.serviceWorker.ready;
      const sus = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: llave(info.clave) });
      await yo.suscribir(sus.toJSON());
      setInfo({ ...info, activas: true });
    } catch (e) { setError(e.message); }
    setOcupado(false);
  }
  async function apagar() {
    try { const reg = await navigator.serviceWorker.ready; await (await reg.pushManager.getSubscription())?.unsubscribe(); } catch { /* igual se quita del servidor */ }
    await yo.desuscribir().catch(() => {});
    setInfo({ ...info, activas: false });
  }

  return (
    <section className="tarjeta mi-notificaciones">
      {info.activas ? (
        <><span>🔔 Avisos activados: te avisamos cuando tengas algo por firmar o RH te mande un recordatorio.</span><button className="enlace" onClick={apagar}>Desactivar</button></>
      ) : !soporta || (esIos() && !instalada()) ? (
        <span className="tenue">Para recibir avisos {esIos() ? 'en iPhone, primero instala Codiwork en tu pantalla de inicio (ver abajo) y ábrelo desde ahí' : 'usa Chrome o Edge en tu celular'}.</span>
      ) : (
        <><span>Recibe un aviso cuando tengas algo por firmar o RH te recuerde comer o checar.</span><button className="boton" disabled={ocupado} onClick={activar}>Activar avisos</button></>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

/** Ayuda para instalar: botón en Android/Chrome; pasos en iPhone. No aparece si ya está instalada. */
export function Instalar() {
  const [evento, setEvento] = useState(() => window.__codiworkInstalar ?? null);
  const [listo, setListo] = useState(instalada());
  useEffect(() => {
    const tomar = () => setEvento(window.__codiworkInstalar ?? null);
    addEventListener('codiwork-instalable', tomar);
    const ya = () => setListo(true);
    addEventListener('appinstalled', ya);
    return () => { removeEventListener('codiwork-instalable', tomar); removeEventListener('appinstalled', ya); };
  }, []);
  if (listo) return null;
  if (evento) {
    return (
      <section className="tarjeta mi-instalar">
        <span>Instala Codiwork en tu celular para abrirlo como una app.</span>
        <button className="boton" onClick={async () => { evento.prompt(); const r = await evento.userChoice; if (r.outcome === 'accepted') setListo(true); }}>Instalar</button>
      </section>
    );
  }
  if (esIos()) {
    return (
      <section className="tarjeta mi-instalar">
        <strong>Instala Codiwork en tu iPhone</strong>
        <ol>
          <li>Abre esta página en <strong>Safari</strong>.</li>
          <li>Toca <strong>Compartir</strong> (el cuadro con la flecha hacia arriba).</li>
          <li>Elige <strong>Agregar a pantalla de inicio</strong> y luego <strong>Agregar</strong>.</li>
          <li>Abre Codiwork desde el ícono: en iPhone te pedirá vincularte otra vez. Pide a RH un QR nuevo y toca <strong>Escanear el QR</strong> dentro de la app.</li>
        </ol>
      </section>
    );
  }
  return null;
}
