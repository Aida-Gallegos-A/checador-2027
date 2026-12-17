// Detalle por día y totales de una semana a firmar. Lo usan el enlace, la tablet y (después) la app.
import { CATEGORIAS_CORRECCION, detalleAusencia, fechaCorta, h, minutosTexto } from '../api.js';

const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;

export default function DetalleSemana({ r }) {
  return (
    <>
      {r.detalle && (
        <div className="tabla-scroll">
          <table className="tabla-firma">
            <thead><tr><th>Día</th><th>Horario</th><th>Trabajado</th></tr></thead>
            <tbody>
              {r.detalle.map((x) => (
                <tr key={x.fecha}>
                  <td>{fechaCorta(x.fecha)}</td>
                  <td>{x.entrada} a {x.salida ?? <span className="texto-critico">sin salida</span>}
                    <small className="tenue">{[x.comida_min ? `comida ${minutosTexto(x.comida_min)}` : 'sin comida', x.retardo_min && `retardo ${minutosTexto(x.retardo_min)}${x.retardo_con_permiso ? ' con permiso' : ''}`, x.corregida && (x.correcciones ? `con corrección aprobada (${x.correcciones.map((c) => CATEGORIAS_CORRECCION[c]?.toLowerCase() ?? c).join(', ')})` : 'con corrección aprobada'), x.alterno && 'capturado de la bitácora en papel (falla técnica)'].filter(Boolean).join(' · ')}</small></td>
                  <td><strong>{hm(x.trabajado_min)} h</strong></td>
                </tr>
              ))}
              {r.detalle.length === 0 && <tr><td colSpan={3} className="tenue">Sin registros esta semana.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {r.incidencias?.length > 0 && (
        <div className="tabla-scroll">
          <table className="tabla-firma">
            <thead><tr><th>Día</th><th>Incidencia</th></tr></thead>
            <tbody>
              {r.incidencias.map((x) => (
                <tr key={`${x.fecha}-${x.tipo}`}>
                  <td>{fechaCorta(x.fecha)}</td>
                  <td>{x.nombre}{(x.tipo === 'incapacidad' ? detalleAusencia(x) : x.nota) && <small className="tenue">{x.tipo === 'incapacidad' ? detalleAusencia(x) : x.nota}</small>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dl className="resumen-firma">
        <div><dt>Días trabajados</dt><dd>{r.dias}</dd></div>
        <div><dt>Horas ordinarias</dt><dd>{h(r.ordinarias)}</dd></div>
        <div><dt>Horas extra dobles</dt><dd>{h(r.extra_dobles)}</dd></div>
        {r.extra_triples > 0 && <div><dt>Horas extra triples</dt><dd>{h(r.extra_triples)}</dd></div>}
        {r.jornadas_incompletas > 0 && <div><dt>Días sin salida registrada</dt><dd>{r.jornadas_incompletas}</dd></div>}
      </dl>
    </>
  );
}
