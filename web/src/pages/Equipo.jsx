// Usuarios del panel (con contraseña propia) y kioscos de la empresa (tablets de entrada).
import { useEffect, useState } from 'react';
import { enlaceKiosco, fechaHora, rh } from '../api.js';

const ROLES = { admin: 'Administrador', rh: 'Recursos Humanos' };

export default function Equipo({ usuario, onAviso }) {
  const esAdmin = usuario.rol === 'admin';
  return (
    <div className="lista-tarjetas">
      {esAdmin ? <Usuarios yo={usuario} onAviso={onAviso} /> : (
        <section className="tarjeta"><h2>Usuarios</h2><p className="tenue">Solo un administrador de la empresa puede dar de alta usuarios.</p></section>
      )}
      <Kioscos esAdmin={esAdmin} onAviso={onAviso} />
    </div>
  );
}

/** Dato que se muestra una sola vez, con botón para copiarlo. */
export function UnaSolaVez({ titulo, filas, nota, onCerrar }) {
  const [copiado, setCopiado] = useState(false);
  const texto = filas.map(([k, v]) => `${k}: ${v}`).join('\n');
  async function copiar() {
    try { await navigator.clipboard.writeText(texto); setCopiado(true); } catch { setCopiado(false); }
  }
  return (
    <div className="una-vez" role="status">
      <strong>{titulo}</strong>
      <dl>{filas.map(([k, v]) => <div key={k}><dt>{k}</dt><dd><code>{v}</code></dd></div>)}</dl>
      {nota && <p className="tenue">{nota}</p>}
      <div className="acciones">
        <button className="boton" onClick={copiar}>{copiado ? 'Copiado' : 'Copiar'}</button>
        <button className="boton-secundario" onClick={onCerrar}>Listo, ya lo guardé</button>
      </div>
    </div>
  );
}

