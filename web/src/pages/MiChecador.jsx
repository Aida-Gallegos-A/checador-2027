// "Mi checador": el trabajador registra desde su celular o computadora cuando no está en la oficina.
// Se vincula una vez con su celular y un código por WhatsApp. Se guarda IP y dispositivo, nunca su ubicación.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ErrorApi, fechaCorta, h, hora, horaInput, LUGARES, minutosTexto, MOTIVOS_REVISION, sumarDias, TIPOS, tokens, yo,
} from '../api.js';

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

  async function enviar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try {
      await yo.correccion({
        reemplaza: form.reemplaza ?? null, tipo: form.tipo, fecha: form.fecha, hora_local: form.hora_local,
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
          <label>Hora correcta<input type="time" required value={form.hora_local} onChange={(e) => setForm({ ...form, hora_local: e.target.value })} /></label>
          <label>¿Qué pasó?
            <select value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })}>
              {MOTIVOS_REVISION.map((m) => <option key={m} value={m}>{m}</option>)}
              <option value="otro">Otro motivo</option>
            </select>
          </label>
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
                reemplaza: r.id, tipo: r.tipo, fecha: f, hora_local: horaInput(r.hora), motivo: MOTIVOS_REVISION[0], otro: '',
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
                <span className={`estado estado-${r.estado === 'aprobada' ? 'firmada' : r.estado === 'rechazada' ? 'objetada' : 'pendiente'}`}>{ESTADO_REVISION[r.estado]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export default function MiChecador() {
  const [vinculado, setVinculado] = useState(() => Boolean(tokens.dispositivo()));
  return vinculado
    ? <Checador onDesvincular={() => { tokens.setDispositivo(''); setVinculado(false); }} />
    : <Activar onListo={(token) => { tokens.setDispositivo(token); setVinculado(true); }} />;
}

function Activar({ onListo }) {
  const [paso, setPaso] = useState('telefono');
  const [telefono, setTelefono] = useState('');
  const [codigo, setCodigo] = useState('');
  const [demo, setDemo] = useState(null);
  const [avisoDemo, setAvisoDemo] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  const intentar = (fn) => async (e) => {
    e.preventDefault();
    setError(null); setOcupado(true);
    try { await fn(); } catch (err) { setError(err.message); }
    setOcupado(false);
  };

  return (
    <main className="inicio mi">
      <p className="sobretitulo">Mi checador</p>
      {paso === 'telefono' ? (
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
          <button className="boton" disabled={ocupado}>Enviarme un código por WhatsApp</button>
        </form>
      ) : (
        <form className="formulario" onSubmit={intentar(async () => onListo((await yo.confirmar(telefono, codigo)).token))}>
          <h1>Escribe tu código</h1>
          <p className="tenue">Si tu número está registrado en tu empresa, te llegó un código por WhatsApp. Vence en 10 minutos.</p>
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
  const [ahora, setAhora] = useState(Date.now());
  const [lugar, setLugar] = useState('casa');
  const [confirmacion, setConfirmacion] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const alDesvincular = useRef(onDesvincular);
  alDesvincular.current = onDesvincular;

  const cargar = useCallback(async () => {
    try {
      const r = await yo.estado();
      setD(r);
      setDesfase(new Date(r.hora_servidor).getTime() - Date.now());
    } catch (e) {
      if (e instanceof ErrorApi && e.status === 401) alDesvincular.current();
      else setError(e.message);
    }
  }, []);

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
    setError(null); setOcupado(true);
    try {
      const r = await yo.checar(tipo, tipo === 'entrada' || tipo === 'regreso_comida' ? lugar : undefined);
      setConfirmacion(`${TIPOS[tipo]} registrada a las ${hora(r.hora)}${r.lugar && r.lugar !== 'oficina' ? ` · ${LUGARES[r.lugar]}` : ''}${r.retardo_min ? ` · retardo de ${minutosTexto(r.retardo_min)}` : ''}`);
      await cargar();
    } catch (e) { setError(e.message); }
    setOcupado(false);
  }

  async function desvincular() {
    if (!confirm('¿Desvincular este dispositivo? Para volver a usarlo tendrás que activarlo con un código.')) return;
    try { await yo.salir(); } catch { /* si ya no estaba vinculado, igual se limpia */ }
    onDesvincular();
  }

  if (!d) return <main className="inicio mi"><p>{error ?? 'Cargando…'}</p></main>;

  const reloj = ahora + desfase;
  const minutosHoy = d.hoy.minutos_cerrados
    + (d.estado === 'trabajando' && d.ultima ? Math.max(0, (reloj - new Date(d.ultima.hora).getTime()) / 60000) : 0);
  const pct = Math.min(100, (minutosHoy / d.hoy.jornada_diaria_min) * 100);
  const extra = minutosHoy > d.hoy.jornada_diaria_min;
  const hhmm = (m) => `${Math.floor(m / 60)} h ${String(Math.floor(m % 60)).padStart(2, '0')} min`;
  const lugarTexto = d.lugar_actual === 'oficina' ? 'en la oficina' : d.lugar_actual === 'casa' ? 'desde casa' : d.lugar_actual === 'otro' ? 'desde otro lugar' : '';

  const ESTADO = {
    fuera: { titulo: 'Fuera de turno', detalle: d.ultima?.tipo === 'salida' ? `Terminaste a las ${hora(d.ultima.hora)}` : 'Aún no inicias tu jornada' },
    trabajando: { titulo: `Trabajando ${lugarTexto}`, detalle: `Desde las ${hora(d.ultima.hora)}` },
    en_pausa: { titulo: 'En pausa', detalle: `Desde las ${hora(d.ultima.hora)}` },
  }[d.estado];

  const necesitaLugar = d.permitidos.includes('entrada') || d.permitidos.includes('regreso_comida');

  return (
    <main className="inicio mi">
      <header className="mi-cabeza">
        <div>
          <p className="sobretitulo">{d.empresa}</p>
          <h1>Hola, {d.empleado.nombre.split(' ')[0]}</h1>
        </div>
        <span className="mi-reloj">{hora(reloj)}</span>
      </header>

      <section className={`tarjeta mi-estado mi-${d.estado}`}>
        <strong>{ESTADO.titulo}</strong>
        <span className="tenue">{ESTADO.detalle}</span>
        {d.estado !== 'fuera' || d.hoy.minutos_cerrados > 0 ? (
          <>
            <div className="barra-pista mi-barra"><div className={`barra-relleno ${extra ? 'sobre' : pct > 90 ? 'cerca' : ''}`} style={{ width: `${pct}%` }} /></div>
            <span>Hoy: <strong>{hhmm(minutosHoy)}</strong> de {hhmm(d.hoy.jornada_diaria_min)}</span>
            {extra && d.estado === 'trabajando' && (
              <p className="nota-alerta">Ya cumpliste tu jornada. Si continúas, se registrará como <strong>tiempo extra</strong> y tu supervisor lo verá.</p>
            )}
          </>
        ) : null}
        {d.hoy.retardo_min && (
          <p className="nota-alerta">Hoy tu entrada quedó con <strong>retardo de {minutosTexto(d.hoy.retardo_min)}</strong> (entras a las {d.hoy.hora_entrada}, con {d.hoy.tolerancia_min} min de tolerancia).
            ¿No es correcto? Pide revisión en "Mis registros".</p>
        )}
      </section>

      {confirmacion && <div className="aviso" role="status">✓ {confirmacion}</div>}
      {error && <p className="error">{error}</p>}

      {!d.puede_remoto ? (
        <p className="nota-alerta">Tu registro es en el kiosco de tu centro de trabajo. Si algunos días trabajas desde casa, pide a RH que te cambie a modalidad híbrida.</p>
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

      <footer className="mi-pie">
        <span className="tenue">{d.empleado.nombre} · {d.dispositivo}</span>
        <button className="enlace" onClick={desvincular}>Desvincular este dispositivo</button>
      </footer>
    </main>
  );
}
