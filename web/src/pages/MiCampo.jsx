// Mi checador · Campo: jornada con selfie y ubicación, visitas y puntos de rondín. Funciona sin señal.
import { useCallback, useEffect, useRef, useState } from 'react';
import { confirmarOtraJornada, confirmarPausa, fechaHora, hora, minutosTexto, TIPOS } from '../api.js';
import { descartar, encolar, enviarPendientes, listar, ubicacionAhora } from '../cola.js';
import { Camara } from './Kiosco.jsx';

export const SIGUIENTES = {
  null: ['entrada'], entrada: ['salida_comida', 'salida'], salida_comida: ['regreso_comida', 'salida'],
  regreso_comida: ['salida_comida', 'salida'], salida: ['entrada'],
};
const BOTON = { entrada: 'Iniciar jornada', salida_comida: 'Pausa para comer', regreso_comida: 'Regresar de la pausa', salida: 'Terminar jornada' };
const AVISO = {
  fuera_de_zona: 'lejos del sitio esperado', sin_ubicacion: 'sin ubicación', sin_foto: 'sin selfie', gps_impreciso: 'ubicación poco precisa',
  secuencia_irregular: 'fuera de secuencia', sin_conexion: 'enviado sin conexión', fuera_de_jornada: 'fuera de tu jornada',
  hora_dispositivo_no_cuadra: 'el reloj de tu teléfono no coincide',
};
const puntoDeUrl = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('punto');

/** Cola del teléfono: lo pendiente de este trabajador y su envío automático. */
export function useCola(empleadoId, { alEnviar, alTerminarSesion }) {
  const [cola, setCola] = useState([]);
  const refs = useRef({});
  refs.current = { alEnviar, alTerminarSesion };

  const enviar = useCallback(async () => {
    const r = await enviarPendientes(empleadoId);
    setCola(await listar(empleadoId));
    if (r.sinSesion) refs.current.alTerminarSesion();
    else if (r.respuestas.size) await refs.current.alEnviar();
    return r.respuestas;
  }, [empleadoId]);
  const recargar = useCallback(async () => setCola(await listar(empleadoId)), [empleadoId]);

  useEffect(() => {
    if (!empleadoId) return undefined;
    const intento = () => { enviar().catch(() => {}); };
    intento();
    const t = setInterval(intento, 30_000);
    addEventListener('online', intento);
    document.addEventListener('visibilitychange', intento);
    return () => { clearInterval(t); removeEventListener('online', intento); document.removeEventListener('visibilitychange', intento); };
  }, [empleadoId, enviar]);

  return { cola, enviar, recargar };
}

