// Panel de RH: resumen con alertas, correcciones, firmas semanales e integridad/nómina.
import { useCallback, useEffect, useState } from 'react';
import Marca from '../components/Marca.jsx';
import CompartirEnlace from '../components/CompartirEnlace.jsx';
import Empleados from './Empleados.jsx';
import Empresa from './Empresa.jsx';
import Expediente from './Expediente.jsx';
import Equipo from './Equipo.jsx';
import Campo from './Campo.jsx';
import Hoy from './Hoy.jsx';
import Prenomina from './Prenomina.jsx';
import Incidencia from '../components/Incidencia.jsx';
import RegistroAlterno from '../components/RegistroAlterno.jsx';
import Cumplimiento from './Cumplimiento.jsx';
import Exportar from '../components/Exportar.jsx';
import Datos, { AvisoDePago } from './Datos.jsx';
import { Acceso, CambiarContrasena, CambiarCorreo, useSesion } from './Acceso.jsx';
import { AUSENCIAS, CATEGORIAS_CORRECCION, detalleAusencia, ErrorApi, LUGARES, fechaCorta, fechaHora, h, hora, minutosTexto, MODALIDADES, MOTIVO_PERMISO, rh, sumarDias, TIPOS } from '../api.js';
import DatosObligatorios from '../components/DatosObligatorios.jsx';

const SECCIONES = { resumen: 'Resumen', cumplimiento: 'Cumplimiento STPS', hoy: 'Hoy', empleados: 'Empleados', campo: 'Campo', correcciones: 'Correcciones', firmas: 'Firmas semanales', integridad: 'Expediente y nómina', empresa: 'Empresa', equipo: 'Usuarios y kioscos', datos: 'Respaldo y datos' };
const SECCIONES_LIMITADAS = { datos: 'Respaldo y datos', expediente: 'Expediente' };
// Solo estas pestañas muestran una semana; en las demás el selector no aparece.
const CON_SEMANA = new Set(['resumen', 'firmas', 'integridad']);
const ESTADO_FIRMA = { firmada: 'Firmada', pendiente: 'Pendiente', objetada: 'Objetada', sin_enviar: 'Sin enviar', firmada_con_cambios: 'Firmada · hubo cambios', desactualizada: 'Pendiente · hubo cambios' };
const MENSAJE = { aceptado: 'Enviado', enviado: 'Enviado', entregado: 'Entregado', leido: 'Leído', fallido: 'No se entregó', no_enviado: 'No enviado', pendiente: 'Pendiente: se le muestra al checar' };
const CANAL = { push: 'notificación', correo: 'correo', tablet: 'tablet' };
/** Dónde respondió el trabajador (canal guardado en la firma u objeción). */
const RESPONDIO = { tablet: 'Tablet', app: 'Mi checador', enlace: 'Enlace con NIP', enlace_codigo: 'Enlace con código' };

export default function PanelRh() {
  const sesion = useSesion();
  const { usuario } = sesion;
  if (usuario === undefined) return <main className="inicio"><p className="tenue">Cargando…</p></main>;
  if (!usuario) return <Acceso titulo="Panel de RH" onEntrar={sesion.entrar} />;
  if (usuario.debe_cambiar) return <CambiarContrasena usuario={usuario} obligatorio onListo={sesion.contrasenaCambiada} onCancelar={sesion.salir} />;
  if (usuario.rol === 'plataforma') {
    return (
      <main className="inicio">
        <p className="sobretitulo">Plataforma</p>
        <h1>Tu usuario es de la plataforma</h1>
        <p className="tenue">El panel de RH es para los usuarios de cada empresa. Administra las cuentas desde el panel de plataforma.</p>
        <div className="acciones"><a className="boton" href="#/plataforma">Ir a la plataforma</a><button className="boton-secundario" onClick={sesion.salir}>Salir</button></div>
      </main>
    );
  }
  return <Panel usuario={usuario} onSalir={sesion.salir} onTerminada={sesion.terminada} onCorreo={sesion.correoCambiado} />;
}