function Usuarios({ yo, onAviso }) {
  const [lista, setLista] = useState(null);
  const [form, setForm] = useState(null);
  const [credencial, setCredencial] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);

  useEffect(() => { rh.usuarios().then(setLista).catch((e) => setError(e.message)); }, [version]);

  async function crear(e) {
    e.preventDefault();
    setError(null);
    try {
      const u = await rh.altaUsuario(form);
      setCredencial({ titulo: `Acceso de ${u.nombre}`, correo: u.correo, contrasena: u.contrasena_temporal });
      setForm(null);
      setVersion((v) => v + 1);
    } catch (err) { setError(err.message); }
  }

  async function restablecer(u) {
    if (!confirm(`¿Dar una contraseña temporal nueva a ${u.nombre}? Su contraseña actual dejará de funcionar.`)) return;
    try {
      const r = await rh.restablecerUsuario(u.id);
      setCredencial({ titulo: `Nueva contraseña temporal de ${u.nombre}`, correo: u.correo, contrasena: r.contrasena_temporal });
      setVersion((v) => v + 1);
    } catch (err) { setError(err.message); }
  }

  async function cambiar(u, cambios, mensaje) {
    try { await rh.editarUsuario(u.id, cambios); onAviso(mensaje); setVersion((v) => v + 1); } catch (err) { setError(err.message); }
  }

  return (
    <section className="tarjeta">
      <div className="acciones acciones-entre">
        <h2>Usuarios del panel</h2>
        {!form && <button className="boton" onClick={() => { setForm({ nombre: '', correo: '', rol: 'rh' }); setCredencial(null); }}>Agregar usuario</button>}
      </div>
      <p className="tenue">Cada persona entra con su propio correo y contraseña. Las altas, bajas y cambios quedan en la bitácora.</p>

      {credencial && (
        <UnaSolaVez titulo={credencial.titulo} onCerrar={() => setCredencial(null)}
          filas={[['Dirección', `${location.origin}${location.pathname}#/rh`], ['Correo', credencial.correo], ['Contraseña temporal', credencial.contrasena]]}
          nota="Compártela por un medio privado. No la volverás a ver; al entrar se le pedirá crear su propia contraseña." />
      )}

      {form && (
        <form className="formulario" onSubmit={crear}>
          <label>Nombre<input required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} autoFocus /></label>
          <label>Correo<input type="email" required value={form.correo} onChange={(e) => setForm({ ...form, correo: e.target.value })} /></label>
          <label>Rol
            <select value={form.rol} onChange={(e) => setForm({ ...form, rol: e.target.value })}>
              <option value="rh">Recursos Humanos: todo el panel, sin administrar usuarios ni kioscos</option>
              <option value="admin">Administrador: además da de alta usuarios y kioscos</option>
            </select>
          </label>
          <div className="acciones">
            <button className="boton">Crear y ver contraseña temporal</button>
            <button type="button" className="boton-secundario" onClick={() => setForm(null)}>Cancelar</button>
          </div>
        </form>
      )}

      {error && <p className="error">{error}</p>}
      {!lista ? <p className="tenue">Cargando…</p> : (
        <div className="tabla-scroll">
          <table>
            <thead><tr><th>Nombre</th><th>Rol</th><th>Último acceso</th><th /></tr></thead>
            <tbody>
              {lista.map((u) => (
                <tr key={u.id} className={u.activo ? '' : 'fila-baja'}>
                  <td><strong>{u.nombre}</strong>{u.id === yo.id && <span className="tenue"> (tú)</span>}<br /><span className="tenue">{u.correo}</span></td>
                  <td>{ROLES[u.rol]}{!u.activo && <><br /><span className="tenue">Dado de baja</span></>}</td>
                  <td>{u.ultimo_acceso ? fechaHora(u.ultimo_acceso) : <span className="tenue">{u.debe_cambiar ? 'Aún no entra' : '—'}</span>}</td>
                  <td className="celda-acciones">
                    {u.id !== yo.id && u.activo && (
                      <>
                        <button className="enlace" onClick={() => restablecer(u)}>Contraseña temporal</button>
                        <button className="enlace" onClick={() => cambiar(u, { rol: u.rol === 'admin' ? 'rh' : 'admin' }, `${u.nombre} ahora es ${u.rol === 'admin' ? 'de Recursos Humanos' : 'administrador'}.`)}>
                          {u.rol === 'admin' ? 'Quitar administrador' : 'Hacer administrador'}
                        </button>
                        <button className="enlace texto-critico" onClick={() => confirm(`¿Dar de baja a ${u.nombre}? Ya no podrá entrar.`) && cambiar(u, { activo: false }, `${u.nombre} ya no tiene acceso.`)}>Dar de baja</button>
                      </>
                    )}
                    {!u.activo && <button className="enlace" onClick={() => cambiar(u, { activo: true }, `${u.nombre} puede volver a entrar.`)}>Reactivar</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Kioscos({ esAdmin, onAviso }) {
  const [lista, setLista] = useState(null);
  const [nombre, setNombre] = useState(null);
  const [registro, setRegistro] = useState('');
  const [editando, setEditando] = useState(null); // { id, registro }
  const [enlace, setEnlace] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);

  useEffect(() => { rh.centros().then(setLista).catch((e) => setError(e.message)); }, [version]);

  async function crear(e) {
    e.preventDefault();
    setError(null);
    try {
      const c = await rh.altaCentro(nombre, registro);
      setEnlace({ nombre: c.nombre, url: enlaceKiosco(c.token) });
      setNombre(null);
      setRegistro('');
      setVersion((v) => v + 1);
    } catch (err) { setError(err.message); }
  }

  async function guardarRegistro(e) {
    e.preventDefault();
    setError(null);
    try {
      const c = await rh.editarCentro(editando.id, { registro_patronal: editando.registro });
      setEditando(null);
      setVersion((v) => v + 1);
      onAviso(`Registro patronal de "${c.nombre}" guardado. El cambio quedó en la bitácora.`);
    } catch (err) { setError(err.message); }
  }

  async function nuevoEnlace(c, desactivar) {
    const pregunta = desactivar
      ? `¿Desactivar el kiosco "${c.nombre}"? La tablet dejará de registrar.`
      : `¿Generar un enlace nuevo para "${c.nombre}"? La tablet que lo usa ahora dejará de funcionar hasta abrir el enlace nuevo.`;
    if (!confirm(pregunta)) return;
    try {
      const r = await rh.tokenCentro(c.id, desactivar);
      if (desactivar) onAviso(`Kiosco "${c.nombre}" desactivado.`);
      else setEnlace({ nombre: c.nombre, url: enlaceKiosco(r.token) });
      setVersion((v) => v + 1);
    } catch (err) { setError(err.message); }
  }

  return (
    <section className="tarjeta">
      <div className="acciones acciones-entre">
        <h2>Kioscos</h2>
        {esAdmin && nombre === null && <button className="boton" onClick={() => { setNombre(''); setEnlace(null); }}>Agregar kiosco</button>}
      </div>
      <p className="tenue">Un kiosco es una tablet en la entrada donde se checa con PIN y foto. Se configura abriendo su enlace una sola vez en la tablet.</p>

      {enlace && (
        <UnaSolaVez titulo={`Enlace del kiosco "${enlace.nombre}"`} filas={[['Enlace', enlace.url]]} onCerrar={() => setEnlace(null)}
          nota="Ábrelo en la tablet. Quien tenga este enlace puede registrar checadas: no lo compartas con nadie más." />
      )}

      {nombre !== null && (
        <form className="formulario" onSubmit={crear}>
          <label>¿Dónde estará?<input required value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Entrada de la bodega" autoFocus /></label>
          <label>Registro patronal IMSS de este centro (opcional)
            <input className="mono" value={registro} maxLength={14} onChange={(e) => setRegistro(e.target.value.toUpperCase())} placeholder="Solo si es distinto al de la empresa" />
          </label>
          <div className="acciones">
            <button className="boton">Crear y ver enlace</button>
            <button type="button" className="boton-secundario" onClick={() => setNombre(null)}>Cancelar</button>
          </div>
        </form>
      )}

      {error && <p className="error">{error}</p>}
      {!lista ? <p className="tenue">Cargando…</p> : (
        <ul className="registros">
          {lista.map((c) => (
            <li key={c.id}>
              <span><strong>{c.nombre}</strong>
                <br /><small className="tenue">{c.registro_patronal ? <>Reg. patronal <span className="mono">{c.registro_patronal}</span></> : 'Usa el registro patronal de la empresa'} · {c.empleados} {c.empleados === 1 ? 'trabajador asignado' : 'trabajadores asignados'}</small>
                {editando?.id === c.id && (
                  <form className="formulario" onSubmit={guardarRegistro}>
                    <label>Registro patronal IMSS
                      <input className="mono" autoFocus value={editando.registro} maxLength={14} onChange={(e) => setEditando({ ...editando, registro: e.target.value.toUpperCase() })} placeholder="Vacío = el de la empresa" />
                    </label>
                    <div className="acciones">
                      <button className="boton">Guardar</button>
                      <button type="button" className="boton-secundario" onClick={() => setEditando(null)}>Cancelar</button>
                    </div>
                  </form>
                )}
              </span>
              <span className={c.activo ? '' : 'tenue'}>{c.activo ? 'Activo' : 'Desactivado'}</span>
              {esAdmin && (
                <span className="celda-acciones">
                  <button className="enlace" onClick={() => setEditando({ id: c.id, registro: c.registro_patronal ?? '' })}>Registro patronal</button>
                  <button className="enlace" onClick={() => nuevoEnlace(c, false)}>{c.activo ? 'Enlace nuevo' : 'Reactivar con enlace nuevo'}</button>
                  {c.activo && <button className="enlace texto-critico" onClick={() => nuevoEnlace(c, true)}>Desactivar</button>}
                </span>
              )}
            </li>
          ))}
          {lista.length === 0 && <li className="tenue">Aún no hay kioscos.</li>}
        </ul>
      )}
    </section>
  );
}
