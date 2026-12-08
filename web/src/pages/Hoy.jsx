// Panel de RH · Hoy: cómo va cada empleado en este momento, sin abrir su ficha, y recordatorios al trabajador.
import { useCallback, useEffect, useState } from 'react';
import { hora, LUGARES, MODALIDADES, minutosTexto, rh } from '../api.js';

const ESTADO = {
  trabajando: { texto: 'Trabajando', clase: 'estado-firmada' },
  en_comida: { texto: 'En comida', clase: 'estado-pendiente' },
  salio: { texto: 'Ya salió', clase: 'estado-sin_enviar' },
  sin_registro: { texto: 'Sin registro hoy', clase: 'estado-sin_enviar' },
  descanso: { texto: 'Descanso', clase: 'estado-sin_enviar' },
};
const RECORDAR = { comida: 'Recordar comida', salida: 'Recordar salida', entrada: 'Recordar entrada' };
const AVISO = {
  recordatorio_comida: 'comida', recordatorio_salida: 'salida', recordatorio_entrada: 'entrada',
  comida_no_registrada: 'comida (automático)', jornada_abierta: 'jornada abierta (automático)',
};
const FILTROS = { todos: 'Todos', alertas: 'Con alerta', trabajando: 'Trabajando', en_comida: 'En comida', sin_registro: 'Sin registro', salio: 'Ya salieron', descanso: 'Descansan hoy' };

export default function Hoy({ onAviso }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [filtro, setFiltro] = useState('todos');
  const [enviando, setEnviando] = useState(null);

  const cargar = useCallback(() => rh.hoy().then((x) => { setD(x); setError(null); }).catch((e) => setError(e.message)), []);
  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 60000); // se actualiza solo cada minuto
    return () => clearInterval(t);
  }, [cargar]);

  async function recordar(f, tipo) {
    setEnviando(`${f.empleado.id}-${tipo}`);
    try {
      const r = await rh.recordar(f.empleado.id, tipo);
      onAviso(r.enviado
        ? `Recordatorio enviado a ${f.empleado.nombre} en su celular. Quedó en la bitácora.`
        : `${f.empleado.nombre} no tiene activas las notificaciones de Mi checador, así que no le llegó.${r.telefono ? ` Llámale o escríbele al ${r.telefono}.` : ' Avísale en persona.'} Quedó anotado que se intentó.`);
      await cargar();
    } catch (e) { onAviso(e.message); }
    setEnviando(null);
  }

  if (!d) return <p>{error ?? 'Cargando…'}</p>;
  const filas = d.empleados;
  const cuenta = (e) => filas.filter((f) => f.estado === e).length;
  const conAlerta = filas.filter((f) => f.alertas.length).length;
  const visibles = filas.filter((f) => filtro === 'todos' || (filtro === 'alertas' ? f.alertas.length : f.estado === filtro));

  return (
    <>
      <p className="tenue">Cómo va tu equipo ahora mismo (se actualiza cada minuto; última vez a las {hora(d.ahora)}).
        Si alguien lleva muchas horas sin comer o no ha registrado su salida, mándale un recordatorio a su celular.</p>
      <div className="indicadores">
        <Indicador titulo="Trabajando" valor={cuenta('trabajando')} />
        <Indicador titulo="En comida" valor={cuenta('en_comida')} />
        <Indicador titulo="Ya salieron" valor={cuenta('salio')} />
        <Indicador titulo="Sin registro hoy" valor={cuenta('sin_registro')} />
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
                  </td>
                  <td>
                    {f.entrada ? hora(f.entrada) : '—'}
                    {f.retardo_min && <><br /><small className={f.retardo_con_permiso ? 'texto-ok' : 'texto-alerta'}>{f.retardo_con_permiso ? 'con permiso' : `retardo ${minutosTexto(f.retardo_min)}`}</small></>}
                  </td>
                  <td>{['sin_registro', 'descanso'].includes(f.estado) ? '—' : minutosTexto(f.trabajado_min)}</td>
                  <td>{['sin_registro', 'descanso'].includes(f.estado) ? '—' : f.comida_min ? minutosTexto(f.comida_min) : <span className="tenue">sin comida</span>}</td>
                  <td>
                    {f.alertas.map((a) => (
                      <div key={a.codigo} className={`alerta-hoy nivel-${a.nivel}`}>
                        <span>{a.texto}</span>
                        {a.recordatorio && (
                          <button className="boton-secundario boton-chico" disabled={enviando === `${f.empleado.id}-${a.recordatorio}`} onClick={() => recordar(f, a.recordatorio)}>
                            {enviando === `${f.empleado.id}-${a.recordatorio}` ? 'Enviando…' : RECORDAR[a.recordatorio]}
                          </button>
                        )}
                      </div>
                    ))}
                    {f.alertas.length === 0 && <span className="tenue">Sin alertas</span>}
                    {f.avisos_hoy.length > 0 && (
                      <small className="tenue avisos-hoy">
                        Avisos de hoy: {f.avisos_hoy.map((a) => `${AVISO[a.evento] ?? a.evento} ${hora(a.en)}${a.enviado ? '' : ' (no le llegó)'}`).join(' · ')}
                      </small>
                    )}
                    {!f.notificaciones && !['salio', 'descanso'].includes(f.estado) && <small className="tenue avisos-hoy">Sin notificaciones activas en su celular</small>}
                  </td>
                </tr>
              ))}
              {visibles.length === 0 && <tr><td colSpan={6} className="tenue">Nadie en este filtro.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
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
