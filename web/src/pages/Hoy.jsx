// Panel de RH · Hoy: cómo va cada empleado en este momento, sin abrir su ficha, y recordatorios al trabajador.
import { useCallback, useEffect, useState } from 'react';
import { hora, LUGARES, MODALIDADES, minutosTexto, rh } from '../api.js';
import Incidencia from '../components/Incidencia.jsx';

const ESTADO = {
  trabajando: { texto: 'Trabajando', clase: 'estado-firmada' },
  en_comida: { texto: 'En comida', clase: 'estado-pendiente' },
  salio: { texto: 'Ya salió', clase: 'estado-sin_enviar' },
  sin_registro: { texto: 'Sin registro hoy', clase: 'estado-sin_enviar' },
  descanso: { texto: 'Descanso', clase: 'estado-sin_enviar' },
  vacaciones: { texto: 'Vacaciones', clase: 'estado-nom' },
  incapacidad: { texto: 'Incapacidad', clase: 'estado-nom' },
  permiso: { texto: 'Permiso', clase: 'estado-nom' },
  comision: { texto: 'En comisión', clase: 'estado-nom' },
  falla_tecnica: { texto: 'Falla técnica', clase: 'estado-pendiente' },
  falta: { texto: 'Falta', clase: 'estado-objetada' },
  festivo: { texto: 'Festivo', clase: 'estado-sin_enviar' },
  falta_por_validar: { texto: 'Falta por validar', clase: 'estado-objetada' },
};
const AUSENTE = new Set(['sin_registro', 'descanso', 'vacaciones', 'incapacidad', 'permiso', 'comision', 'falla_tecnica', 'falta', 'festivo', 'falta_por_validar']);
const RECORDAR = { comida: 'Recordar comida', salida: 'Recordar salida', entrada: 'Recordar entrada' };
const AVISO = {
  recordatorio_comida: 'comida', recordatorio_salida: 'salida', recordatorio_entrada: 'entrada',
  comida_no_registrada: 'comida (automático)', jornada_abierta: 'jornada abierta (automático)',
};
const FILTROS = { todos: 'Todos', alertas: 'Con alerta', trabajando: 'Trabajando', en_comida: 'En comida', sin_registro: 'Sin registro', falta_por_validar: 'Faltas por validar', salio: 'Ya salieron', ausentes: 'Vacaciones y permisos', descanso: 'Descansan hoy' };
const AUSENCIA_CONOCIDA = new Set(['vacaciones', 'incapacidad', 'permiso', 'comision', 'falla_tecnica', 'falta', 'festivo']);