function Panel({ usuario, onSalir, onTerminada, onCorreo }) {
  const [seccion, setSeccion] = useState('resumen');
  const [menu, setMenu] = useState(false);
  const [cambiando, setCambiando] = useState(false);
  const [cambiandoCorreo, setCambiandoCorreo] = useState(false);
  const [empresa, setEmpresa] = useState(null);
  const [semana, setSemana] = useState(null);
  const [semanaHoy, setSemanaHoy] = useState(null);
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [version, setVersion] = useState(0);
  const recargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let vigente = true; // si se cambia de semana rápido, solo cuenta la última respuesta
    setCargando(true);
    rh.resumen(semana)
      .then((d) => {
        if (!vigente) return;
        setDatos(d); setError(null);
        if (!semana) { setSemana(d.semana.lunes); setSemanaHoy(d.semana.lunes); }
      })
      .catch((e) => {
        if (!vigente) return;
        if (e instanceof ErrorApi && (e.status === 401 || e.datos?.debe_cambiar)) { onTerminada(); return; }
        if (e.datos?.limitado) { setSeccion((s) => (SECCIONES_LIMITADAS[s] ? s : 'datos')); setError(null); return; }
        setError(e.message);
      })
      .finally(() => { if (vigente) setCargando(false); });
    return () => { vigente = false; };
  }, [semana, version, onTerminada]);
  useEffect(() => { rh.empresa().then(setEmpresa).catch(() => {}); }, [version]);
  const limitado = empresa?.cuenta.panel === 'limitado';
  const secciones = limitado ? SECCIONES_LIMITADAS : SECCIONES;

  return (
    <div className="panel">
      <header className="panel-barra">
        <div className="con-marca">
          <Marca />
          <div>
            <p className="sobretitulo">Panel de RH</p>
            <strong>{datos?.empresa ?? empresa?.nombre ?? '…'}</strong>
          </div>
        </div>
        {semana && CON_SEMANA.has(seccion) && (
          <div className={`selector-semana ${cargando ? 'cargando' : ''}`}>
            <button onClick={() => setSemana(sumarDias(semana, -7))} aria-label="Semana anterior">‹</button>
            <span>{fechaCorta(semana)} – {fechaCorta(sumarDias(semana, 6))}{cargando && <small className="tenue"> · cargando…</small>}</span>
            <button onClick={() => setSemana(sumarDias(semana, 7))} aria-label="Semana siguiente" disabled={!semanaHoy || semana >= semanaHoy}
              title={semana >= semanaHoy ? 'Es la semana actual' : undefined}>›</button>
            {semanaHoy && semana !== semanaHoy && <button className="ir-hoy" onClick={() => setSemana(semanaHoy)}>Ir a esta semana</button>}
          </div>
        )}
        <div className="usuario-menu">
          <button className="usuario-boton" onClick={() => setMenu(!menu)} aria-expanded={menu}>
            <span className="usuario-inicial" aria-hidden="true">{usuario.nombre.trim()[0]?.toUpperCase()}</span>
            <span className="usuario-nombre">{usuario.nombre}</span>
          </button>
          {menu && (
            <div className="usuario-opciones" role="menu">
              <p className="tenue">{usuario.correo}<br />{usuario.rol === 'admin' ? 'Administrador' : 'Recursos Humanos'}</p>
              <button role="menuitem" onClick={() => { setMenu(false); setCambiandoCorreo(true); }}>Cambiar correo</button>
              <button role="menuitem" onClick={() => { setMenu(false); setCambiando(true); }}>Cambiar contraseña</button>
              <button role="menuitem" onClick={onSalir}>Salir</button>
            </div>
          )}
        </div>
      </header>

      {cambiandoCorreo && (
        <div className="modal-fondo" onClick={() => setCambiandoCorreo(false)}>
          <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Cambiar correo">
            <header className="modal-cabeza"><h2>Cambiar correo</h2><button className="cerrar" onClick={() => setCambiandoCorreo(false)} aria-label="Cerrar">×</button></header>
            <CambiarCorreo usuario={usuario} onCancelar={() => setCambiandoCorreo(false)}
              onListo={(c) => { setCambiandoCorreo(false); onCorreo(c); setAviso(`Listo: desde ahora entras con ${c}. Quedó en la bitácora.`); }} />
          </div>
        </div>
      )}

      {cambiando && (
        <div className="modal-fondo" onClick={() => setCambiando(false)}>
          <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Cambiar contraseña">
            <header className="modal-cabeza"><h2>Cambiar contraseña</h2><button className="cerrar" onClick={() => setCambiando(false)} aria-label="Cerrar">×</button></header>
            <CambiarContrasena usuario={usuario} onCancelar={() => setCambiando(false)}
              onListo={() => { setCambiando(false); setAviso('Contraseña actualizada. Se cerraron tus sesiones en otros dispositivos.'); }} />
          </div>
        </div>
      )}

      <nav className="panel-pestanas">
        {Object.entries(secciones).map(([k, v]) => (
          <button key={k} className={seccion === k ? 'activa' : ''} onClick={() => setSeccion(k)}>
            {v}
            {k === 'correcciones' && datos?.indicadores.correcciones_pendientes > 0 && (
              <span className="globo">{datos.indicadores.correcciones_pendientes}</span>
            )}
          </button>
        ))}
      </nav>

      <AvisoDePago cuenta={empresa?.cuenta} />
      {error && <p className="error">{error}</p>}
      {aviso && <div className="aviso" role="status">{aviso}<button onClick={() => setAviso(null)} aria-label="Cerrar">×</button></div>}

      <main className="panel-contenido">
        {(seccion === 'resumen' || seccion === 'empleados') && (
          <DatosObligatorios version={version} onCambio={recargar} onIrAEmpresa={() => setSeccion('empresa')} />
        )}
        {seccion === 'resumen' && datos && <div className={cargando ? 'contenido-cargando' : ''}><Resumen datos={datos} semana={semana} esActual={semana === semanaHoy} onCambio={recargar} onAviso={setAviso} /></div>}
        {seccion === 'cumplimiento' && <Cumplimiento onIr={setSeccion} onAviso={setAviso} />}
        {seccion === 'hoy' && <Hoy onAviso={setAviso} />}
        {seccion === 'empleados' && <Empleados version={version} empresa={datos?.empresa} onCambio={recargar} onAviso={setAviso} />}
        {seccion === 'correcciones' && <><Correcciones version={version} onCambio={recargar} onAviso={setAviso} /><RegistroAlterno usuario={usuario} onCambio={recargar} onAviso={setAviso} /></>}
        {seccion === 'firmas' && semana && <Firmas semana={semana} version={version} onCambio={recargar} onAviso={setAviso} />}
        {seccion === 'integridad' && semana && <Integridad semana={semana} />}
        {seccion === 'empresa' && <Empresa onCambio={recargar} onAviso={setAviso} />}
        {seccion === 'campo' && <Campo onAviso={setAviso} />}
        {seccion === 'datos' && <Datos usuario={usuario} onAviso={setAviso} />}
        {seccion === 'expediente' && <><Expediente /><Exportar /></>}
        {seccion === 'equipo' && <Equipo usuario={usuario} onAviso={setAviso} />}
      </main>
    </div>
  );
}

