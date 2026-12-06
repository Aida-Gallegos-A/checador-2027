// Inicio de sesión con correo y contraseña, y cambio de contraseña (obligatorio con la temporal).
import { useCallback, useEffect, useState } from 'react';
import Marca from '../components/Marca.jsx';
import { AvisoCuenta } from './Privacidad.jsx';
import { auth, tokens } from '../api.js';

/** Estado de la sesión: undefined = revisando, null = sin sesión, objeto = usuario. */
export function useSesion() {
  const [usuario, setUsuario] = useState(() => (tokens.rh() ? undefined : null));

  useEffect(() => {
    if (!tokens.rh()) return;
    auth.yo()
      .then((r) => setUsuario(r.usuario))
      .catch((e) => { if (e.status === 401) tokens.setRh(null); setUsuario(null); });
  }, []);

  const entrar = useCallback((r) => { tokens.setRh(r.token); setUsuario(r.usuario); }, []);
  const terminada = useCallback(() => { tokens.setRh(null); setUsuario(null); }, []);
  const salir = useCallback(async () => {
    try { await auth.salir(); } catch { /* la sesión ya no existía */ }
    tokens.setRh(null);
    setUsuario(null);
  }, []);
  const contrasenaCambiada = useCallback(() => setUsuario((u) => ({ ...u, debe_cambiar: false })), []);
  const correoCambiado = useCallback((correo) => setUsuario((u) => ({ ...u, correo })), []);
  return { usuario, entrar, salir, terminada, contrasenaCambiada, correoCambiado };
}

export function Acceso({ titulo, plataforma = false, onEntrar }) {
  const [correo, setCorreo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [olvido, setOlvido] = useState(false);
  const [listo, setListo] = useState(false);

  if (olvido) {
    return <Olvide titulo={titulo} plataforma={plataforma} correoInicial={correo}
      onVolver={(cambiada) => { setOlvido(false); setContrasena(''); setError(null); setListo(Boolean(cambiada)); }} />;
  }

  async function enviar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try { onEntrar(await auth.entrar(correo, contrasena)); } catch (err) { setError(err.message); setOcupado(false); }
  }

  return (
    <main className="inicio acceso">
      <Marca grande />
      <p className="sobretitulo">{titulo}</p>
      <h1>Entrar</h1>
      <form className="formulario" onSubmit={enviar}>
        {listo && <p className="texto-ok" role="status">✓ Tu contraseña quedó cambiada. Entra con la nueva.</p>}
        <label>Correo<input type="email" autoComplete="username" required value={correo} onChange={(e) => setCorreo(e.target.value)} autoFocus /></label>
        <label>Contraseña<input type="password" autoComplete="current-password" required value={contrasena} onChange={(e) => setContrasena(e.target.value)} /></label>
        {error && <p className="error">{error}</p>}
        <button className="boton" disabled={ocupado}>{ocupado ? 'Entrando…' : 'Entrar'}</button>
        <button type="button" className="enlace" onClick={() => setOlvido(true)}>Olvidé mi contraseña</button>
        <AvisoCuenta />
      </form>
    </main>
  );
}

/**
 * Olvidé mi contraseña. Usuarios de una empresa: su administrador (o Codiwork) les da una temporal.
 * Usuario de la plataforma: código de un solo uso que el servidor escribe en sus registros (Hostinger).
 */
