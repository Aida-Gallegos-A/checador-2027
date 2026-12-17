// Alta, cambios, PIN y baja de empleados. Cada movimiento queda en la bitácora.
import { useEffect, useState } from 'react';
import { fechaConAnio, fechaCorta, MODALIDADES, MOTIVOS_EXENCION, rh } from '../api.js';
import ImportarEmpleados from './ImportarEmpleados.jsx';
import CompartirEnlace from '../components/CompartirEnlace.jsx';
import VincularCelular from '../components/VincularCelular.jsx';

const JORNADAS = { diurna: 'Diurna (8 h)', nocturna: 'Nocturna (7 h)', mixta: 'Mixta (7.5 h)' };
const VACIO = { numero: '', nombre: '', curp: '', centro_id: '', exento: false, motivo_exencion: '', detalle_exencion: '', registro_voluntario: true, puesto: '', telefono: '', modalidad: 'presencial', tipo_jornada: 'diurna', hora_entrada: '', dias_descanso: '0', fecha_ingreso: '', pin: '', enviar_convenio: true };
// Lunes primero, como se lee la semana. El número es el día (0 = domingo).
const DIAS = [[1, 'Lun', 'lunes'], [2, 'Mar', 'martes'], [3, 'Mié', 'miércoles'], [4, 'Jue', 'jueves'], [5, 'Vie', 'viernes'], [6, 'Sáb', 'sábado'], [0, 'Dom', 'domingo']];
const listaDescanso = (t) => (t ? t.split(',').map(Number) : []);
/** "0,6" → "sáb y dom" para la tabla. */
const textoDescanso = (t) => {
  const l = listaDescanso(t);
  const n = DIAS.filter(([k]) => l.includes(k)).map(([, c]) => c.toLowerCase());
  return n.length ? `descansa ${n.length > 1 ? `${n.slice(0, -1).join(', ')} y ${n.at(-1)}` : n[0]}` : 'sin días fijos de descanso';
};
const ESTADO_CONVENIO = { firmado: 'Firmado', pendiente: 'Pendiente', rechazado: 'Tiene dudas', sin_enviar: 'Sin enviar' };
const CLASE_CONVENIO = { firmado: 'firmada', pendiente: 'pendiente', rechazado: 'objetada', sin_enviar: 'sin_enviar' };

/** Texto del aviso con el enlace de demo para abrir la firma (en producción no se muestra). */
const enlaceDemo = (c) => (c?.codigo_demo ? <> · Demo: <a href={'#/convenio/' + c.convenio_id} target="_blank" rel="noreferrer">abrir convenio</a> con el código <strong>{c.codigo_demo}</strong></> : null);

