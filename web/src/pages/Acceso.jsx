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
  return { usuario, entrar, salir, terminada, contrasenaCambiada };
}

export function Acceso({ titulo, onEntrar }) {
  const [correo, setCorreo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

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
        <label>Correo<input type="email" autoComplete="username" required value={correo} onChange={(e) => setCorreo(e.target.value)} autoFocus /></label>
        <label>Contraseña<input type="password" autoComplete="current-password" required value={contrasena} onChange={(e) => setContrasena(e.target.value)} /></label>
        {error && <p className="error">{error}</p>}
        <button className="boton" disabled={ocupado}>{ocupado ? 'Entrando…' : 'Entrar'}</button>
        <p className="tenue">¿Olvidaste tu contraseña? Pídele a un administrador de tu empresa que te dé una temporal.</p>
        <AvisoCuenta />
      </form>
    </main>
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