// ---------- Resumen ----------

function Resumen({ datos, semana, esActual, onCambio, onAviso }) {
  const [detalle, setDetalle] = useState(null);
  const { indicadores: k, semana: s } = datos;
  const sinRegistros = datos.empleados.every((f) => f.semana.dias === 0);
  return (
    <>
      <p className="tenue">
        Regla aplicada: tope de <strong>{s.regla?.topeSemanal} h</strong> semanales y hasta <strong>{s.regla?.extraMaxSemanal} h</strong> extra
        dobles ({s.regla?.anio}).
      </p>
      {sinRegistros && (
        <p className="nota-alerta">No hay registros de nadie en la semana del {fechaCorta(semana)} al {fechaCorta(sumarDias(semana, 6))}. {esActual ? 'Aparecerán en cuanto alguien registre su entrada.' : 'Elige otra semana con las flechas de arriba.'}</p>
      )}
      <div className="indicadores">
        {esActual && <Indicador titulo="Dentro ahora" valor={k.presentes} nota={`${k.vinieron_hoy} vinieron hoy`} />}
        <Indicador titulo="Salidas faltantes" valor={k.salidas_faltantes} alerta={k.salidas_faltantes > 0} />
        <Indicador titulo="Horas extra" valor={h(k.horas_extra)} nota="esta semana" />
        <Indicador titulo="Retardos" valor={k.retardos} nota={`más de ${k.tolerancia_retardo_min} min tarde`} alerta={k.retardos > 0} />
        <Indicador titulo="Semanas firmadas" valor={`${k.semanas_firmadas}/${k.empleados}`} />
        <Indicador titulo="Correcciones" valor={k.correcciones_pendientes} nota="pendientes" alerta={k.correcciones_pendientes > 0} />
      </div>

      {datos.alertas.length > 0 && (
        <section className="tarjeta">
          <h2>Alertas para actuar antes de incumplir</h2>
          <ul className="alertas">
            {datos.alertas.map((a, i) => <li key={i} className={`nivel-${a.nivel}`}>{a.mensaje}</li>)}
          </ul>
        </section>
      )}

      <section className="tarjeta">
        <h2>Horas por persona contra el tope</h2>
        <div className="tabla-scroll">
          <table>
            <thead>
              <tr><th>Trabajador</th><th>Modalidad</th><th>Semana</th><th>Ordinarias</th><th>Extra dobles</th><th>Extra triples</th><th>Retardos</th><th>A distancia (4 sem.)</th><th>Firma</th></tr>
            </thead>
            <tbody>
              {datos.empleados.map((f) => (
                <tr key={f.empleado.id} className="fila-click" onClick={() => setDetalle(f.empleado)}>
                  <td><strong>{f.empleado.nombre}</strong><br /><span className="tenue">{f.empleado.puesto}</span></td>
                  <td>{MODALIDADES[f.empleado.modalidad]}</td>
                  <td><Barra total={f.semana.total} tope={f.semana.regla.topeSemanal} /></td>
                  <td>{h(f.semana.ordinarias)}</td>
                  <td>{h(f.semana.extraDobles)}</td>
                  <td className={f.semana.extraTriples > 0 ? 'texto-critico' : ''}>{h(f.semana.extraTriples)}</td>
                  <td>{!f.empleado.hora_entrada ? <span className="tenue" title="Sin hora de entrada: no se calculan retardos">—</span>
                    : f.semana.retardos ? <span className="texto-alerta">{f.semana.retardos} · {minutosTexto(f.semana.minutosRetardo)}</span> : 0}</td>
                  <td><Remoto r={f.remoto} /></td>
                  <td><Estado estado={f.firma.estado} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {detalle && (
        <DetalleEmpleado empleado={detalle} semana={semana} onCerrar={() => setDetalle(null)}
          onCorreccion={(texto) => { onCambio(); onAviso(texto ?? 'Corrección solicitada. Queda pendiente de aprobación.'); }} />
      )}
    </>
  );
}

function Indicador({ titulo, valor, nota, alerta }) {
  return (
    <div className={`indicador ${alerta ? 'indicador-alerta' : ''}`}>
      <span>{titulo}</span>
      <strong>{valor}</strong>
      {nota && <small>{nota}</small>}
    </div>
  );
}

function Barra({ total, tope }) {
  const pct = Math.min(100, (total / tope) * 100);
  const clase = total > tope ? 'sobre' : total >= tope - 2 ? 'cerca' : '';
  return (
    <div className="barra" title={`${total} de ${tope} h`}>
      <div className="barra-pista"><div className={`barra-relleno ${clase}`} style={{ width: `${pct}%` }} /></div>
      <span>{h(total)} / {tope}</span>
    </div>
  );
}

/** Porcentaje de trabajo a distancia en 4 semanas, con aviso de NOM-037 (más del 40%). */
function Remoto({ r }) {
  if (!r) return <span className="tenue">—</span>;
  return (
    <span title={Object.entries(r.horas_por_lugar).map(([k, v]) => `${LUGARES[k] ?? k}: ${v} h`).join(' · ')}>
      <strong>{r.porcentaje}%</strong>
      {r.aplica_nom037 && <span className="estado estado-nom"> NOM-037</span>}
      <br /><small className="tenue">{diasTexto(r.dias)}</small>
    </span>
  );
}

const DIAS = { oficina: 'oficina', remoto: 'remoto', mixto: 'mixto', campo: 'campo' };
const diasTexto = (dias) => Object.entries(dias ?? {}).filter(([k]) => DIAS[k]).map(([k, v]) => `${v} ${DIAS[k]}`).join(' · ');

function lugaresDia(p = {}) {
  const partes = Object.entries(p).filter(([, v]) => v > 0);
  if (partes.length === 0) return '—';
  return partes.map(([k, v]) => (partes.length > 1 ? `${LUGARES[k] ?? k} ${h(v / 60)}` : LUGARES[k] ?? k)).join(' + ');
}

const Estado = ({ estado }) => <span className={`estado estado-${estado}`}>{ESTADO_FIRMA[estado] ?? estado}</span>;

function DetalleEmpleado({ empleado, semana, onCerrar, onCorreccion }) {
  const [d, setD] = useState(null);
  const [form, setForm] = useState(null);
  const [justificar, setJustificar] = useState(null); // { fecha, motivo, autorizado_por }
  const [incidencia, setIncidencia] = useState(null); // { fecha, tipo }

  async function cancelarIncidencia(a) {
    const motivo = prompt(`¿Por qué se cancela «${AUSENCIAS[a.tipo]}»? Es obligatorio: queda en la bitácora y la incidencia no se borra.`);
    if (motivo === null) return;
    if (!motivo.trim()) { setError('Para cancelar una incidencia escribe por qué se cancela.'); return; }
    try {
      await rh.cancelarIncidencia(a.incidencia, { motivo });
      onCorreccion('Incidencia cancelada. Queda la constancia en la bitácora.');
      setD(await rh.semanaEmpleado(empleado.id, semana));
    } catch (err) { setError(err.message); }
  }
  const [error, setError] = useState(null);
  const [generando, setGenerando] = useState(false);

  async function enviarJustificacion(e) {
    e.preventDefault();
    try {
      await rh.justificar({ empleado_id: empleado.id, fecha: justificar.fecha, motivo: justificar.motivo, ...(justificar.autorizado_por.trim() ? { autorizado_por: justificar.autorizado_por.trim() } : {}) });
      setJustificar(null);
      setError(null);
      onCorreccion('Retardo justificado. La hora real se conserva y ya no cuenta como incidencia.');
      setD(await rh.semanaEmpleado(empleado.id, semana));
    } catch (err) { setError(err.message); }
  }

  async function descargarExpediente() {
    setGenerando(true);
    try {
      let quien = 'RH';
      try { quien = localStorage.getItem('checador.supervisor') || 'RH'; } catch { /* sin almacenamiento */ }
      await rh.expediente({ empleado_id: empleado.id, desde: sumarDias(semana, -21), hasta: sumarDias(semana, 6), generado_por: quien });
    } catch (err) { setError(err.message); }
    setGenerando(false);
  }

  useEffect(() => { rh.semanaEmpleado(empleado.id, semana).then(setD).catch((e) => setError(e.message)); }, [empleado.id, semana]);

  async function enviar(e) {
    e.preventDefault();
    try {
      await rh.solicitarCorreccion({ empleado_id: empleado.id, ...form, hora: new Date(form.hora).toISOString() });
      setForm(null);
      onCorreccion();
      setD(await rh.semanaEmpleado(empleado.id, semana));
    } catch (err) { setError(err.message); }
  }

  const checadas = d?.eventos.filter((e) => e.clase === 'checada' || e.clase === 'correccion_aprobada') ?? [];
  const reemplazadas = new Set(d?.eventos.filter((e) => e.clase === 'correccion_aprobada').map((e) => e.datos.reemplaza) ?? []);

  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={empleado.nombre}>
        <header className="modal-cabeza">
          <div><h2>{empleado.nombre}</h2><span className="tenue">{MODALIDADES[empleado.modalidad]} · jornada {empleado.tipo_jornada}{empleado.hora_entrada ? ` · entra a las ${empleado.hora_entrada}` : ''}</span>
            <div><button className="enlace" onClick={descargarExpediente} disabled={generando}>{generando ? 'Generando expediente…' : 'Expediente PDF de las últimas 4 semanas'}</button></div></div>
          <button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button>
        </header>
        {error && <p className="error">{error}</p>}
        {!d ? <p>Cargando…</p> : (
          <>
            <h3>Jornadas</h3>
            <table>
              <thead><tr><th>Día</th><th>Entrada</th><th>Salida</th><th>Trabajado</th><th>Lugar</th><th>Incidencias</th></tr></thead>
              <tbody>
                {d.jornadas.map((j, i) => (
                  <tr key={i}>
                    <td>{fechaCorta(j.fecha)}</td>
                    <td>{hora(j.entrada)}</td>
                    <td>{j.salida ? hora(j.salida) : <span className="texto-critico">Sin salida</span>}</td>
                    <td>{h(j.minutosTrabajados / 60)}</td>
                    <td>{lugaresDia(j.minutosPorLugar)}</td>
                    <td className="tenue">
                      {j.dia_descanso && <span className="texto-alerta">Trabajó en su descanso (pago doble) · </span>}
                      {j.festivo && <span className="texto-alerta">Trabajó en festivo: {j.festivo} (pago doble) · </span>}
                      {j.retardo_min && (j.justificacion
                        ? <span className="texto-ok" title={`Autorizó ${j.justificacion.autorizado_por}`}>Retardo {minutosTexto(j.retardo_min)} con permiso: “{j.justificacion.motivo}”</span>
                        : <span className="texto-alerta">Retardo {minutosTexto(j.retardo_min)}</span>)}
                      {j.retardo_min && !j.justificacion && !justificar && (
                        <> <button className="enlace" onClick={() => setJustificar({ fecha: j.fecha, motivo: '', autorizado_por: '' })}>Justificar (permiso)</button></>
                      )}
                      {j.retardo_min && j.incidencias.length ? ' · ' : ''}
                      {j.incidencias.join(', ').replaceAll('_', ' ')}
                    </td>
                  </tr>
                ))}
                {(d.ausencias ?? []).filter((a) => !a.trabajo).map((a) => (
                  <tr key={`a-${a.fecha}`} className="fila-ausencia">
                    <td>{fechaCorta(a.fecha)}</td>
                    <td colSpan={4}>
                      <span className={`estado ${a.tipo === 'falta_por_validar' || a.tipo === 'falta_injustificada' ? 'estado-objetada' : 'estado-nom'}`}>{AUSENCIAS[a.tipo]}</span>
                      {detalleAusencia(a) && <span className="tenue"> {detalleAusencia(a)}</span>}
                    </td>
                    <td>
                      {a.tipo === 'falta_por_validar' && <button className="enlace" onClick={() => setIncidencia({ fecha: a.fecha, tipo: 'falta_injustificada' })}>Clasificar</button>}
                      {a.incidencia && <button className="enlace" onClick={() => cancelarIncidencia(a)}>Cancelar</button>}
                    </td>
                  </tr>
                ))}
                {d.jornadas.length === 0 && !(d.ausencias ?? []).length && <tr><td colSpan={6} className="tenue">Sin jornadas esta semana.</td></tr>}
              </tbody>
            </table>
            <button className="boton-secundario" onClick={() => {
              const hoyMX = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
              setIncidencia({ fecha: hoyMX >= semana && hoyMX <= sumarDias(semana, 6) ? hoyMX : semana, tipo: 'vacaciones' });
            }}>Registrar vacaciones o incidencia</button>
            {incidencia && (
              <Incidencia empleado={empleado} fecha={incidencia.fecha} tipo={incidencia.tipo} onCerrar={() => setIncidencia(null)}
                onListo={async (texto) => { setIncidencia(null); onCorreccion(texto); setD(await rh.semanaEmpleado(empleado.id, semana)); }} />
            )}
            {justificar && (
              <form className="formulario" onSubmit={enviarJustificacion}>
                <h3>Justificar el retardo del {fechaCorta(justificar.fecha)}</h3>
                <p className="tenue">La hora real de entrada se conserva y solo se cuentan las horas que trabajó. El retardo queda como «con permiso» y no cuenta como incidencia. Queda constancia en la bitácora.</p>
                <label>Motivo del permiso<input required maxLength={500} value={justificar.motivo} onChange={(e) => setJustificar({ ...justificar, motivo: e.target.value })} placeholder="Cita médica, avisó un día antes" /></label>
                <label>Autorizó<input value={justificar.autorizado_por} onChange={(e) => setJustificar({ ...justificar, autorizado_por: e.target.value })} placeholder="Tu usuario (o escribe quién dio el permiso)" /></label>
                <div className="acciones">
                  <button className="boton">Justificar retardo</button>
                  <button type="button" className="boton-secundario" onClick={() => setJustificar(null)}>Cancelar</button>
                </div>
              </form>
            )}

            <h3>Registros (nada se borra)</h3>
            <ul className="registros">
              {checadas.map((e) => (
                <li key={e.id} className={reemplazadas.has(e.id) ? 'reemplazado' : ''}>
                  <span>{fechaHora(e.hora)}</span>
                  <span>{TIPOS[e.datos.tipo]}{e.datos.lugar && e.datos.lugar !== 'oficina' ? ` · ${LUGARES[e.datos.lugar]}` : ''}</span>
                  <span className="tenue">
                    {e.clase === 'correccion_aprobada' ? `Corrección aprobada por ${e.datos.decidido_por}` : e.datos.origen}
                    {e.datos.evidencia?.foto_sha256 && ' · con foto'}
                    {e.datos.evidencia?.gps && ' · GPS'}
                    {(e.datos.banderas ?? []).length > 0 && ` · ⚠ ${e.datos.banderas.join(', ').replaceAll('_', ' ')}`}
                  </span>
                  {!reemplazadas.has(e.id) && e.clase === 'checada' && (
                    <button className="enlace" onClick={() => setForm({ tipo: e.datos.tipo, reemplaza: e.id, hora: aLocal(e.hora), motivo: '', solicitado_por: '', categoria: 'correccion' })}>Corregir</button>
                  )}
                </li>
              ))}
            </ul>
            {!form && (
              <button className="boton-secundario" onClick={() => setForm({ tipo: 'salida', reemplaza: null, hora: '', motivo: '', solicitado_por: '', categoria: 'olvido' })}>
                Agregar registro faltante
              </button>
            )}
            {form && (
              <form className="formulario" onSubmit={enviar}>
                <h3>{form.reemplaza ? 'Corregir registro' : 'Agregar registro faltante'}</h3>
                <label>Tipo
                  <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                    {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                <label>¿Qué pasó?
                  <select value={form.categoria} onChange={(e) => setForm({ ...form, categoria: e.target.value })}>
                    <option value={form.reemplaza ? 'correccion' : 'olvido'}>{CATEGORIAS_CORRECCION[form.reemplaza ? 'correccion' : 'olvido']}</option>
                    <option value="falla_tecnica">{CATEGORIAS_CORRECCION.falla_tecnica} (la tablet, el celular o el sistema no funcionó)</option>
                  </select>
                </label>
                <label>Hora correcta<input type="datetime-local" required value={form.hora} onChange={(e) => setForm({ ...form, hora: e.target.value })} /></label>
                <label>Motivo<input required value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })} placeholder="Olvidó checar al salir" /></label>
                <label>Solicitado por<input required value={form.solicitado_por} onChange={(e) => setForm({ ...form, solicitado_por: e.target.value })} placeholder={empleado.nombre} /></label>
                <div className="acciones">
                  <button className="boton">Solicitar corrección</button>
                  <button type="button" className="boton-secundario" onClick={() => setForm(null)}>Cancelar</button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Fecha para <input type="datetime-local"> en hora de la Ciudad de México. */
function aLocal(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// ---------- Correcciones ----------

function Correcciones({ version, onCambio, onAviso }) {
  const [lista, setLista] = useState(null);
  const [quien, setQuien] = useState(() => { try { return localStorage.getItem('checador.supervisor') ?? ''; } catch { return ''; } });
  const [error, setError] = useState(null);
  const [comentarios, setComentarios] = useState({});

  useEffect(() => { rh.correcciones().then(setLista).catch((e) => setError(e.message)); }, [version]);

  async function decidir(c, aprobar, justificar = false) {
    const comentario = (comentarios[c.id] ?? '').trim();
    if (justificar && !comentario) { setError('Escribe en el comentario el motivo del permiso (por ejemplo, quién lo autorizó).'); return; }
    try { localStorage.setItem('checador.supervisor', quien); } catch { /* ignorar */ }
    try {
      // Sin nombre escrito, queda como quien decide el usuario con sesión abierta.
      await rh.decidir(c.id, { aprobar, ...(justificar ? { justificar: true } : {}), ...(comentario ? { comentario } : {}), ...(quien.trim() ? { decidido_por: quien.trim() } : {}) });
      onAviso(justificar
        ? 'Permiso registrado. La hora real se conserva y el retardo ya no cuenta como incidencia.'
        : `Corrección ${aprobar ? 'aprobada' : 'rechazada'}. El registro original se conserva.`);
      setError(null);
      onCambio();
    } catch (e) { setError(e.message); }
  }

  if (!lista) return <p>{error ?? 'Cargando…'}</p>;
  const pendientes = lista.filter((c) => c.estado === 'pendiente');
  const decididas = lista.filter((c) => c.estado !== 'pendiente');

  return (
    <>
      <label className="campo-linea">Decide: <input value={quien} onChange={(e) => setQuien(e.target.value)} placeholder="Tu usuario (o escribe otro nombre)" /></label>
      {error && <p className="error">{error}</p>}
      <h2>Pendientes</h2>
      {pendientes.length === 0 && <p className="tenue">No hay correcciones pendientes.</p>}
      <div className="lista-tarjetas">
        {pendientes.map((c) => (
          <article key={c.id} className="tarjeta">
            <header>
              <strong>{c.empleado}</strong> <span className="tenue">· pidió {c.solicitado_por}, {fechaHora(c.solicitada_en)}</span>
              <span className="chip">{CATEGORIAS_CORRECCION[c.categoria] ?? c.categoria}</span>
              {c.dias_habiles !== undefined && (
                <span className={`chip ${c.atrasada ? 'chip-alerta' : ''}`}>
                  {c.dias_habiles === 0 ? 'Recién pedida' : `${c.dias_habiles} ${c.dias_habiles === 1 ? 'día hábil' : 'días hábiles'} sin respuesta`}{c.atrasada ? ' · atiéndela' : ''}
                </span>
              )}
              {c.origen !== 'rh' && <span className="chip chip-info">La pidió el trabajador desde {c.origen === 'kiosco' ? 'el kiosco' : 'Mi checador'}</span>}
            </header>
            <div className="comparar">
              <div><span className="tenue">Registro original</span><p>{c.original ? `${TIPOS[c.original.tipo]} · ${fechaHora(c.original.hora)}` : 'No existe (registro faltante)'}</p></div>
              <div><span className="tenue">Corrección solicitada</span><p><strong>{TIPOS[c.tipo]} · {fechaHora(c.hora_propuesta)}</strong></p></div>
            </div>
            <p>“{c.motivo}”</p>
            {c.tipo === 'entrada' && c.motivo === MOTIVO_PERMISO && (
              <p className="nota-alerta">Dice que tenía permiso. Si es así, usa <strong>Justificar con permiso</strong>: conserva su hora real de entrada y el retardo no cuenta como incidencia. <em>Aprobar</em> cambiaría la hora a la que propone, como si hubiera trabajado desde entonces.</p>
            )}
            <label className="campo-comentario">Comentario {c.tipo === 'entrada' ? '(obligatorio para justificar)' : '(opcional)'}
              <input maxLength={500} value={comentarios[c.id] ?? ''} onChange={(e) => setComentarios({ ...comentarios, [c.id]: e.target.value })}
                placeholder={c.tipo === 'entrada' ? 'Permiso autorizado por… / Se revisó la cámara…' : 'Lo verá el trabajador'} />
            </label>
            <div className="acciones">
              <button className="boton" onClick={() => decidir(c, true)}>Aprobar</button>
              {c.tipo === 'entrada' && <button className="boton-secundario" onClick={() => decidir(c, false, true)}>Justificar con permiso</button>}
              <button className="boton-secundario" onClick={() => decidir(c, false)}>Rechazar</button>
            </div>
          </article>
        ))}
      </div>
      <h2>Historial</h2>
      <ul className="registros">
        {decididas.map((c) => (
          <li key={c.id}>
            <span>{c.empleado}</span>
            <span>{TIPOS[c.tipo]} {fechaHora(c.hora_propuesta)}</span>
            <span className="tenue">Pidió {c.solicitado_por} · {c.decision?.justificada ? 'permiso registrado (hora real conservada)' : c.estado} por {c.decision?.por} el {fechaHora(c.decision?.en)}
              {c.decision?.comentario && <> · “{c.decision.comentario}”</>}</span>
          </li>
        ))}
        {decididas.length === 0 && <li className="tenue">Sin historial todavía.</li>}
      </ul>
    </>
  );
}

// ---------- Firmas ----------

function Firmas({ semana, version, onCambio, onAviso }) {
  const [d, setD] = useState(null);
  const [enlace, setEnlace] = useState(null);
  const [error, setError] = useState(null);
  const [cargadaDe, setCargadaDe] = useState(null); // semana de los datos que se ven
  useEffect(() => {
    let vigente = true;
    rh.firmas(semana).then((x) => { if (vigente) { setD(x); setCargadaDe(semana); setError(null); } }).catch((e) => vigente && setError(e.message));
    return () => { vigente = false; };
  }, [semana, version]);

  const avisoCodigo = (lista) => {
    const conCodigo = lista.filter((x) => x.codigo_demo);
    if (conCodigo.length === 0) return;
    onAviso(
      <span>Modo demo, códigos enviados: {conCodigo.map((x, i) => (
        <span key={i}>{i > 0 && ' · '}{x.empleado ?? 'trabajador'} <a href={`#/firma/${x.resumen_id}?c=${x.codigo_demo}`} target="_blank" rel="noreferrer">{x.codigo_demo}</a></span>
      ))}</span>,
    );
  };

  async function enviar(empleadoId) {
    try {
      const r = await rh.enviarFirmas({ semana, ...(empleadoId ? { empleado_id: empleadoId } : {}) });
      if (r.enviados.length === 0) onAviso('No había resúmenes por enviar (los pendientes se recuerdan con “Recordar”).');
      else avisoCodigo(r.enviados);
      onCambio();
    } catch (e) { setError(e.message); }
  }

  async function recordar(f) {
    try {
      const r = await rh.recordar(f.resumen_id);
      avisoCodigo([{ ...r, empleado: f.empleado.nombre, resumen_id: f.resumen_id }]);
      onCambio();
    } catch (e) { setError(e.message); }
  }

  if (!d) return <p>{error ?? 'Cargando…'}</p>;
  return (
    <div className={cargadaDe !== semana ? 'contenido-cargando' : ''}>
      {d.terminada ? (
        <div className="acciones">
          <button className="boton" onClick={() => enviar()}>Generar resúmenes para firmar</button>
          <span className="tenue">La semana pasada sale sola cada lunes a las 12:00 a quien no la tenga; resuelve antes las faltas y correcciones.</span>
        </div>
      ) : <p className="nota-alerta">Esta semana aún no termina. Los resúmenes salen solos el lunes siguiente a las 12:00, con la semana completa; ese lunes también puedes enviarlos tú antes.</p>}
      {error && <p className="error">{error}</p>}
      <div className="tabla-scroll">
        <table>
          <thead><tr><th>Trabajador</th><th>Resumen</th><th>Estado</th><th>Dónde respondió</th><th>Recordatorios</th><th /></tr></thead>
          <tbody>
            {d.firmas.map((f) => (
              <tr key={f.empleado.id}>
                <td><strong>{f.empleado.nombre}</strong></td>
                <td>{f.resumen ? `${h(f.resumen.ordinarias)} ord. · ${h(f.resumen.extra_dobles)} dobles${f.resumen.extra_triples ? ` · ${h(f.resumen.extra_triples)} triples` : ''}` : '—'}</td>
                <td>
                  <Estado estado={f.estado} />
                  {f.objecion && <p className="objecion">“{f.objecion}”</p>}
                  {f.respondido_en && <small className="tenue"> {fechaHora(f.respondido_en)}</small>}
                  {f.cambio && <p className="tenue">Sus registros cambiaron después del envío; la respuesta anterior se conserva. Envíale el actualizado.</p>}
                  {f.mensaje && <><br /><small className={f.mensaje.estado === 'fallido' ? 'texto-critico' : 'tenue'} title={f.mensaje.error ?? ''}>Aviso{f.mensaje.canal && f.mensaje.estado !== 'pendiente' ? ` por ${CANAL[f.mensaje.canal] ?? f.mensaje.canal}` : ''}: {MENSAJE[f.mensaje.estado] ?? f.mensaje.estado}</small></>}
                </td>
                <td>{f.canal ? (RESPONDIO[f.canal] ?? f.canal) : <span className="tenue">—</span>}</td>
                <td>{f.recordatorios ?? 0}</td>
                <td className="celda-acciones">
                  {f.estado === 'pendiente' && <button className="enlace" onClick={() => setEnlace({ tipo: 'semana', referencia: f.resumen_id, nombre: f.empleado.nombre })}>Enlace de firma</button>}
                  {f.estado === 'pendiente' && <button className="enlace" onClick={() => recordar(f)}>Recordar</button>}
                  {f.estado === 'objetada' && <button className="enlace" onClick={() => enviar(f.empleado.id)}>Reenviar corregido</button>}
                  {d.terminada && f.estado === 'sin_enviar' && <button className="enlace" onClick={() => enviar(f.empleado.id)}>Enviar</button>}
                  {f.cambio && <button className="enlace" onClick={() => enviar(f.empleado.id)}>Enviar actualizado</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {enlace && <CompartirEnlace {...enlace} onCerrar={() => { setEnlace(null); onCambio(); }} />}
      <p className="tenue">Lo pendiente se le muestra al trabajador en la tablet cuando checa; si no pasa por la tablet, mándale un «Enlace de firma».
        Si el trabajador objeta, corrige sus registros (por ejemplo, agrega la hora extra que le pidieron) y reenvía el resumen.
        Cada envío, recordatorio y respuesta queda en la bitácora.</p>
    </div>
  );
}

// ---------- Integridad y nómina ----------

function Integridad({ semana }) {
  const [v, setV] = useState(null);
  const [error, setError] = useState(null);
  const [cargando, setCargando] = useState(false);

  async function verificar() {
    setCargando(true);
    try { setV(await rh.verificar()); setError(null); } catch (e) { setError(e.message); }
    setCargando(false);
  }

  async function descargar() {
    try {
      const blob = await rh.nomina(semana);
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: `nomina-${semana}.csv` });
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(e.message); }
  }

  return (
    <>
    <Expediente />
    <Exportar />
    <div className="lista-tarjetas">
      <section className="tarjeta">
        <h2>Integridad de la bitácora</h2>
        <p className="tenue">Recorre todos los eventos y comprueba que la cadena de hashes no se rompió: si alguien alteró, borró o reordenó un registro directamente en la base, aparece aquí.</p>
        <button className="boton" onClick={verificar} disabled={cargando}>{cargando ? 'Verificando…' : 'Verificar ahora'}</button>
        {v && (
          <div className={`resultado-cadena ${v.integra ? 'ok' : 'mal'}`}>
            <strong>{v.integra ? 'Cadena íntegra' : 'Se detectaron alteraciones'}</strong>
            <p>{v.total} eventos verificados el {fechaHora(v.verificado_en)}</p>
            <p className="hash">Último hash: {v.ultimo_hash}</p>
            {v.problemas.map((p, i) => <p key={i}>Evento {p.id}: {p.problema}</p>)}
          </div>
        )}
      </section>
      <Prenomina />
      <section className="tarjeta">
        <h2>Nómina semanal (CSV)</h2>
        <p className="tenue">Horas ordinarias, extra dobles, extra triples y estado de firma por trabajador, semana del {fechaCorta(semana)}. Para sistemas de nómina que importan CSV.</p>
        <button className="boton-secundario" onClick={descargar}>Descargar CSV</button>
      </section>

      {error && <p className="error">{error}</p>}
    </div>
    </>
  );
}
