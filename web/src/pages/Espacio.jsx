// Plataforma · Espacio y capacidad: cuánto ocupa cada empresa, cuánto crece y cuándo cambiar de infraestructura.
import { useEffect, useState } from 'react';
import { fechaHora, plataforma } from '../api.js';

const CLAVE_PLAN = 'codiwork.plan_gb';
const NIVEL = { alta: 'nota-alerta', media: 'nota-media', ok: 'texto-ok' };

/** 1536 → "1.5 KB"; 3.2e9 → "3 GB". */
export function tamano(bytes) {
  if (bytes == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i += 1; }
  return `${n.toLocaleString('es-MX', { maximumFractionDigits: n < 10 && i > 0 ? 1 : 0 })} ${u[i]}`;
}

const meses = (m) => (m == null ? 'sin crecimiento aún' : m >= 120 ? 'más de 10 años' : m >= 24 ? `unos ${Math.round(m / 12)} años` : `unos ${Math.max(0, Math.floor(m))} meses`);

export default function Espacio() {
  const [planGb, setPlanGb] = useState(() => Number(localStorage.getItem(CLAVE_PLAN)) || 50);
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [cargando, setCargando] = useState(false);

  async function cargar(fresco = false, gb = planGb) {
    setCargando(true); setError(null);
    try { setD(await plataforma.espacio(gb, fresco)); } catch (e) { setError(e.message); }
    setCargando(false);
  }
  useEffect(() => { cargar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function cambiarPlan(v) {
    const n = Number(v);
    setPlanGb(v);
    if (n >= 1) { localStorage.setItem(CLAVE_PLAN, String(n)); cargar(false, n); }
  }

  const pct = d ? Math.min(100, d.uso_pct) : 0;
  return (
    <section className="tarjeta">
      <div className="acciones acciones-entre">
        <h2>Espacio y capacidad</h2>
        <button className="boton-secundario boton-chico" onClick={() => cargar(true)} disabled={cargando}>{cargando ? 'Midiendo…' : 'Medir de nuevo'}</button>
      </div>
      <p className="tenue">Cuánto ocupa cada empresa en el servidor y cuánto crece, para saber con tiempo cuándo cambiar de infraestructura. Solo tamaños: nunca el contenido.</p>
      {error && <p className="error">{error}</p>}
      {!d ? <p className="tenue">{cargando ? 'Midiendo…' : ''}</p> : (
        <>
          <div className="indicadores">
            <div className="indicador"><span>Espacio usado</span><strong>{tamano(d.servidor.total_bytes)}</strong><small>{d.uso_pct.toLocaleString('es-MX')}% de {d.plan_gb} GB</small></div>
            <div className="indicador"><span>Crece al mes</span><strong>{tamano(d.crecimiento_mensual_bytes)}</strong><small>al ritmo de los últimos 30 días</small></div>
            <div className="indicador"><span>Se llena en</span><strong>{meses(d.meses_para_llenar)}</strong><small>si sigue igual</small></div>
            <div className="indicador"><span>Base de datos</span><strong>{d.base === 'pglite' ? 'Integrada' : 'PostgreSQL'}</strong><small>{d.base === 'pglite' ? `PGlite · ${tamano(d.servidor.base_bytes)}` : `externa · ${tamano(d.servidor.base_bytes)}`}</small></div>
          </div>

          <div className="barra barra-espacio" title={`${d.uso_pct}% del plan`}>
            <div className="barra-pista"><div className={`barra-relleno ${pct >= 70 ? 'sobre' : pct >= 40 ? 'cerca' : ''}`} style={{ width: `${Math.max(pct, 0.5)}%` }} /></div>
            <span>Fotos {tamano(d.servidor.fotos_bytes)} · Respaldos {tamano(d.servidor.respaldos_bytes)}{d.servidor.base_en_disco ? ` · Base ${tamano(d.servidor.base_bytes)}` : ''}</span>
          </div>

          {d.recomendaciones.map((r) => <p key={r.tema} className={NIVEL[r.nivel]}>{r.nivel === 'ok' ? '✓ ' : ''}{r.texto}</p>)}

          <div className="tabla-scroll">
            <table>
              <thead><tr><th>Empresa</th><th>Empleados</th><th>Fotos</th><th>Datos</th><th>Respaldos</th><th>Total</th><th>Crece al año</th></tr></thead>
              <tbody>
                {d.empresas.map((e) => (
                  <tr key={e.id} className={e.activa ? '' : 'fila-baja'}>
                    <td><strong>{e.nombre}</strong>{e.demo && <span className="tenue"> · demo</span>}</td>
                    <td>{e.empleados_activos}</td>
                    <td>{tamano(e.fotos_bytes)}<br /><small className="tenue">{e.fotos.toLocaleString('es-MX')} fotos</small></td>
                    <td>{tamano(e.datos_bytes)}<br /><small className="tenue">{e.eventos.toLocaleString('es-MX')} registros</small></td>
                    <td>{tamano(e.respaldos_bytes)}</td>
                    <td><strong>{tamano(e.total_bytes)}</strong></td>
                    <td>{e.activa ? tamano(e.crecimiento_mensual_bytes * 12) : '—'}
                      {e.por_empleado_mes_bytes != null && <><br /><small className="tenue">{tamano(e.por_empleado_mes_bytes)} por empleado al mes</small></>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="tenue fila-plan">
            <label>Capacidad de tu plan de hosting:{' '}
              <input type="number" min="1" step="1" value={planGb} onChange={(e) => cambiarPlan(e.target.value)} style={{ width: '6em' }} /> GB
            </label>
            {' '}· Revísala en hPanel. Medido el {fechaHora(d.calculado_en)}.
          </p>
        </>
      )}
    </section>
  );
}
