// Plataforma · WhatsApp: conectar la línea de Codiwork. El token y el secreto se guardan cifrados y no se vuelven a mostrar.
import { useEffect, useState } from 'react';
import { plataforma } from '../api.js';

const ESTADOS = { aceptado: 'Aceptados por Meta', enviado: 'Enviados', entregado: 'Entregados', leido: 'Leídos', fallido: 'Fallidos', no_enviado: 'Solo en consola (sin conexión)' };

export default function WhatsApp({ onAviso }) {
  const [d, setD] = useState(null);
  const [f, setF] = useState(null);
  const [prueba, setPrueba] = useState('');
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [plantillas, setPlantillas] = useState(false);
  const cargar = () => plataforma.whatsapp().then(setD).catch((e) => setError(e.message));
  useEffect(() => { cargar(); }, []);
  const c = d?.config;

  async function guardar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try { await plataforma.guardarWhatsapp(f); setF(null); onAviso('Configuración de WhatsApp guardada.'); cargar(); } catch (x) { setError(x.message); }
    setOcupado(false);
  }
  async function probar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try {
      const r = await plataforma.probarWhatsapp(prueba);
      if (r.enviado) onAviso('Meta aceptó el mensaje de prueba. Revisa ese WhatsApp.'); else setError(`No se envió: ${r.error}`);
      cargar();
    } catch (x) { setError(x.message); }
    setOcupado(false);
  }
  const copiar = (t) => navigator.clipboard?.writeText(t).then(() => onAviso('Copiado.')).catch(() => {});

  if (!d) return <section className="tarjeta"><h2>WhatsApp</h2><p className="tenue">{error ?? 'Cargando…'}</p></section>;
  return (
    <section className="tarjeta">
      <div className="acciones acciones-entre"><h2>WhatsApp</h2>
        {!f && <button className={c ? 'boton-secundario' : 'boton'} onClick={() => setF({ phone_number_id: c?.phone_number_id ?? '', waba_id: c?.waba_id ?? '', version_api: c?.version_api ?? d.version_api, token: '', secreto_app: '', activo: c?.activo ?? false, contrasena: '' })}>{c ? 'Cambiar' : 'Conectar'}</button>}
      </div>
      {!c ? <p className="nota-alerta">Sin conectar: los códigos y resúmenes solo se escriben en el registro del servidor (modo demo). Nadie los recibe.</p> : (
        <p>{c.activo ? <span className="estado estado-firmada">Enviando</span> : <span className="estado estado-pendiente">Guardado, sin activar</span>}{' '}
          Número {c.phone_number_id} · API {c.version_api} · secreto de la app {c.con_secreto ? 'guardado' : <span className="texto-alerta">falta (sin él no se reciben las confirmaciones de entrega)</span>}
          {c.respuestas_recibidas > 0 && <><br /><span className="tenue">{c.respuestas_recibidas} mensaje(s) de trabajadores llegaron a la línea; no se leen ni se contestan.</span></>}</p>
      )}
      {d.ultimos_7_dias.length > 0 && <p className="tenue">Últimos 7 días: {d.ultimos_7_dias.map((x) => `${ESTADOS[x.estado] ?? x.estado}: ${x.n}`).join(' · ')}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {f && (
        <form className="formulario" onSubmit={guardar} autoComplete="off">
          <p className="tenue">Los datos están en Meta for Developers → tu app → WhatsApp → Configuración de la API. El token y el secreto se guardan cifrados: escríbelos aquí, nunca en un chat.</p>
          <div className="dos-columnas">
            <label>Identificador del número de teléfono<input required inputMode="numeric" value={f.phone_number_id} onChange={(e) => setF({ ...f, phone_number_id: e.target.value.trim() })} /></label>
            <label>Identificador de la cuenta de WhatsApp Business<input inputMode="numeric" value={f.waba_id} onChange={(e) => setF({ ...f, waba_id: e.target.value.trim() })} /></label>
            <label>Token de acceso{c && ' (vacío = conservar el actual)'}<input type="password" required={!c} value={f.token} onChange={(e) => setF({ ...f, token: e.target.value.trim() })} autoComplete="new-password" /></label>
            <label>Secreto de la app (Configuración → Básica){c?.con_secreto && ' (vacío = conservar)'}<input type="password" value={f.secreto_app} onChange={(e) => setF({ ...f, secreto_app: e.target.value.trim() })} autoComplete="new-password" /></label>
            <label>Versión de la API<input required value={f.version_api} onChange={(e) => setF({ ...f, version_api: e.target.value.trim() })} placeholder="v23.0" /></label>
            <label>Tu contraseña de la plataforma<input type="password" required value={f.contrasena} onChange={(e) => setF({ ...f, contrasena: e.target.value })} autoComplete="current-password" /></label>
          </div>
          <label className="casilla"><input type="checkbox" checked={f.activo} onChange={(e) => setF({ ...f, activo: e.target.checked })} /> Enviar de verdad (solo cuando las plantillas estén aprobadas)</label>
          <div className="acciones"><button className="boton" disabled={ocupado}>Guardar</button><button type="button" className="boton-secundario" onClick={() => setF(null)}>Cancelar</button></div>
        </form>
      )}

      {c && !f && (
        <form className="formulario" onSubmit={probar}>
          <label>Mensaje de prueba ("hello_world") a un número registrado como destinatario de prueba
            <input inputMode="tel" required value={prueba} onChange={(e) => setPrueba(e.target.value)} placeholder="55 1234 5678" /></label>
          <div className="acciones"><button className="boton-secundario" disabled={ocupado}>Enviar prueba</button></div>
        </form>
      )}

      <details open={plantillas} onToggle={(e) => setPlantillas(e.target.open)}>
        <summary>Datos para Meta: webhook y plantillas</summary>
        <dl className="datos-meta">
          <div><dt>URL del webhook (campo: messages)</dt><dd><code>{d.webhook_url}</code> <button className="enlace" onClick={() => copiar(d.webhook_url)}>Copiar</button></dd></div>
          {c && <div><dt>Token de verificación del webhook</dt><dd><code>{c.verificacion}</code> <button className="enlace" onClick={() => copiar(c.verificacion)}>Copiar</button></dd></div>}
          <div><dt>Botones: URL dinámica</dt><dd><code>{d.url_botones}{'{{1}}'}</code> <span className="tenue">ejemplo: f12-123456</span></dd></div>
        </dl>
        <p className="tenue">Crea cada plantilla en WhatsApp Manager con este nombre exacto, idioma Español (MEX).</p>
        <ul className="plantillas">
          {Object.entries(d.plantillas).map(([n, p]) => (
            <li key={n}><span><code>{n}</code><br /><small className="tenue">{p.categoria === 'AUTHENTICATION' ? 'Autenticación' : 'Utilidad'}{p.boton && ` · botón "${p.boton}"`}</small></span>
              <span>{p.texto}</span><button className="enlace" onClick={() => copiar(p.texto)}>Copiar</button></li>
          ))}
        </ul>
      </details>
    </section>
  );
}
