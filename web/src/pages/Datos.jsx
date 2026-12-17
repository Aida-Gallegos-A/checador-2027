// Panel de RH · Respaldo y datos: copias automáticas y descarga de toda la información de la empresa.
import { useCallback, useEffect, useState } from 'react';
import { fechaHora, rh } from '../api.js';

const tam = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fecha = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Aviso sobre el pago, la prueba o el cierre de la cuenta. */
export function AvisoDePago({ cuenta }) {
  if (!cuenta) return null;
  const t = {
    prueba: cuenta.vence && `Estás en prueba gratis hasta el ${fecha(cuenta.vence)}.`,
    atraso: cuenta.vence && `Tu pago venció el ${fecha(cuenta.vence)}. Después del ${fecha(cuenta.limite)} el panel quedará limitado; tu personal podrá seguir registrando.`,
    pago: 'Tu panel está limitado por falta de pago. Tu personal sigue registrando y puedes sacar expedientes y descargar tus datos. Escríbenos para reactivarlo.',
    prueba_terminada: `Tu prueba terminó.${cuenta.registra ? ` Tu personal puede registrar hasta el ${fecha(cuenta.limite)}.` : ' El registro está detenido.'} Escríbenos para contratar; puedes descargar tus datos.`,
    cierre: cuenta.eliminar_desde && (cuenta.conservar_hasta
      ? `La cuenta está cerrada: ya no registra y queda solo para consultar y descargar. Por ley tus registros se conservan hasta el ${fecha(cuenta.conservar_hasta)}; mientras tanto puedes sacar expedientes y descargar tus datos.`
      : `La cuenta está en cierre y ya no registra. Descarga tus datos: a partir del ${fecha(cuenta.eliminar_desde)} pueden eliminarse de forma definitiva.`),
  }[cuenta.estado];
  if (!t) return null;
  return <p className={`aviso-cuenta ${cuenta.estado === 'prueba' ? '' : 'aviso-cuenta-alerta'}`} role="status">{t}</p>;
}

export default function Datos({ usuario, onAviso }) {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  const admin = usuario.rol === 'admin';
  const cargar = useCallback(() => { if (admin) rh.respaldos().then(setLista).catch((e) => setError(e.message)); }, [admin]);
  useEffect(() => { cargar(); }, [cargar]);

  if (!admin) return <section className="tarjeta"><h2>Respaldo y datos</h2><p className="tenue">Solo un administrador de la empresa puede ver los respaldos y descargar los datos.</p></section>;

  async function descargar() {
    if (!confirm('La copia contiene datos personales, fotos y ubicaciones de tu personal. Guárdala en un lugar seguro. ¿Descargar?')) return;
    setOcupado('exportar'); setError(null);
    try {
      const url = URL.createObjectURL(await rh.exportacion());
      Object.assign(document.createElement('a'), { href: url, download: `codiwork-datos-${new Date().toISOString().slice(0, 10)}.zip` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      onAviso('Copia descargada. La descarga quedó en la bitácora.');
    } catch (e) { setError(e.message === 'Failed to fetch' ? 'La descarga se interrumpió. Inténtalo de nuevo.' : e.message); }
    setOcupado(null);
  }
  async function respaldar() {
    setOcupado('respaldar'); setError(null);
    try { const r = await rh.respaldar(); if (!r.integro) setError('El respaldo se guardó, pero no pasó la verificación. Escríbenos.'); cargar(); } catch (e) { setError(e.message); }
    setOcupado(null);
  }

  return (
    <div className="lista-tarjetas">
      <section className="tarjeta">
        <h2>Descargar todos mis datos</h2>
        <p className="tenue">Un ZIP con empleados, registros (también para Excel), correcciones, firmas y fotos, con la huella de cada archivo. No incluye contraseñas ni PIN. Te recomendamos guardar uno cada mes fuera de Codiwork.</p>
        <button className="boton" disabled={Boolean(ocupado)} onClick={descargar}>{ocupado === 'exportar' ? 'Preparando…' : 'Descargar copia completa'}</button>
      </section>
      {error && <p className="error">{error}</p>}
      <section className="tarjeta">
        <div className="acciones acciones-entre"><h2>Respaldos automáticos</h2>
          <button className="boton-secundario" disabled={Boolean(ocupado)} onClick={respaldar}>{ocupado === 'respaldar' ? 'Respaldando…' : 'Respaldar ahora'}</button></div>
        <p className="tenue">Se hace uno al día y se verifica. Se conservan los últimos 14 y uno por mes hasta 12 meses, en el mismo servidor de Codiwork.</p>
        {!lista ? <p className="tenue">Cargando…</p> : (
          <div className="tabla-scroll"><table>
            <thead><tr><th>Fecha</th><th>Tipo</th><th>Eventos</th><th>Fotos</th><th>Datos</th><th>Verificación</th></tr></thead>
            <tbody>
              {lista.map((r) => (
                <tr key={r.id}><td>{fechaHora(r.creado_en)}</td><td>{{ automatico: 'Automático', manual: 'Manual', cierre: 'Cierre' }[r.tipo]}</td><td>{r.eventos}</td>
                  <td>{r.fotos - r.fotos_faltantes}{r.fotos_faltantes > 0 && <span className="texto-critico"> · faltan {r.fotos_faltantes}</span>}</td><td>{tam(r.bytes)}</td>
                  <td><span className={`estado estado-${r.integro ? 'firmada' : 'objetada'}`}>{r.integro ? 'Íntegro' : 'Revisar'}</span></td></tr>
              ))}
              {lista.length === 0 && <tr><td colSpan={6} className="tenue">Aún no hay respaldos.</td></tr>}
            </tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
