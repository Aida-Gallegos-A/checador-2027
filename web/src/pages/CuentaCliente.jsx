// Plataforma · Pago y cierre de una empresa; copias en disco y constancia de empresas eliminadas.
import { useEffect, useState } from 'react';
import { fechaHora, plataforma } from '../api.js';

const larga = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
function masMeses(f, n) {
  const [a, m, d] = f.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + n, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

export function EstadoCuenta({ c }) {
  const [clase, t] = {
    suspendida: ['objetada', 'Suspendida (nadie entra)'],
    cierre: ['objetada', `En cierre · eliminar desde ${c.eliminar_desde && larga(c.eliminar_desde)}`],
    prueba: ['pendiente', `Prueba hasta ${c.vence && larga(c.vence)}`],
    prueba_terminada: ['objetada', `Prueba terminada${c.registra ? ` · registra hasta ${larga(c.limite)}` : ' · no registra'}`],
    activa: ['firmada', c.vence ? `Al corriente hasta ${larga(c.vence)}` : 'Activa (sin control de pago)'],
    atraso: ['pendiente', `Atrasada · se limita después del ${c.limite && larga(c.limite)}`],
    pago: ['objetada', 'Panel limitado por pago'],
  }[c.estado];
  return <span className={`estado estado-${clase}`}>{t}</span>;
}

export default function CuentaCliente({ empresa: e, onCerrar, onListo }) {
  const c = e.cuenta;
  const desde = c.pagado_hasta && c.pagado_hasta > hoy() ? c.pagado_hasta : hoy();
  const [pago, setPago] = useState({ pagado_hasta: masMeses(desde, 1), monto: '', referencia: '' });
  const [dias, setDias] = useState(0);
  const [motivo, setMotivo] = useState(e.retencion_legal ?? '');
  const [baja, setBaja] = useState({ nombre: '', contrasena: '' });
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const hacer = async (fn, msg) => {
    setOcupado(true); setError(null);
    try { await fn(); onListo(msg); } catch (x) { setError(x.message); setOcupado(false); }
  };
  const vencido = c.eliminar_desde && c.eliminar_desde <= hoy();

  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal modal-chico" onClick={(x) => x.stopPropagation()} role="dialog" aria-label={`Pago y cierre de ${e.nombre}`}>
        <header className="modal-cabeza"><div><h2>{e.nombre}</h2><EstadoCuenta c={c} /></div><button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button></header>
        {error && <p className="error" role="alert">{error}</p>}

        <h3>Registrar pago</h3>
        <form className="formulario" onSubmit={(x) => { x.preventDefault(); hacer(() => plataforma.pago(e.id, pago), `${e.nombre}: pagado hasta el ${larga(pago.pagado_hasta)}.`); }}>
          <label>Pagado hasta<input type="date" required value={pago.pagado_hasta} onChange={(x) => setPago({ ...pago, pagado_hasta: x.target.value })} /></label>
          <div className="acciones">
            <button type="button" className="enlace" onClick={() => setPago({ ...pago, pagado_hasta: masMeses(desde, 1) })}>+1 mes</button>
            <button type="button" className="enlace" onClick={() => setPago({ ...pago, pagado_hasta: masMeses(desde, 12) })}>+12 meses</button>
          </div>
          <div className="dos-columnas">
            <label>Monto (opcional)<input type="number" min={0} step="0.01" value={pago.monto} onChange={(x) => setPago({ ...pago, monto: x.target.value })} /></label>
            <label>Referencia (opcional)<input maxLength={120} value={pago.referencia} onChange={(x) => setPago({ ...pago, referencia: x.target.value })} /></label>
          </div>
          <p className="tenue">Al vencer hay 15 días de gracia. Después se limita solo el panel: su personal sigue registrando.</p>
          <div className="acciones"><button className="boton" disabled={ocupado}>Guardar pago</button></div>
        </form>

        <h3>Retención legal</h3>
        <form className="formulario" onSubmit={(x) => { x.preventDefault(); hacer(() => plataforma.retencion(e.id, motivo.trim() || null), motivo.trim() ? 'Retención legal guardada.' : 'Retención legal retirada.'); }}>
          <label>Motivo (vacío = sin retención)<input maxLength={300} value={motivo} onChange={(x) => setMotivo(x.target.value)} placeholder="Juicio o requerimiento en curso" /></label>
          <div className="acciones"><button className="boton-secundario" disabled={ocupado}>Guardar</button></div>
        </form>

        <h3>Cerrar la cuenta</h3>
        {!c.eliminar_desde ? (
          <form className="formulario" onSubmit={(x) => { x.preventDefault(); if (confirm(`${e.nombre} dejará de registrar hoy. Si tiene registros, todo se conserva al menos un año (solo consulta y descarga) y no se podrá eliminar antes. ¿Iniciar el cierre?`)) hacer(() => plataforma.cierre(e.id, { dias: Number(dias) }), `${e.nombre}: cierre iniciado.`); }}>
            <p className="tenue">Lineamientos de la STPS: con registros de jornada, todo se conserva al menos un año desde hoy, o desde la última baja si es posterior. Sin registros se puede eliminar en los días que indiques.</p>
            <label>Días mínimos antes de poder eliminar (si el año de conservación es mayor, manda el año)<input type="number" min={0} max={3650} required value={dias} onChange={(x) => setDias(x.target.value)} /></label>
            <div className="acciones"><button className="boton-secundario texto-critico" disabled={ocupado}>Iniciar cierre</button></div>
          </form>
        ) : (
          <>
            {c.conservar_hasta && <p>Por ley se conserva hasta el <strong>{larga(c.conservar_hasta)}</strong> (solo consulta y descarga).</p>}
            <p>Se puede eliminar desde el <strong>{larga(c.eliminar_desde)}</strong>.</p>
            <button className="boton-secundario" disabled={ocupado} onClick={() => hacer(() => plataforma.cierre(e.id, { cancelar: true }), `${e.nombre}: cierre cancelado.`)}>Cancelar el cierre</button>
            {vencido && !e.retencion_legal && (
              <form className="formulario zona-peligro" onSubmit={(x) => { x.preventDefault(); if (confirm('ÚLTIMA CONFIRMACIÓN: se borrarán registros, fotos, usuarios y respaldos. No se puede deshacer.')) hacer(() => plataforma.eliminar(e.id, baja), `${e.nombre} se eliminó de forma definitiva.`); }}>
                <strong>Eliminar de forma definitiva</strong>
                <p>Borra todo, incluidos los respaldos. <strong>No se puede deshacer.</strong> Confirma antes que el cliente tiene su copia.</p>
                <label>Escribe el nombre exacto: {e.nombre}<input required value={baja.nombre} onChange={(x) => setBaja({ ...baja, nombre: x.target.value })} autoComplete="off" /></label>
                <label>Tu contraseña<input type="password" required value={baja.contrasena} onChange={(x) => setBaja({ ...baja, contrasena: x.target.value })} autoComplete="current-password" /></label>
                <div className="acciones"><button className="boton boton-terminar" disabled={ocupado || baja.nombre.trim() !== e.nombre}>Eliminar todo</button></div>
              </form>
            )}
            {e.retencion_legal && <p className="nota-alerta">Con retención legal no se puede eliminar.</p>}
          </>
        )}
      </div>
    </div>
  );
}

