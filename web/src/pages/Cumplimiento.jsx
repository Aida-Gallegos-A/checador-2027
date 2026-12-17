// Panel «Cumplimiento STPS» (lineamientos de la STPS, fase 7): categoría de la empresa y fecha de obligatoriedad,
// porcentajes (CURP y puesto, convenio, capacitación, contrato), aclaraciones pendientes, estado de la bitácora y la
// lista de pendientes con su enlace. Aquí mismo se registran la capacitación presencial y el contrato de cada persona.
import { useCallback, useEffect, useState } from 'react';
import { fechaCorta, rh } from '../api.js';
import { leerHoja } from '../components/RegistroAlterno.jsx';

const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const CONVENIO = { firmado: 'Firmado', pendiente: 'Enviado, sin firmar', rechazado: 'No aceptado', sin_enviar: 'Sin enviar' };

function Barra({ titulo, pct, nota }) {
  return (
    <div className="indicador">
      <span>{titulo}</span>
      <strong>{pct}%</strong>
      <div className="barra-pista"><div className={`barra-relleno ${pct < 100 ? 'cerca' : ''}`} style={{ width: `${pct}%` }} /></div>
      {nota && <small>{nota}</small>}
    </div>
  );
}

export default function Cumplimiento({ onIr, onAviso }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const cargar = useCallback(() => rh.cumplimiento().then(setD).catch((e) => setError(e.message)), []);
  useEffect(() => { cargar(); }, [cargar]);

  if (!d) return <p>{error ?? 'Cargando…'}</p>;
  const e = d.empresa;
  const obligacion = e.voluntaria ? 'Para tu tamaño el registro electrónico es voluntario.'
    : e.obligatoria_hoy ? `Obligatorio desde el ${fechaCorta(e.desde)}.`
      : `Obligatorio a partir del ${fechaCorta(e.desde)}: faltan ${e.dias_restantes} días.`;
  const ir = (p) => (p.ancla ? document.getElementById(p.ancla)?.scrollIntoView({ behavior: 'smooth' }) : onIr(p.seccion));

  return (
    <div className="cumplimiento">
      <section className="tarjeta">
        <h2>Cumplimiento STPS</h2>
        <p><strong>{e.etiqueta}</strong> ({e.rango}, {e.conteo} trabajadores{e.criterio === 'centro' ? ', contados por centro de trabajo' : ''}). {obligacion}</p>
        <p className={d.bitacora.integra ? 'tenue' : 'error'}>
          {d.bitacora.integra
            ? `Bitácora íntegra: ${d.bitacora.eventos} eventos verificados; nada se alteró ni se borró.`
            : `La verificación de la bitácora encontró ${d.bitacora.problemas} alteraciones. Revísalas en «Expediente y nómina».`}
        </p>
      </section>

      <div className="indicadores">
        <Barra titulo="Con CURP y puesto" pct={d.porcentajes.curp_y_puesto} nota={`de ${d.totales.activos} activos`} />
        <Barra titulo="Convenio firmado" pct={d.porcentajes.convenio} nota={`de ${d.totales.registran} que registran`} />
        <Barra titulo="Capacitados" pct={d.porcentajes.capacitacion} nota={`de ${d.totales.registran} que registran`} />
        <Barra titulo="Contrato ajustado" pct={d.porcentajes.contrato} nota={`de ${d.totales.registran} que registran`} />
        <div className="indicador">
          <span>Aclaraciones pendientes</span>
          <strong>{d.aclaraciones.pendientes}</strong>
          <small>{d.aclaraciones.pendientes ? `la más antigua lleva ${d.aclaraciones.mas_antigua_dias_habiles} días hábiles` : 'ninguna'}</small>
        </div>
      </div>

      <section className="tarjeta">
        <h2>Pendientes</h2>
        {d.pendientes.length === 0 ? <p className="tenue">Nada pendiente. ✓</p> : (
          <ul className="pendientes-stps">
            {d.pendientes.map((p) => (
              <li key={p.codigo}>
                <div>
                  <strong>{p.titulo}: {p.cuantos}</strong>
                  {p.nombres.length > 0 && <small className="tenue">{p.nombres.join(', ')}{p.cuantos > p.nombres.length ? '…' : ''}</small>}
                </div>
                <button className="boton-secundario" onClick={() => ir(p)}>{p.accion}</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Capacitacion d={d} onListo={(m) => { onAviso(m); cargar(); }} />
      <Trabajadores d={d} onListo={(m) => { onAviso(m); cargar(); }} />
    </div>
  );
}

function Capacitacion({ d, onListo }) {
  const [f, setF] = useState({ fecha: hoy(), instructor: '', tema: 'Uso del registro electrónico de jornada' });
  const [asistentes, setAsistentes] = useState(() => new Set());
  const [lista, setLista] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const personas = d.trabajadores.filter((t) => t.registra);
  const marcar = (id) => setAsistentes((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function guardar(ev) {
    ev.preventDefault();
    setOcupado(true); setError(null);
    try {
      const r = await rh.capacitacionPresencial({ ...f, asistentes: [...asistentes], ...(lista ? { evidencia: lista.dataUrl } : {}) });
      setAsistentes(new Set()); setLista(null);
      onListo(`Capacitación presencial registrada: ${r.asistentes} ${r.asistentes === 1 ? 'asistente' : 'asistentes'}.`);
    } catch (err) { setError(err.message); }
    setOcupado(false);
  }

  return (
    <section className="tarjeta" id="capacitacion">
      <h2>Capacitación</h2>
      <p className="tenue">Cada trabajador puede tomar la guía corta en la tablet («Cómo usar el registro») o en Mi checador y confirmarla con su PIN o su NIP:
        queda su constancia con fecha, canal y versión de la guía ({d.guia.version}). Si la capacitación fue en persona, regístrala aquí.</p>
      <form className="formulario" onSubmit={guardar}>
        <div className="registro-alterno-hoja">
          <label>Fecha<input type="date" required max={hoy()} value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} /></label>
          <label>Quién la impartió<input required maxLength={120} value={f.instructor} onChange={(e) => setF({ ...f, instructor: e.target.value })} /></label>
          <label>Tema<input maxLength={200} value={f.tema} onChange={(e) => setF({ ...f, tema: e.target.value })} /></label>
          <label>Lista de asistencia firmada (opcional)
            <input type="file" accept="image/*,application/pdf" onChange={async (e) => {
              const a = e.target.files?.[0];
              if (!a) return;
              try { setLista({ nombre: a.name, dataUrl: await leerHoja(a) }); setError(null); } catch (err) { setLista(null); setError(err.message); e.target.value = ''; }
            }} />
          </label>
        </div>
        <fieldset className="asistentes">
          <legend>Asistentes ({asistentes.size})
            <button type="button" className="enlace" onClick={() => setAsistentes(new Set(asistentes.size === personas.length ? [] : personas.map((t) => t.id)))}>
              {asistentes.size === personas.length ? 'Quitar todos' : 'Marcar todos'}
            </button>
          </legend>
          {personas.map((t) => (
            <label key={t.id} className={asistentes.has(t.id) ? 'activo' : ''}>
              <input type="checkbox" checked={asistentes.has(t.id)} onChange={() => marcar(t.id)} /> {t.nombre}
            </label>
          ))}
        </fieldset>
        {error && <p className="error">{error}</p>}
        <div className="acciones"><button className="boton" disabled={ocupado || !asistentes.size}>{ocupado ? 'Guardando…' : 'Registrar capacitación presencial'}</button></div>
      </form>
      {d.capacitaciones.length > 0 && (
        <div className="tabla-scroll">
          <table>
            <thead><tr><th>Fecha</th><th>Impartió</th><th>Asistentes</th><th>Lista</th><th>Registró</th></tr></thead>
            <tbody>
              {d.capacitaciones.map((c) => (
                <tr key={c.evento}>
                  <td>{fechaCorta(c.fecha)}</td><td>{c.instructor}</td><td>{c.asistentes}</td>
                  <td>{c.lista ? <button className="enlace" onClick={() => rh.verEvidencia(c.evento)}>Ver</button> : '-'}</td><td>{c.registrado_por}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Trabajadores({ d, onListo }) {
  const [editando, setEditando] = useState(null);
  return (
    <section className="tarjeta" id="trabajadores">
      <h2>Por trabajador</h2>
      <p className="tenue">Contrato ajustado al registro electrónico: registra la fecha del contrato o convenio modificatorio y, si quieres, el archivo.
        Cláusula sugerida para el contrato: [TEXTO LEGAL PENDIENTE – ABOGADO]. El aviso de privacidad vigente es la versión {d.aviso_vigente}; la aceptada sale de la firma del convenio.</p>
      <div className="tabla-scroll">
        <table className="tabla-cumplimiento">
          <thead><tr><th>Trabajador</th><th>CURP y puesto</th><th>Convenio</th><th>Aviso de privacidad</th><th>Capacitación</th><th>Contrato</th></tr></thead>
          <tbody>
            {d.trabajadores.map((t) => (
              <tr key={t.id}>
                <td>{t.nombre}</td>
                <td className={t.curp && t.puesto ? '' : 'falta'}>{t.curp && t.puesto ? '✓' : [!t.curp && 'falta CURP', !t.puesto && 'falta puesto'].filter(Boolean).join(', ')}</td>
                {!t.registra ? <td colSpan={4} className="tenue">Exento: no registra</td> : (
                  <>
                    <td className={t.convenio === 'firmado' ? '' : 'falta'}>{CONVENIO[t.convenio] ?? t.convenio}</td>
                    <td className={t.aviso && !t.aviso.vigente ? 'falta' : ''}>{t.aviso ? `${t.aviso.version}${t.aviso.vigente ? '' : ' (anterior)'}` : '-'}</td>
                    <td className={t.capacitacion ? '' : 'falta'}>{t.capacitacion
                      ? `${fechaCorta(t.capacitacion.fecha)} · ${t.capacitacion.modalidad === 'presencial' ? 'presencial' : t.capacitacion.canal === 'tablet' ? 'tablet' : 'Mi checador'}`
                      : 'Pendiente'}</td>
                    <td className={t.contrato?.ajustado ? '' : 'falta'}>
                      {t.contrato?.ajustado ? `Ajustado ${fechaCorta(t.contrato.fecha)}` : 'Pendiente'}
                      {t.contrato?.archivo && <> · <button className="enlace" onClick={() => rh.verEvidencia(t.contrato.evento)}>Ver</button></>}
                      {' '}<button className="boton-secundario boton-chico" onClick={() => setEditando(editando === t.id ? null : t.id)}>{t.contrato?.ajustado ? 'Cambiar' : 'Registrar'}</button>
                      {editando === t.id && <Contrato t={t} onListo={(m) => { setEditando(null); onListo(m); }} />}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Contrato({ t, onListo }) {
  const [ajustado, setAjustado] = useState(true);
  const [fecha, setFecha] = useState(t.contrato?.fecha ?? hoy());
  const [archivo, setArchivo] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  async function guardar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try {
      await rh.contrato(t.id, { ajustado, ...(ajustado ? { fecha } : {}), ...(archivo ? { evidencia: archivo.dataUrl } : {}) });
      onListo(ajustado ? `Contrato de ${t.nombre} registrado como ajustado.` : `Contrato de ${t.nombre} marcado como pendiente.`);
    } catch (err) { setError(err.message); setOcupado(false); }
  }
  return (
    <form className="formulario contrato-form" onSubmit={guardar}>
      <label className="casilla"><input type="checkbox" checked={ajustado} onChange={(e) => setAjustado(e.target.checked)} /> Ajustado al registro electrónico</label>
      {ajustado && <label>Fecha del contrato<input type="date" required max={hoy()} value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>}
      <label>Archivo (opcional)
        <input type="file" accept="image/*,application/pdf" onChange={async (e) => {
          const a = e.target.files?.[0];
          if (!a) return;
          try { setArchivo({ dataUrl: await leerHoja(a) }); setError(null); } catch (err) { setArchivo(null); setError(err.message); }
        }} />
      </label>
      {error && <p className="error">{error}</p>}
      <button className="boton" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar'}</button>
    </form>
  );
}
