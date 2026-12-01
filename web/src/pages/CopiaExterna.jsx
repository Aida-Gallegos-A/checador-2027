// Plataforma · Copia externa: todo Codiwork, cifrado, en tu computadora y su nube.
import { useEffect, useState } from 'react';
import { fechaHora, plataforma } from '../api.js';

const MIN = 14;

export default function CopiaExterna({ onAviso }) {
  const [c, setC] = useState(undefined);
  const [f, setF] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [lista, setLista] = useState(false);
  const cargar = () => plataforma.copiaExterna().then(setC).catch((e) => setError(e.message));
  useEffect(() => { cargar(); }, []);
  const atrasada = c && (!c.ultima_copia || Date.now() - Date.parse(c.ultima_copia) > 48 * 3600_000);

  async function crear(e) {
    e.preventDefault();
    if (f.frase !== f.repetir) { setError('Las dos frases no coinciden'); return; }
    setOcupado(true); setError(null);
    try {
      const { token } = await plataforma.crearCopiaExterna({ frase: f.frase, contrasena: f.contrasena });
      const url = URL.createObjectURL(new Blob([JSON.stringify({ url: location.origin, token }, null, 1)], { type: 'application/json' }));
      Object.assign(document.createElement('a'), { href: url, download: 'codiwork-conexion.json' }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setF(null); setLista(true);
      onAviso('Se descargó codiwork-conexion.json. Ahora instala la copia en tu computadora.');
      cargar();
    } catch (x) { setError(x.message); }
    setOcupado(false);
  }

  return (
    <section className="tarjeta">
      <div className="acciones acciones-entre"><h2>Copia externa</h2>
        {!f && c !== undefined && <button className={c ? 'boton-secundario' : 'boton'} onClick={() => { setF({ frase: '', repetir: '', contrasena: '' }); setError(null); }}>{c ? 'Cambiar frase o computadora' : 'Configurar'}</button>}</div>
      <p className="tenue">Todos los respaldos y las claves del servidor, cifrados, fuera de Hostinger. Solo se abren con tu frase de recuperación.</p>
      {c === null && !f && <p className="nota-alerta">Aún no está configurada: si se pierde el servidor, se pierden los datos.</p>}
      {c && (
        <p className={atrasada ? 'nota-alerta' : ''}>
          {c.ultima_copia ? <>Última copia completa: <strong>{fechaHora(c.ultima_copia)}</strong> · {c.archivos} archivos.</> : 'Todavía no se completa la primera copia.'}
          {atrasada && c.ultima_copia && ' Lleva más de 48 horas: revisa que tu computadora esté encendida y con internet.'}
          {c.errores > 0 && <span className="texto-critico"> El último intento tuvo {c.errores} error(es).</span>}
        </p>
      )}
      {lista && <p className="nota-alerta">En la carpeta del proyecto abre <strong>herramientas</strong> y da doble clic en <strong>instalar-copia.cmd</strong>. Después, en <strong>comprobar-copia.cmd</strong> para probar tu frase.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {f && (
        <form className="formulario" onSubmit={crear} autoComplete="off">
          <p className="nota-alerta"><strong>Escribe la frase en papel y guárdala en un lugar seguro, lejos de esta computadora.</strong> Nadie puede recuperarla: sin ella las copias no se abren. Cuatro o cinco palabras al azar funcionan bien.{c && ' Las copias anteriores seguirán abriendo con la frase anterior.'}</p>
          <label>Frase de recuperación (mínimo {MIN} caracteres)<input type="password" required minLength={MIN} autoComplete="new-password" value={f.frase} onChange={(e) => setF({ ...f, frase: e.target.value })} autoFocus /></label>
          <label>Repite la frase<input type="password" required minLength={MIN} autoComplete="new-password" value={f.repetir} onChange={(e) => setF({ ...f, repetir: e.target.value })} /></label>
          <label>Tu contraseña de la plataforma<input type="password" required autoComplete="current-password" value={f.contrasena} onChange={(e) => setF({ ...f, contrasena: e.target.value })} /></label>
          <div className="acciones"><button className="boton" disabled={ocupado}>{ocupado ? 'Creando…' : 'Crear y descargar conexión'}</button><button type="button" className="boton-secundario" onClick={() => setF(null)}>Cancelar</button></div>
        </form>
      )}
    </section>
  );
}
