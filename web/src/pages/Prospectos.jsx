// Plataforma · Prospectos: quien pidió el checklist o una demo desde el sitio de venta.
import { useEffect, useState } from 'react';
import { fechaHora, plataforma } from '../api.js';

const ORIGEN = { checklist: 'Checklist', demo: 'Demo' };
/** Enlace de WhatsApp al número que dejó (10 dígitos mexicanos → +52). */
const whatsapp = (t) => `https://wa.me/${t.length === 10 ? `52${t}` : t.replace(/^\+/, '')}`;

export default function Prospectos({ onAviso }) {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState(null);
  const [verTodos, setVerTodos] = useState(false);

  useEffect(() => { plataforma.prospectos().then(setLista).catch((e) => setError(e.message)); }, []);

  async function marcar(p) {
    try {
      const nuevo = await plataforma.atendido(p.id);
      setLista((l) => l.map((x) => (x.id === p.id ? nuevo : x)));
    } catch (e) { setError(e.message); }
  }
  async function borrar(p) {
    if (!confirm(`¿Borrar para siempre los datos de ${p.nombre} (${p.empresa})?`)) return;
    try {
      await plataforma.borrarProspecto(p.id);
      setLista((l) => l.filter((x) => x.id !== p.id));
      onAviso?.(`Se borraron los datos de ${p.nombre}.`);
    } catch (e) { setError(e.message); }
  }

  const pendientes = lista?.filter((p) => !p.atendido_en) ?? [];
  const visibles = verTodos ? lista ?? [] : pendientes;
  return (
    <section className="tarjeta">
      <div className="acciones acciones-entre">
        <div>
          <h2>Prospectos del sitio</h2>
          <p className="tenue">Quien descargó el checklist o pidió una demo. {lista && `${pendientes.length} por atender de ${lista.length}.`}</p>
        </div>
        {lista?.length > 0 && (
          <button className="boton-secundario" onClick={() => setVerTodos((v) => !v)}>{verTodos ? 'Solo por atender' : 'Ver también atendidos'}</button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {!lista ? <p className="tenue">Cargando…</p> : (
        <div className="tabla-scroll">
          <table>
            <thead><tr><th>Persona</th><th>Empresa</th><th>Contacto</th><th>Pidió</th><th /></tr></thead>
            <tbody>
              {visibles.map((p) => (
                <tr key={p.id} className={p.atendido_en ? 'fila-baja' : ''}>
                  <td><strong>{p.nombre}</strong><br /><span className="tenue">{fechaHora(p.creado_en)}</span></td>
                  <td>{p.empresa}{p.empleados && <><br /><span className="tenue">{p.empleados} empleados</span></>}</td>
                  <td>
                    {p.telefono && <a href={whatsapp(p.telefono)} target="_blank" rel="noreferrer">WhatsApp {p.telefono}</a>}
                    {p.telefono && p.correo && <br />}
                    {p.correo && <a href={`mailto:${p.correo}`}>{p.correo}</a>}
                  </td>
                  <td>{ORIGEN[p.origen] ?? p.origen}{p.atendido_en && <><br /><small className="tenue">Atendido {fechaHora(p.atendido_en)}</small></>}</td>
                  <td className="celda-acciones">
                    <button className="enlace" onClick={() => marcar(p)}>{p.atendido_en ? 'Volver a pendiente' : 'Ya lo atendí'}</button>
                    <button className="enlace" onClick={() => borrar(p)}>Borrar</button>
                  </td>
                </tr>
              ))}
              {visibles.length === 0 && <tr><td colSpan={5} className="tenue">{lista.length ? 'Nada por atender.' : 'Aún no llega nadie del sitio.'}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
