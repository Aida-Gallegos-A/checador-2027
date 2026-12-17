// Tamaño de la empresa ante la STPS: categoría, desde cuándo le es obligatorio el registro electrónico y cuántos exentos tiene.
import { fechaCorta } from '../api.js';

const fechaLarga = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function Obligatoriedad({ s }) {
  if (s.voluntaria) {
    return <p><span className="estado estado-sin_enviar">Adopción voluntaria</span> Las microempresas (1 a 10 trabajadores) están exentas del registro electrónico; usarlo es opcional.</p>;
  }
  if (s.obligatoria_hoy) return <p><span className="estado estado-objetada">Obligatorio</span> Desde el {fechaLarga(s.desde)}.</p>;
  return (
    <p><span className="estado estado-pendiente">Obligatorio desde el {fechaLarga(s.desde)}</span>{' '}
      <strong>{s.dias_restantes.toLocaleString('es-MX')} {s.dias_restantes === 1 ? 'día' : 'días'}</strong> para cumplir.</p>
  );
}

export default function TamanoStps({ t }) {
  const v = t.vigente;
  return (
    <div className="tamano-stps">
      <p className="tamano-categoria"><strong>{v.etiqueta}</strong> <span className="tenue">· {v.rango}{v.manual ? ' · categoría fijada a mano' : ''}</span></p>
      <Obligatoriedad s={v} />
      <ul className="tamano-cifras">
        <li><strong>{t.activos}</strong> trabajadores activos en Codiwork</li>
        {t.plantilla_declarada != null && <li><strong>{t.plantilla_declarada}</strong> en la plantilla declarada</li>}
        <li><strong>{t.obligados}</strong> obligados al registro · <strong>{t.exentos}</strong> exentos{t.exentos > 0 ? ` (${t.voluntarios} registran de forma voluntaria)` : ''}</li>
      </ul>
      <p className="tenue">
        {t.criterio === 'centro'
          ? <>Se cuenta <strong>por centro de trabajo</strong>{v.centro ? `: manda ${v.centro}, el más grande` : ''}.</>
          : <>Se cuenta <strong>por empresa</strong>. Los lineamientos no aclaran si es por empresa o por centro de trabajo.</>}
        {t.nota && <> Nota: «{t.nota}».</>}
      </p>
      {t.criterio === 'centro' && t.centros.length > 0 && (
        <ul className="registros">
          {t.centros.map((c) => (
            <li key={c.id}><span>{c.nombre}</span><span className="tenue">{c.activos} · {c.etiqueta}{c.desde ? ` · desde ${fechaCorta(c.desde)}` : ' · voluntaria'}</span></li>
          ))}
          {t.sin_centro > 0 && <li><span className="texto-alerta">Sin centro asignado</span><span className="tenue">{t.sin_centro}</span></li>}
        </ul>
      )}
    </div>
  );
}