export default function Hoy({ onAviso }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [filtro, setFiltro] = useState('todos');
  const [enviando, setEnviando] = useState(null);
  const [resultados, setResultados] = useState({}); // { 'empleadoId-tipo': { ok, texto } }
  const [incidencia, setIncidencia] = useState(null); // { empleado, tipo }

  const cargar = useCallback(() => rh.hoy().then((x) => { setD(x); setError(null); }).catch((e) => setError(e.message)), []);
  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 60000); // se actualiza solo cada minuto
    return () => clearInterval(t);
  }, [cargar]);

  // El resultado se muestra junto al botón que se presionó (el aviso de arriba no se ve si la lista está larga).
  async function recordar(f, tipo) {
    const clave = `${f.empleado.id}-${tipo}`;
    setEnviando(clave);
    let res;
    try {
      const r = await rh.recordar(f.empleado.id, tipo);
      const ahora = hora(new Date().toISOString());
      res = r.enviado
        ? { ok: true, texto: `✓ Enviado a su celular a las ${ahora}` }
        : { ok: false, texto: `No le llegó: no tiene activas las notificaciones.${r.telefono ? ` Llámale o escríbele al ${r.telefono}.` : ' Avísale en persona.'}` };
      await cargar();
    } catch (e) { res = { ok: false, texto: e.message }; }
    setResultados((x) => ({ ...x, [clave]: res }));
    setEnviando(null);
  }

  if (!d) return <p>{error ?? 'Cargando…'}</p>;
  const filas = d.empleados;
  const cuenta = (e) => filas.filter((f) => f.estado === e).length;
  const conAlerta = filas.filter((f) => f.alertas.length).length;
  const visibles = filas.filter((f) => filtro === 'todos' || (filtro === 'alertas' ? f.alertas.length : filtro === 'ausentes' ? AUSENCIA_CONOCIDA.has(f.estado) : f.estado === filtro));

  return (
    <>
      <p className="tenue">Cómo va tu equipo ahora mismo (se actualiza cada minuto; última vez a las {hora(d.ahora)}).
        Si alguien lleva muchas horas sin comer o no ha registrado su salida, mándale un recordatorio a su celular.</p>
      <div className="indicadores">
        <Indicador titulo="Trabajando" valor={cuenta('trabajando')} />
        <Indicador titulo="En comida" valor={cuenta('en_comida')} />
        <Indicador titulo="Ya salieron" valor={cuenta('salio')} />
        <Indicador titulo="Sin registro hoy" valor={cuenta('sin_registro')} />
        <Indicador titulo="Faltas por validar" valor={cuenta('falta_por_validar')} alerta={cuenta('falta_por_validar') > 0} />
        <Indicador titulo="Vacaciones y permisos" valor={filas.filter((f) => AUSENCIA_CONOCIDA.has(f.estado)).length} />
        <Indicador titulo="Descansan hoy" valor={cuenta('descanso')} />
        <Indicador titulo="Con alerta" valor={conAlerta} alerta={conAlerta > 0} />
      </div>
      {error && <p className="error">{error}</p>}

      <div className="chips">
        {Object.entries(FILTROS).map(([k, v]) => (
          <button key={k} className={`chip ${filtro === k ? 'activo' : ''}`} onClick={() => setFiltro(k)}>{v}</button>
        ))}
      </div>

      <section className="tarjeta">
        <div className="tabla-scroll">
          <table>
            <thead><tr><th>Trabajador</th><th>Estado</th><th>Entrada</th><th>Trabajado</th><th>Comida</th><th>Alertas y recordatorios</th></tr></thead>
            <tbody>
              {visibles.map((f) => (
                <tr key={f.empleado.id}>
                  <td><strong>{f.empleado.nombre}</strong><br /><span className="tenue">{MODALIDADES[f.empleado.modalidad]}{f.empleado.hora_entrada ? ` · entra ${f.empleado.hora_entrada}` : ''}</span></td>
                  <td>
                    <span className={`estado ${ESTADO[f.estado].clase}`}>{ESTADO[f.estado].texto}</span>
                    {f.desde && <><br /><small className="tenue">desde las {hora(f.desde)}{f.lugar && f.lugar !== 'oficina' ? ` · ${LUGARES[f.lugar] ?? f.lugar}` : ''}</small></>}
                    {f.salida && <><br /><small className="tenue">a las {hora(f.salida)}</small></>}
                    {f.ausencia?.motivo && AUSENCIA_CONOCIDA.has(f.estado) && <><br /><small className="tenue">{f.ausencia.motivo}</small></>}
                  </td>
                  <td>
                    {f.entrada ? hora(f.entrada) : '—'}
                    {f.retardo_min && <><br /><small className={f.retardo_con_permiso ? 'texto-ok' : 'texto-alerta'}>{f.retardo_con_permiso ? 'con permiso' : `retardo ${minutosTexto(f.retardo_min)}`}</small></>}
                  </td>
                  <td>{AUSENTE.has(f.estado) ? '—' : minutosTexto(f.trabajado_min)}</td>
                  <td>{AUSENTE.has(f.estado) ? '—' : f.comida_min ? minutosTexto(f.comida_min) : <span className="tenue">sin comida</span>}</td>
                  <td>
                    {f.alertas.map((a) => (
                      <div key={a.codigo} className={`alerta-hoy nivel-${a.nivel}`}>
                        <span>{a.texto}</span>
                        {a.clasificar && (
                          <button className="boton boton-chico" onClick={() => setIncidencia({ empleado: f.empleado, tipo: 'falta_injustificada' })}>Clasificar</button>
                        )}
                        {a.recordatorio && (
                          <button className="boton-secundario boton-chico" disabled={enviando === `${f.empleado.id}-${a.recordatorio}`} onClick={() => recordar(f, a.recordatorio)}>
                            {enviando === `${f.empleado.id}-${a.recordatorio}` ? 'Enviando…' : RECORDAR[a.recordatorio]}
                          </button>
                        )}
                        {a.recordatorio && resultados[`${f.empleado.id}-${a.recordatorio}`] && (
                          <small className={`resultado-recordatorio ${resultados[`${f.empleado.id}-${a.recordatorio}`].ok ? 'texto-ok' : 'texto-alerta'}`} role="status">
                            {resultados[`${f.empleado.id}-${a.recordatorio}`].texto}
                          </small>
                        )}
                      </div>
                    ))}
                    {f.alertas.length === 0 && <span className="tenue">Sin alertas</span>}
                    {!AUSENCIA_CONOCIDA.has(f.estado) && (
                      <small className="avisos-hoy"><button className="enlace" onClick={() => setIncidencia({ empleado: f.empleado, tipo: 'vacaciones' })}>Registrar vacaciones o incidencia</button></small>
                    )}
                    {f.avisos_hoy.length > 0 && (
                      <small className="tenue avisos-hoy">
                        Avisos de hoy: {f.avisos_hoy.map((a) => `${AVISO[a.evento] ?? a.evento} ${hora(a.en)}${a.enviado ? '' : ' (no le llegó)'}`).join(' · ')}
                      </small>
                    )}
                    {!f.notificaciones && ['trabajando', 'en_comida', 'sin_registro'].includes(f.estado) && <small className="tenue avisos-hoy">Sin notificaciones activas en su celular</small>}
                  </td>
                </tr>
              ))}
              {visibles.length === 0 && <tr><td colSpan={6} className="tenue">Nadie en este filtro.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {incidencia && (
        <Incidencia empleado={incidencia.empleado} tipo={incidencia.tipo} fecha={d.hoy}
          onCerrar={() => setIncidencia(null)}
          onListo={async (texto) => { setIncidencia(null); onAviso(texto); await cargar(); }} />
      )}
    </>
  );
}

function Indicador({ titulo, valor, alerta }) {
  return (
    <div className={`indicador ${alerta ? 'indicador-alerta' : ''}`}>
      <span>{titulo}</span>
      <strong>{valor}</strong>
    </div>
  );
}