export default function MiCampo({ d, ultima, permitidos, cola, enviar, recargar }) {
  const [captura, setCaptura] = useState(null); // { tipo, gps: Promise }
  const [ocupado, setOcupado] = useState(null);
  const [mensaje, setMensaje] = useState(null);
  const [error, setError] = useState(null);
  const [punto, setPunto] = useState(puntoDeUrl);
  const [visita, setVisita] = useState({ sitio_id: '', lugar: '', nota: '' });

  useEffect(() => {
    const cambio = () => { const p = puntoDeUrl(); if (p) setPunto(p); };
    addEventListener('hashchange', cambio);
    return () => removeEventListener('hashchange', cambio);
  }, []);

  const conConvenio = d.campo.convenio_firmado;

  async function registrar(ruta, cuerpo, titulo) {
    setOcupado('Registrando…'); setError(null); setMensaje(null);
    let item;
    try {
      item = await encolar(d.empleado.id, ruta, cuerpo);
    } catch {
      setOcupado(null);
      setError('NO quedó registrado: el teléfono no permitió guardarlo. Libera espacio, no uses ventana privada e inténtalo otra vez.');
      return false;
    }
    await recargar();
    let r;
    try { r = (await enviar()).get(item.id_cliente); } catch { /* queda en el teléfono */ }
    setOcupado(null);
    if (r) {
      const notas = (r.banderas ?? []).filter((b) => AVISO[b]).map((b) => AVISO[b]);
      setMensaje(`✓ ${titulo} a las ${hora(r.hora)}${r.retardo_min ? ` · retardo de ${minutosTexto(r.retardo_min)}` : ''}${notas.length ? ` · RH verá: ${notas.join(', ')}` : ''}`);
    } else {
      const guardado = (await listar(d.empleado.id)).find((x) => x.id_cliente === item.id_cliente);
      if (guardado?.error) setError(`No se aceptó: ${guardado.error}`);
      else setMensaje(`✓ ${titulo} a las ${hora(item.hora_dispositivo)}, guardado en tu teléfono. Se enviará cuando abras Mi checador con señal.`);
    }
    return true;
  }

  function empezar(tipo) {
    if (tipo === 'salida' && !confirm('¿Terminar tu jornada?')) return;
    if (tipo === 'entrada' && !confirmarOtraJornada(ultima)) return;
    if (tipo === 'salida_comida' && !confirmarPausa()) return;
    // En la comida no se pide selfie ni ubicación: es su tiempo libre.
    if (!conConvenio || tipo === 'salida_comida' || tipo === 'regreso_comida') { registrar('checar', { tipo }, `${TIPOS[tipo]} registrada`); return; }
    setError(null); setMensaje(null);
    setCaptura({ tipo, gps: ubicacionAhora() });
  }

  async function conFoto(foto) {
    const { tipo, gps } = captura;
    setCaptura(null);
    setOcupado('Obteniendo tu ubicación…');
    await registrar('checar', { tipo, foto, gps: await gps }, `${TIPOS[tipo]} registrada`);
  }

  async function registrarVisita(cuerpo, titulo) {
    setOcupado('Obteniendo tu ubicación…');
    const gps = conConvenio ? await ubicacionAhora() : null;
    return registrar('visita', { ...cuerpo, gps }, titulo);
  }

  // Visita en curso según el servidor, o según lo último guardado sin enviar.
  const ultimaEnCola = cola.filter((x) => !x.error && x.ruta === 'visita' && x.cuerpo.accion !== 'punto').at(-1);
  const nombreSitio = (id) => d.campo.sitios.find((s) => s.id === id)?.nombre;
  const abierta = ultimaEnCola
    ? (ultimaEnCola.cuerpo.accion === 'llegada'
      ? { sitio_id: ultimaEnCola.cuerpo.sitio_id, lugar: ultimaEnCola.cuerpo.lugar ?? nombreSitio(ultimaEnCola.cuerpo.sitio_id) } : null)
    : d.campo.visita;

  async function llegar(e) {
    e.preventDefault();
    const otro = visita.sitio_id === 'otro';
    const cuerpo = { accion: 'llegada', nota: visita.nota, ...(otro ? { lugar: visita.lugar } : { sitio_id: Number(visita.sitio_id) }) };
    if (await registrarVisita(cuerpo, 'Llegada registrada')) setVisita({ sitio_id: '', lugar: '', nota: '' });
  }

  async function registrarPunto() {
    if (!await registrarVisita({ accion: 'punto', punto }, 'Punto de rondín registrado')) return;
    setPunto(null);
    history.replaceState(null, '', `${location.pathname}#/mi`);
  }

  if (captura) {
    return (
      <section className="tarjeta mi-captura">
        <strong>{TIPOS[captura.tipo]}</strong>
        <p className="tenue">Mira a la cámara. También se toma tu ubicación, solo en este momento.</p>
        <Camara onFoto={conFoto} />
        <button className="boton-secundario" onClick={() => setCaptura(null)}>Cancelar</button>
      </section>
    );
  }

  return (
    <>
      {mensaje && <div className="aviso" role="status">{mensaje}</div>}
      {error && <p className="error" role="alert">{error}</p>}
      {ocupado && <p className="nota-alerta" role="status">{ocupado}</p>}
      {d.campo.sin_evidencia ? <p className="tenue">Se registra tu hora sin selfie ni ubicación.</p> : !conConvenio && <p className="nota-alerta">Aún no firmas el convenio de campo: se registra tu hora, pero no tu selfie ni tu ubicación. Pide a RH que te lo envíe.</p>}

      {punto && (
        <section className="tarjeta mi-estado mi-trabajando">
          <strong>Punto de rondín</strong>
          <span className="tenue">Escaneaste un código. Regístralo para dejar constancia de tu paso.</span>
          <div className="acciones">
            <button className="boton" disabled={Boolean(ocupado)} onClick={registrarPunto}>Registrar mi paso</button>
            <button className="boton-secundario" onClick={() => { setPunto(null); history.replaceState(null, '', `${location.pathname}#/mi`); }}>Cancelar</button>
          </div>
        </section>
      )}

      <section className="mi-acciones">
        {permitidos.map((t) => (
          <button key={t} disabled={Boolean(ocupado)} onClick={() => empezar(t)}
            className={`${t === 'salida_comida' ? 'boton-secundario' : 'boton'} boton-grande ${t === 'salida' ? 'boton-terminar' : ''}`}>{BOTON[t]}</button>
        ))}
        {conConvenio && <small className="tenue">Al iniciar y terminar se toma una selfie y tu ubicación, solo en ese momento. En la comida, no. Termina tu jornada antes de irte a casa.</small>}
      </section>

      <section className="tarjeta">
        <h2>Visitas</h2>
        {abierta ? (
          <>
            <p>Estás en <strong>{abierta.lugar}</strong>.</p>
            <button className="boton" disabled={Boolean(ocupado)}
              onClick={() => registrarVisita({ accion: 'salida', ...(abierta.sitio_id ? { sitio_id: abierta.sitio_id } : { lugar: abierta.lugar }) }, 'Salida de la visita registrada')}>
              Terminé esta visita
            </button>
          </>
        ) : (
          <form className="formulario" onSubmit={llegar}>
            <label>¿A dónde llegaste?
              <select required value={visita.sitio_id} onChange={(e) => setVisita({ ...visita, sitio_id: e.target.value })}>
                <option value="">Elige</option>
                {d.campo.sitios.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                <option value="otro">Otro lugar o cliente</option>
              </select>
            </label>
            {visita.sitio_id === 'otro' && <label>Cliente o lugar<input required maxLength={120} value={visita.lugar} onChange={(e) => setVisita({ ...visita, lugar: e.target.value })} /></label>}
            <label>Nota (opcional)<input maxLength={300} value={visita.nota} onChange={(e) => setVisita({ ...visita, nota: e.target.value })} placeholder="Entrega, servicio, cobro…" /></label>
            <button className="boton-secundario" disabled={Boolean(ocupado)}>Registrar llegada</button>
          </form>
        )}
      </section>

      {cola.length > 0 && (
        <section className="tarjeta">
          <h2>Guardados en este teléfono</h2>
          <p className="tenue">No cierres sesión ni borres los datos del navegador hasta que se envíen.</p>
          <ul className="registros">
            {cola.map((x) => (
              <li key={x.id_cliente}>
                <span>{fechaHora(x.hora_dispositivo)}</span>
                <span>{x.ruta === 'checar' ? TIPOS[x.cuerpo.tipo] : { llegada: 'Llegada a visita', salida: 'Salida de visita', punto: 'Punto de rondín' }[x.cuerpo.accion]}</span>
                {x.error ? (
                  <>
                    <span className="texto-critico">No se aceptó: {x.error}</span>
                    <button className="enlace" onClick={async () => { if (confirm('¿Quitarlo del teléfono? Anota la hora y avisa a RH antes.')) { await descartar(x.id_cliente); recargar(); } }}>Quitar</button>
                  </>
                ) : <span className="texto-alerta">Por enviar</span>}
              </li>
            ))}
          </ul>
          <button className="enlace" onClick={() => enviar().catch(() => {})}>Enviar ahora</button>
        </section>
      )}
    </>
  );
}