export function CopiasYBajas({ version, onListo }) {
  const [copias, setCopias] = useState([]);
  const [bajas, setBajas] = useState([]);
  const [elegida, setElegida] = useState(null);
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState(null);
  useEffect(() => {
    plataforma.copias().then(setCopias).catch((e) => setError(e.message));
    plataforma.bajas().then(setBajas).catch((e) => setError(e.message));
  }, [version]);
  const perdidas = copias.filter((c) => !c.existe);
  if (!error && !perdidas.length && !bajas.length) return null;

  async function restaurar(e) {
    e.preventDefault();
    try {
      const r = await plataforma.restaurar({ ...elegida, contrasena });
      setElegida(null); setContrasena(''); setError(null);
      onListo(`Empresa restaurada: ${r.eventos} eventos.`);
    } catch (x) { setError(x.message); }
  }
  return (
    <section className="tarjeta">
      <h2>Recuperación y bajas</h2>
      {error && <p className="error">{error}</p>}
      {perdidas.length > 0 && (
        <>
          <p className="nota-alerta">Hay respaldos de empresas que no están en la base. Se restauran a la fecha de su última copia.</p>
          <ul className="registros">{perdidas.map((c) => (
            <li key={c.empresa_id}><span>Empresa {c.empresa_id}</span><span className="tenue">{c.archivo}</span>
              <button className="enlace" onClick={() => setElegida({ empresa_id: c.empresa_id, archivo: c.archivo })}>Restaurar</button></li>
          ))}</ul>
          {elegida && (
            <form className="formulario" onSubmit={restaurar}>
              <label>Tu contraseña para restaurar la empresa {elegida.empresa_id}<input type="password" required value={contrasena} onChange={(x) => setContrasena(x.target.value)} autoComplete="current-password" /></label>
              <div className="acciones"><button className="boton">Restaurar</button><button type="button" className="boton-secundario" onClick={() => setElegida(null)}>Cancelar</button></div>
            </form>
          )}
        </>
      )}
      {bajas.length > 0 && (
        <div className="tabla-scroll"><table>
          <thead><tr><th>Empresa eliminada</th><th>Fecha</th><th>Por</th><th>Se borró</th></tr></thead>
          <tbody>{bajas.map((b) => (
            <tr key={b.id}><td>{b.nombre}</td><td>{fechaHora(b.eliminado_en)}</td><td>{b.eliminado_por}</td>
              <td>{b.eventos} eventos, {b.empleados} empleados{b.archivos_pendientes > 0 && <span className="texto-alerta"> · {b.archivos_pendientes} archivos por borrar (se reintenta)</span>}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}