export default function Empleados({ empresa, version, onCambio, onAviso }) {
  const [lista, setLista] = useState(null);
  const [importando, setImportando] = useState(false);
  const [form, setForm] = useState(null); // null | { modo: 'alta' | 'editar', datos }
  const [verBajas, setVerBajas] = useState(false);
  const [error, setError] = useState(null);
  const [convenios, setConvenios] = useState(null);
  const [enlace, setEnlace] = useState(null);
  const [vincular, setVincular] = useState(null);
  const [centros, setCentros] = useState([]);

  const cargar = () => Promise.all([rh.empleados(), rh.convenios(), rh.centros()])
    .then(([l, c, ct]) => { setLista(l); setConvenios(c); setCentros(ct); })
    .catch((e) => setError(e.message));
  useEffect(() => { cargar(); }, [version]); // también cuando se completan datos desde el aviso de la STPS

  const listo = async (mensaje) => { setForm(null); setError(null); await cargar(); onCambio(); onAviso(mensaje); };

  async function guardar(e) {
    e.preventDefault();
    const d = form.datos;
    try {
      if (form.modo === 'alta') {
        const r = await rh.altaEmpleado({ ...d, pin: d.pin || undefined });
        await listo(<span>{r.nombre} dado de alta. PIN para el kiosco: <strong className="pin-grande">{r.pin}</strong> (anótalo: no se vuelve a mostrar).
          {r.convenio && <> Su convenio quedó listo para firmar en la tablet o en Mi checador{enlaceDemo(r.convenio)}.</>}</span>);
      } else {
        await rh.editarEmpleado(d.id, {
          nombre: d.nombre, curp: d.curp, puesto: d.puesto, centro_id: d.centro_id ?? '', telefono: d.telefono,
          exento: Boolean(d.exento), motivo_exencion: d.motivo_exencion ?? '', detalle_exencion: d.detalle_exencion ?? '', registro_voluntario: d.registro_voluntario !== false, modalidad: d.modalidad, tipo_jornada: d.tipo_jornada,
          hora_entrada: d.hora_entrada ?? '', dias_descanso: d.dias_descanso ?? '', fecha_ingreso: d.fecha_ingreso ?? '', sin_evidencia: Boolean(d.sin_evidencia),
        });
        await listo(`Cambios de ${d.nombre} guardados.`);
      }
    } catch (err) { setError(err.message); }
  }

  async function cambiarPin(emp) {
    if (!confirm(`¿Generar un PIN nuevo para ${emp.nombre}? El anterior dejará de funcionar.`)) return;
    try {
      const r = await rh.nuevoPin(emp.id);
      onAviso(<span>Nuevo PIN de {emp.nombre}: <strong className="pin-grande">{r.pin}</strong> (anótalo: no se vuelve a mostrar).</span>);
    } catch (err) { setError(err.message); }
  }

  async function desvincularCelular(emp) {
    if (!confirm(`¿Desvincular el celular de ${emp.nombre} (${emp.celular.descripcion})? Dejará de recibir avisos y no podrá firmar ni registrar desde ahí hasta que lo vincules de nuevo.`)) return;
    try {
      await rh.desvincularCelular(emp.id);
      await cargar();
      onAviso(`Celular de ${emp.nombre} desvinculado. Quedó en la bitácora.`);
    } catch (err) { setError(err.message); }
  }

  async function restablecerNip(emp) {
    if (!confirm(`¿Restablecer el NIP de firma de ${emp.nombre}? El actual deja de servir y se genera una clave temporal para que elija uno nuevo.`)) return;
    try {
      const r = await rh.restablecerNip(emp.id);
      await cargar();
      onAviso(<span>Clave temporal de {emp.nombre}: <strong className="clave-temporal">{r.clave}</strong> (entrégasela en persona; vale 72 horas y una sola vez).
        Con ella elige su nuevo NIP al abrir su enlace de firma. También puede crearlo en la tablet con su PIN. Tú no verás su NIP.</span>);
    } catch (err) { setError(err.message); }
  }

  async function cambiarActivo(emp) {
    const motivo = emp.activo
      ? prompt(`Motivo de la baja de ${emp.nombre} (renuncia, despido, fin de contrato…):`)
      : prompt(`Motivo de la reactivación de ${emp.nombre}:`);
    if (motivo === null) return;
    try {
      await rh.editarEmpleado(emp.id, { activo: !emp.activo, motivo });
      await listo(emp.activo
        ? `${emp.nombre} dado de baja. Sus registros se conservan (al menos un año después del término de la relación laboral).`
        : `${emp.nombre} reactivado.`);
    } catch (err) { setError(err.message); }
  }

  async function enviarConvenio(ids) {
    try {
      const r = await rh.enviarConvenios(ids ? { empleado_ids: ids } : {});
      await cargar();
      onAviso(<span>
        {r.enviados.length ? `Convenio listo para firmar: ${r.enviados.map((x) => x.empleado).join(', ')}.` : 'No había a quién enviar.'}
        {r.omitidos.length > 0 && ` No se envió a: ${r.omitidos.map((o) => `${o.empleado} (${o.motivo.toLowerCase()})`).join(', ')}.`}
        {r.enviados.length === 1 && enlaceDemo(r.enviados[0])}
      </span>);
    } catch (err) { setError(err.message); }
  }

  async function convenioEnTablet(emp) {
    try {
      await rh.convenioTablet(emp.id);
      await cargar();
      onAviso(`Listo: la próxima vez que ${emp.nombre} cheque en la tablet le aparecerá su convenio para leerlo y firmarlo con su PIN. También puede tocar «Tengo algo por firmar» en la tablet ahora mismo.`);
    } catch (err) { setError(err.message); }
  }

  async function recordarConvenio(c, nombre) {
    try {
      const r = await rh.recordarConvenio(c.convenio_id);
      await cargar();
      onAviso(<span>Recordatorio {r.numero} enviado a {nombre}{enlaceDemo({ ...r, convenio_id: c.convenio_id })}.</span>);
    } catch (err) { setError(err.message); }
  }

  if (!lista || !convenios) return <p>{error ?? 'Cargando…'}</p>;
  const visibles = lista.filter((e) => verBajas || e.activo);
  const bajas = lista.filter((e) => !e.activo).length;
  const conv = new Map(convenios.convenios.map((c) => [c.empleado.id, c]));
  const porEnviar = convenios.convenios.filter((c) => c.estado === 'sin_enviar').length;
  const firmados = convenios.convenios.filter((c) => c.estado === 'firmado').length;
  const FALTA = { rfc: 'RFC', domicilio: 'domicilio', correo_privacidad: 'correo para derechos ARCO' };

  return (
    <>
      <div className="acciones acciones-entre">
        <div className="acciones-grupo">
          <button className="boton" onClick={() => { setError(null); setForm({ modo: 'alta', datos: { ...VACIO } }); }}>+ Dar de alta</button>
          <button className="boton-secundario" onClick={() => setImportando(true)}>Importar desde Excel</button>
        </div>
        {bajas > 0 && (
          <label className="casilla"><input type="checkbox" checked={verBajas} onChange={(e) => setVerBajas(e.target.checked)} /> Mostrar bajas ({bajas})</label>
        )}
      </div>
      {error && !form && <p className="error">{error}</p>}

      {convenios.empresa_incompleta.length > 0 && (
        <p className="nota-alerta">
          Falta capturar el {convenios.empresa_incompleta.map((k) => FALTA[k]).join(', ')} de la empresa en la pestaña <strong>Empresa</strong>.
          El aviso de privacidad que firman los trabajadores lo necesita.
        </p>
      )}
      <div className="franja-convenio">
        <span><strong>Convenio de registro electrónico:</strong> {firmados} de {convenios.convenios.length} firmados.
          <span className="tenue"> Es la constancia de que el trabajador aceptó el registro electrónico de su jornada.</span></span>
        {porEnviar > 0 && <button className="boton-secundario" onClick={() => enviarConvenio()}>Preparar convenio para {porEnviar} sin convenio</button>}
      </div>

      <div className="tabla-scroll">
        <table>
          <thead><tr><th>No.</th><th>Nombre</th><th>Modalidad</th><th>Jornada</th><th>Teléfono</th><th>Celular y NIP</th><th>Convenio</th><th /></tr></thead>
          <tbody>
            {visibles.map((e) => (
              <tr key={e.id} className={e.activo ? '' : 'fila-baja'}>
                <td>{e.numero}</td>
                <td><strong>{e.nombre}</strong>{!e.activo && <span className="estado estado-sin_enviar"> Baja</span>}
                  {!e.activo && e.conservar_hasta && <><br /><small className="tenue conservar">{e.baja_en ? `Baja el ${fechaConAnio(e.baja_en)} · ` : ''}se conserva hasta el {fechaConAnio(e.conservar_hasta)}</small></>}
                  <br /><span className="tenue">{e.puesto ?? <span className="texto-alerta">Sin puesto</span>}</span>
                  <br /><small className={e.curp ? 'tenue mono' : 'texto-alerta'}>{e.curp ?? 'Sin CURP'}</small>
                  {centros.length > 1 && e.centro_id && <><br /><small className="tenue">{centros.find((c) => c.id === e.centro_id)?.nombre}</small></>}
                  {e.exento && <><br /><span className="estado estado-nom" title={MOTIVOS_EXENCION[e.motivo_exencion] ?? ''}>Exento · {e.registro_voluntario ? 'registra voluntario' : 'no registra'}</span></>}</td>
                <td>{MODALIDADES[e.modalidad]}</td>
                <td>{JORNADAS[e.tipo_jornada]}{e.hora_entrada ? <><br /><span className="tenue">entra {e.hora_entrada}</span></> : ''}
                  <br /><span className="tenue">{textoDescanso(e.dias_descanso)}</span>
                  {e.activo && <><br /><span className={e.vacaciones?.disponibles < 0 ? 'texto-alerta' : 'tenue'}>{e.vacaciones ? `vacaciones: ${e.vacaciones.disponibles} días` : 'sin fecha de ingreso'}</span></>}</td>
                <td>{e.telefono ?? <span className="tenue">—</span>}</td>
                <td>{e.activo && <>
                  {e.celular ? <span title={`Vinculado el ${new Date(e.celular.desde).toLocaleDateString('es-MX')}`}>{e.celular.descripcion}{e.celular.notificaciones ? ' · avisos' : ''}</span> : <span className="tenue">Sin celular</span>}
                  <br /><small className={e.tiene_nip ? '' : 'tenue'}>NIP {e.tiene_nip ? 'creado' : 'sin crear'}</small>
                </>}</td>
                <td>
                  {e.activo && (() => {
                    const c = conv.get(e.id) ?? { estado: 'sin_enviar' };
                    return (
                      <>
                        <span className={`estado estado-${CLASE_CONVENIO[c.estado]}`} title={c.motivo ?? ''}>{ESTADO_CONVENIO[c.estado]}</span>
                        {c.recordatorios > 0 && <small className="tenue"> {c.recordatorios} rec.</small>}
                        {c.motivo && <p className="objecion">“{c.motivo}”</p>}
                        <div>
                          {c.estado === 'pendiente' && <button className="enlace" onClick={() => recordarConvenio(c, e.nombre)}>Recordar</button>}
                          {(c.estado === 'sin_enviar' || c.estado === 'rechazado') && (
                            <button className="enlace" onClick={() => enviarConvenio([e.id])}>{c.estado === 'rechazado' ? 'Preparar de nuevo' : 'Preparar convenio'}</button>
                          )}
                          {c.estado !== 'firmado' && <button className="enlace" onClick={() => convenioEnTablet(e)}>Firmar convenio en tablet</button>}
                          {c.estado === 'pendiente' && <button className="enlace" onClick={() => setEnlace({ tipo: 'convenio', referencia: c.convenio_id, nombre: e.nombre })}>Enlace de firma</button>}
                        </div>
                      </>
                    );
                  })()}
                </td>
                <td className="celda-acciones">
                  {e.activo && <button className="enlace" onClick={() => { setError(null); setForm({ modo: 'editar', datos: { ...e, curp: e.curp ?? '', puesto: e.puesto ?? '', telefono: e.telefono ?? '', centro_id: e.centro_id ?? '', tenia_curp: Boolean(e.curp), tenia_puesto: Boolean(e.puesto) } }); }}>Editar</button>}
                  {e.activo && <button className="enlace" onClick={() => cambiarPin(e)}>Nuevo PIN</button>}
                  {e.activo && <button className="enlace" onClick={() => restablecerNip(e)}>Restablecer NIP</button>}
                  {e.activo && <button className="enlace" onClick={() => setVincular(e)}>{e.celular ? 'Cambiar celular' : 'Vincular celular'}</button>}
                  {e.celular && <button className="enlace" onClick={() => desvincularCelular(e)}>Desvincular celular</button>}
                  <button className="enlace" onClick={() => cambiarActivo(e)}>{e.activo ? 'Dar de baja' : 'Reactivar'}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="tenue">El convenio y la semana se pueden firmar en la tablet con el PIN y foto. El teléfono sirve para enviarle un enlace cuando no pasa por la tablet.</p>

      {vincular && <VincularCelular empleado={vincular} onCerrar={() => { setVincular(null); cargar(); }} />}
      {enlace && <CompartirEnlace {...enlace} onCerrar={() => { setEnlace(null); cargar(); }} />}

      {importando && (
        <ImportarEmpleados empresa={empresa} onCerrar={() => setImportando(false)} onImportado={() => { cargar(); onCambio(); }} />
      )}

      {form && (
        <div className="modal-fondo" onClick={() => setForm(null)}>
          <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Empleado">
            <header className="modal-cabeza">
              <h2>{form.modo === 'alta' ? 'Alta de empleado' : `Editar a ${form.datos.nombre}`}</h2>
              <button className="cerrar" onClick={() => setForm(null)} aria-label="Cerrar">×</button>
            </header>
            <FormEmpleado form={form} setForm={setForm} onSubmit={guardar} error={error} centros={centros} />
            {form.modo === 'editar' && <SaldoVacaciones empleado={form.datos} onCambio={cargar} onAviso={onAviso} />}
          </div>
        </div>
      )}
    </>
  );
}

function FormEmpleado({ form, setForm, onSubmit, error, centros }) {
  const d = form.datos;
  const set = (k) => (e) => setForm({ ...form, datos: { ...d, [k]: e.target.value } });
  const alta = form.modo === 'alta';
  return (
    <form className="formulario" onSubmit={onSubmit}>
      <div className="dos-columnas">
        <label>Número de empleado
          <input required value={d.numero} onChange={set('numero')} disabled={!alta} placeholder="005" />
        </label>
        <label>Teléfono celular
          <input value={d.telefono} onChange={set('telefono')} inputMode="tel" placeholder="55 1234 5678" />
        </label>
      </div>
      <label>Nombre completo<input required value={d.nombre} onChange={set('nombre')} autoFocus /></label>
      <div className="dos-columnas">
        <label>CURP
          <input required={alta || d.tenia_curp} value={d.curp ?? ''} maxLength={18} autoCapitalize="characters" spellCheck={false} className="mono"
            onChange={(e) => setForm({ ...form, datos: { ...d, curp: e.target.value.toUpperCase().replace(/\s/g, '') } })} placeholder="18 caracteres" />
          <small className="tenue">Está en su acta de nacimiento o en gob.mx/curp. La pide la STPS.</small>
        </label>
        <label>Puesto o categoría
          <input required={alta || d.tenia_puesto} value={d.puesto} onChange={set('puesto')} placeholder="Guardia, chofer, analista…" />
        </label>
      </div>
      <fieldset className="clasificacion-registro">
        <legend>Registro electrónico de jornada</legend>
        <div className="chips">
          <button type="button" className={`chip ${!d.exento ? 'activo' : ''}`} aria-pressed={!d.exento} onClick={() => setForm({ ...form, datos: { ...d, exento: false } })}>Obligado</button>
          <button type="button" className={`chip ${d.exento ? 'activo' : ''}`} aria-pressed={Boolean(d.exento)} onClick={() => setForm({ ...form, datos: { ...d, exento: true } })}>Exento</button>
        </div>
        {d.exento && (
          <>
            <label>Motivo de la exención
              <select required value={d.motivo_exencion ?? ''} onChange={set('motivo_exencion')}>
                <option value="">Elige el motivo…</option>
                {Object.entries(MOTIVOS_EXENCION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {d.motivo_exencion === 'otro' && (
              <label>¿Qué trabajo especial?<input required value={d.detalle_exencion ?? ''} onChange={set('detalle_exencion')} placeholder="Deportista profesional, trabajo a domicilio…" /></label>
            )}
            <label className="casilla">
              <input type="checkbox" checked={d.registro_voluntario !== false} onChange={(e) => setForm({ ...form, datos: { ...d, registro_voluntario: e.target.checked } })} />
              Sigue registrando su jornada de forma voluntaria
            </label>
            <small className="tenue">La exención es solo del registro electrónico: los límites de jornada, descansos y horas extra siguen aplicando. Si registra, sus horas cuentan igual y los reportes lo marcan como voluntario. Si no, la tablet y Mi checador no le dejarán checar.</small>
          </>
        )}
      </fieldset>
      {centros.length > 1 && (
        <label>Centro de trabajo
          <select value={d.centro_id ?? ''} onChange={set('centro_id')}>
            <option value="">Sin asignar</option>
            {centros.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.registro_patronal ? ` · reg. patronal ${c.registro_patronal}` : ''}</option>)}
          </select>
          <small className="tenue">Sirve para su registro patronal y para contar trabajadores por centro.</small>
        </label>
      )}
      <div className="dos-columnas">
        <label>Modalidad
          <select value={d.modalidad} onChange={set('modalidad')}>
            {Object.entries(MODALIDADES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>Tipo de jornada
          <select value={d.tipo_jornada} onChange={set('tipo_jornada')}>
            {Object.entries(JORNADAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      <label>Fecha de ingreso (para su antigüedad y vacaciones)
        <input type="date" value={d.fecha_ingreso ?? ''} max={new Date().toLocaleDateString('en-CA')} onChange={set('fecha_ingreso')} />
        <small className="tenue">Con ella se calculan los días de vacaciones que le tocan según la ley (12 el primer año y suben con la antigüedad).</small>
      </label>
      <label>Hora de entrada (para calcular retardos)
        <input type="time" value={d.hora_entrada ?? ''} onChange={set('hora_entrada')} />
        <small className="tenue">Déjala vacía si no tiene horario fijo (turnos rotativos, campo): así no se le marcan retardos.</small>
      </label>
      <fieldset className="dias-descanso">
        <legend>Días de descanso</legend>
        <div className="chips">
          {DIAS.map(([k, corto, largo]) => {
            const marcados = listaDescanso(d.dias_descanso);
            const activo = marcados.includes(k);
            return (
              <button key={k} type="button" className={`chip ${activo ? 'activo' : ''}`} aria-pressed={activo} title={largo}
                onClick={() => setForm({ ...form, datos: { ...d, dias_descanso: (activo ? marcados.filter((x) => x !== k) : [...marcados, k]).sort().join(',') } })}>
                {corto}
              </button>
            );
          })}
        </div>
        {listaDescanso(d.dias_descanso).length === 0
          ? <small className="texto-alerta">Sin días fijos: la app no dará por hecho cuándo descansa (útil en turnos rotativos). Recuerda que la ley pide al menos un día de descanso por cada seis trabajados (LFT art. 69); si trabaja los 7 días de una semana, te avisaremos.</small>
          : <small className="tenue">Ese día no se le marcan faltas ni retardos. Si trabaja en su descanso, te avisamos: se paga doble además de su salario (LFT art. 73).</small>}
      </fieldset>
      {!alta && (
        <label className="casilla">
          <input type="checkbox" checked={Boolean(d.sin_evidencia)} onChange={(e) => setForm({ ...form, datos: { ...d, sin_evidencia: e.target.checked } })} />
          Retiró su consentimiento: registrar sin foto ni ubicación
        </label>
      )}
      {alta && (
        <label>PIN para el kiosco (opcional)
          <input value={d.pin} onChange={(e) => setForm({ ...form, datos: { ...d, pin: e.target.value.replace(/\D/g, '').slice(0, 4) } })}
            inputMode="numeric" placeholder="Vacío = se genera uno al azar" />
        </label>
      )}
      {alta && (
        <label className="casilla">
          <input type="checkbox" checked={d.enviar_convenio} onChange={(e) => setForm({ ...form, datos: { ...d, enviar_convenio: e.target.checked } })} />
          Dejar listos su convenio y aviso de privacidad para que los firme (en la tablet o en Mi checador)
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <div className="acciones">
        <button className="boton">{alta ? 'Dar de alta' : 'Guardar cambios'}</button>
        <button type="button" className="boton-secundario" onClick={() => setForm(null)}>Cancelar</button>
      </div>
    </form>
  );
}

/** Saldo de vacaciones del empleado y ajuste (por ejemplo, días que ya tomó antes de usar el sistema). */
function SaldoVacaciones({ empleado, onCambio, onAviso }) {
  const [v, setV] = useState(null);
  const [ajuste, setAjuste] = useState(null); // { disponibles, motivo }
  const [error, setError] = useState(null);
  useEffect(() => { rh.vacaciones(empleado.id).then(setV).catch((e) => setError(e.message)); }, [empleado.id]);

  async function guardar(e) {
    e.preventDefault();
    try {
      const r = await rh.ajustarVacaciones(empleado.id, { disponibles: Number(ajuste.disponibles), motivo: ajuste.motivo });
      setV({ ...v, saldo: r.vacaciones });
      setAjuste(null);
      onAviso(`Saldo de vacaciones de ${empleado.nombre}: ${r.vacaciones.disponibles} días. El ajuste quedó en la bitácora.`);
      onCambio();
    } catch (err) { setError(err.message); }
  }

  if (error) return <p className="error">{error}</p>;
  if (!v) return null;
  const s = v.saldo;
  return (
    <section className="tarjeta saldo-vacaciones">
      <h3>Vacaciones</h3>
      {!s ? <p className="tenue">Captura su fecha de ingreso y guarda para calcular su saldo.</p> : (
        <>
          <p><strong className={s.disponibles < 0 ? 'texto-alerta' : ''}>{s.disponibles} días disponibles</strong>
            <span className="tenue"> · {s.anios} {s.anios === 1 ? 'año cumplido' : 'años cumplidos'}: ganó {s.ganados}{s.ajuste ? `, ajuste ${s.ajuste > 0 ? '+' : ''}${s.ajuste}` : ''}, tomó {s.tomados}{s.programados ? `, programados ${s.programados}` : ''}</span></p>
          <p className="tenue">El {fechaCorta(s.proximo.fecha)} cumple {s.anios + 1} {s.anios + 1 === 1 ? 'año' : 'años'} y se le suman {s.proximo.dias} días (LFT art. 76).</p>
          {v.vacaciones.length > 0 && (
            <ul className="registros">
              {v.vacaciones.slice(0, 5).map((x) => <li key={x.id}><span>{x.desde === x.hasta ? fechaCorta(x.desde) : `${fechaCorta(x.desde)} al ${fechaCorta(x.hasta)}`}</span><span className="tenue">{x.motivo ?? ''}</span></li>)}
            </ul>
          )}
          {!ajuste ? (
            <button className="enlace" onClick={() => setAjuste({ disponibles: String(s.disponibles), motivo: '' })}>Ajustar saldo (por ejemplo, días que ya tomó antes de Codiwork)</button>
          ) : (
            <form className="formulario" onSubmit={guardar}>
              <div className="dos-columnas">
                <label>Días disponibles hoy<input type="number" required value={ajuste.disponibles} onChange={(e) => setAjuste({ ...ajuste, disponibles: e.target.value })} /></label>
                <label>Motivo<input required value={ajuste.motivo} onChange={(e) => setAjuste({ ...ajuste, motivo: e.target.value })} placeholder="Saldo al empezar a usar Codiwork" /></label>
              </div>
              <div className="acciones">
                <button className="boton">Guardar saldo</button>
                <button type="button" className="boton-secundario" onClick={() => setAjuste(null)}>Cancelar</button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}
