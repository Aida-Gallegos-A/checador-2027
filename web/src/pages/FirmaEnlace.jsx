// Enlace de firma con NIP (#/e/<token>): antes del NIP solo se ve la empresa. Luego los mismos pasos que en la app.
import { useEffect, useState } from 'react';
import Marca from '../components/Marca.jsx';
import PasosFirma, { CampoNip, HECHO, soloNum } from '../components/PasosFirma.jsx';
import { enlace } from '../api.js';

const INACTIVIDAD_MS = 5 * 60_000;

export default function FirmaEnlace({ token }) {
  const [info, setInfo] = useState(null);
  const [paso, setPaso] = useState('cargando'); // cargando | invalido | crear | nip | documento | hecho
  const [nip, setNip] = useState('');
  const [nip2, setNip2] = useState('');
  const [clave, setClave] = useState('');
  const [d, setD] = useState(null);
  const [hecho, setHecho] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [toque, setToque] = useState(0);

  useEffect(() => {
    enlace.info(token)
      .then((i) => { setInfo(i); setPaso(i.sin_nip ? 'crear' : 'nip'); if (i.bloqueado) setError(i.bloqueado); })
      .catch((e) => { setInfo({ empresa: e.datos?.empresa }); setError(e.message); setPaso('invalido'); });
  }, [token]);

  // Si se deja abierto sin usar, se ocultan los datos y hay que poner el NIP otra vez.
  useEffect(() => {
    if (paso !== 'documento') return undefined;
    const t = setTimeout(() => { setD(null); setNip(''); setPaso('nip'); setError('Por seguridad se ocultaron tus datos. Escribe tu NIP otra vez.'); }, INACTIVIDAD_MS);
    return () => clearTimeout(t);
  }, [paso, toque]);

  const intentar = (fn) => async (e) => {
    e?.preventDefault();
    setError(null); setOcupado(true);
    try { await fn(); } catch (err) { manejar(err); }
    setOcupado(false);
  };
  function manejar(err) {
    setError(err.message);
    if (err.status === 410) { setD(null); setPaso('invalido'); }
    if (err.status === 409 && err.datos?.sin_nip) setPaso('crear');
  }
  // Errores dentro de los pasos: si el enlace ya no sirve, se sale de ahí.
  const vigilar = (fn) => async (...a) => { try { return await fn(...a); } catch (err) { if (err.status === 410 || err.status === 429) manejar(err); throw err; } };

  const abrir = intentar(async () => { setD(await enlace.abrir(token, nip)); setPaso('documento'); });
  const crear = intentar(async () => {
    if (nip !== nip2) throw new Error('Los dos NIP no coinciden');
    await enlace.crearNip(token, clave, nip);
    setInfo({ ...info, sin_nip: false }); setNip(''); setNip2(''); setClave(''); setPaso('nip');
  });
  const terminar = (h) => { setD(null); setHecho(h); setPaso('hecho'); };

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

  return (
    <main className="inicio inicio-ancho firma-enlace" onPointerDown={() => setToque((n) => n + 1)} onKeyDown={() => setToque((n) => n + 1)}>
      <Marca grande />
      {info?.empresa && <p className="sobretitulo">{info.empresa}</p>}
      {paso !== 'documento' && error && <p className="error" role="alert">{error}</p>}

      {paso === 'cargando' && <p className="tenue">Abriendo…</p>}
      {paso === 'invalido' && <p className="tenue">Si todavía tienes algo por firmar, pide a RH un enlace nuevo o fírmalo en la tablet de tu trabajo o en Mi checador.</p>}

      {paso === 'crear' && (
        <form className="formulario" onSubmit={crear}>
          <h1>Crea tu NIP de firma</h1>
          <p className="tenue">Es un número de 6 dígitos que solo tú conoces; con él firmas desde tu celular. Puedes crearlo en la tablet de tu trabajo
            («Tengo algo por firmar» → «Crear mi NIP de firma»), en Mi checador, o aquí con la clave temporal que te dé RH.</p>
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

      {paso === 'documento' && d && (
        <PasosFirma d={d}
          onFirmar={vigilar(async (n, aceptados) => {
            if (d.tipo === 'semana') { await enlace.confirmar(token, n); terminar('semana'); } else { await enlace.firmarConvenio(token, n, aceptados); terminar('convenio'); }
          })}
          onResponder={vigilar(async (m) => {
            if (d.tipo === 'semana') { await enlace.objetar(token, nip, m); terminar('objetada'); } else { await enlace.dudas(token, nip, m); terminar('dudas'); }
          })} />
      )}
    </main>
  );
}