function Olvide({ titulo, plataforma, correoInicial, onVolver }) {
  const [paso, setPaso] = useState(plataforma ? 'correo' : 'empresa'); // empresa | correo | codigo
  const [correo, setCorreo] = useState(correoInicial);
  const [codigo, setCodigo] = useState('');
  const [nueva, setNueva] = useState('');
  const [repetir, setRepetir] = useState('');
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  const intentar = (fn) => async (e) => {
    e.preventDefault();
    setOcupado(true); setError(null);
    try { await fn(); } catch (err) { setError(err.message); }
    setOcupado(false);
  };

  return (
    <main className="inicio acceso">
      <Marca grande />
      <p className="sobretitulo">{titulo}</p>
      <h1>Olvidé mi contraseña</h1>

      {paso === 'empresa' && (
        <div className="formulario">
          <p>Por seguridad, la contraseña no se puede ver ni se manda por mensaje. Para volver a entrar:</p>
          <ol className="pasos-qr">
            <li>Pídele a un <strong>administrador de tu empresa</strong> que te dé una contraseña temporal
              (en el panel: <strong>Usuarios y kioscos → Contraseña temporal</strong>).</li>
            <li>Si tú eres el único administrador, escríbenos a Codiwork y te daremos una temporal después de confirmar quién eres.</li>
            <li>Entra con la temporal: el sistema te pedirá elegir una nueva que solo tú conozcas.</li>
          </ol>
          <button type="button" className="boton-secundario" onClick={() => onVolver(false)}>Volver</button>
        </div>
      )}

      {paso === 'correo' && (
        <form className="formulario" onSubmit={intentar(async () => { await auth.recuperarSolicitar(correo); setPaso('codigo'); })}>
          <p className="tenue">Te daremos un código de recuperación. Por seguridad no llega por correo: aparece en los registros del servidor,
            que solo puede ver quien administra el hosting.</p>
          <label>Tu correo<input type="email" autoComplete="username" required value={correo} onChange={(e) => setCorreo(e.target.value)} autoFocus /></label>
          {error && <p className="error">{error}</p>}
          <div className="acciones">
            <button className="boton" disabled={ocupado}>{ocupado ? 'Generando…' : 'Generar código'}</button>
            <button type="button" className="boton-secundario" onClick={() => onVolver(false)}>Volver</button>
          </div>
        </form>
      )}

      {paso === 'codigo' && (
        <form className="formulario" onSubmit={intentar(async () => {
          if (nueva !== repetir) throw new Error('Las dos contraseñas nuevas no coinciden');
          await auth.recuperarConfirmar(correo, codigo, nueva);
          onVolver(true);
        })}>
          <p>Si <strong>{correo}</strong> es el usuario de la plataforma, ya se generó tu código. Para verlo:</p>
          <ol className="pasos-qr">
            <li>Entra a <strong>Hostinger</strong> → tu sitio → <strong>Registros de tiempo de ejecución</strong>.</li>
            <li>Busca la línea más reciente que dice <strong>«Recuperación de contraseña»</strong> y copia el código (por ejemplo, abcd-efgh-jkmn).</li>
          </ol>
          <p className="tenue">Vence en 15 minutos y sirve una sola vez. Al cambiarla se cierran tus sesiones abiertas.</p>
          <label>Código de recuperación
            <input autoComplete="one-time-code" required value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="abcd-efgh-jkmn" autoFocus />
          </label>
          <label>Nueva contraseña (mínimo 8 caracteres)
            <input type="password" autoComplete="new-password" required minLength={8} value={nueva} onChange={(e) => setNueva(e.target.value)} />
          </label>
          <label>Repite la nueva contraseña
            <input type="password" autoComplete="new-password" required minLength={8} value={repetir} onChange={(e) => setRepetir(e.target.value)} />
          </label>
          {error && <p className="error">{error}</p>}
          <div className="acciones">
            <button className="boton" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar contraseña'}</button>
            <button type="button" className="boton-secundario" onClick={() => { setPaso('correo'); setCodigo(''); setError(null); }}>Pedir otro código</button>
          </div>
        </form>
      )}
    </main>
  );
}

/** Cambiar mi correo de acceso: pide la contraseña actual. */
export function CambiarCorreo({ usuario, onListo, onCancelar }) {
  const [correo, setCorreo] = useState(usuario.correo);
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function enviar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try { onListo((await auth.cambiarCorreo(correo, contrasena)).correo); } catch (err) { setError(err.message); setOcupado(false); }
  }

  return (
    <form className="formulario" onSubmit={enviar}>
      <p className="tenue">Correo actual: <strong>{usuario.correo}</strong>. Desde ahora entrarás con el nuevo.</p>
      <label>Correo nuevo<input type="email" autoComplete="username" required value={correo} onChange={(e) => setCorreo(e.target.value)} autoFocus /></label>
      <label>Tu contraseña<input type="password" autoComplete="current-password" required value={contrasena} onChange={(e) => setContrasena(e.target.value)} /></label>
      {error && <p className="error">{error}</p>}
      <div className="acciones">
        <button className="boton" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar correo'}</button>
        {onCancelar && <button type="button" className="boton-secundario" onClick={onCancelar}>Cancelar</button>}
      </div>
    </form>
  );
}

export function CambiarContrasena({ usuario, obligatorio, onListo, onCancelar }) {
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [repetir, setRepetir] = useState('');
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function enviar(e) {
    e.preventDefault();
    if (nueva !== repetir) { setError('Las dos contraseñas nuevas no coinciden'); return; }
    setOcupado(true); setError(null);
    try { await auth.cambiarContrasena(actual, nueva); onListo(); } catch (err) { setError(err.message); setOcupado(false); }
  }

  const formulario = (
    <form className="formulario" onSubmit={enviar}>
      <label>{obligatorio ? 'Contraseña temporal' : 'Contraseña actual'}
        <input type="password" autoComplete="current-password" required value={actual} onChange={(e) => setActual(e.target.value)} autoFocus />
      </label>
      <label>Nueva contraseña (mínimo 8 caracteres)
        <input type="password" autoComplete="new-password" required minLength={8} value={nueva} onChange={(e) => setNueva(e.target.value)} />
      </label>
      <label>Repite la nueva contraseña
        <input type="password" autoComplete="new-password" required minLength={8} value={repetir} onChange={(e) => setRepetir(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="acciones">
        <button className="boton" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar contraseña'}</button>
        {onCancelar && <button type="button" className="boton-secundario" onClick={onCancelar}>{obligatorio ? 'Salir' : 'Cancelar'}</button>}
      </div>
    </form>
  );

  if (!obligatorio) return formulario;
  return (
    <main className="inicio acceso">
      <Marca grande />
      <p className="sobretitulo">Hola, {usuario.nombre}</p>
      <h1>Crea tu contraseña</h1>
      <p className="tenue">Entraste con una contraseña temporal. Elige una propia para continuar; solo tú la conocerás.</p>
      {formulario}
    </main>
  );
}
