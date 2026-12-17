// Panel de quien opera el servicio: empresas cliente, su plan, su uso y su acceso.
// No muestra evidencia de nadie: solo datos de cuenta y conteos.
import { useCallback, useEffect, useState } from 'react';
import Marca from '../components/Marca.jsx';
import { AvisoCuenta } from './Privacidad.jsx';
import CopiaExterna from './CopiaExterna.jsx';
import Espacio from './Espacio.jsx';
import Prospectos from './Prospectos.jsx';
import WhatsApp from './WhatsApp.jsx';
import CuentaCliente, { CopiasYBajas, EstadoCuenta } from './CuentaCliente.jsx';
import { auth, enlaceKiosco, ErrorApi, fechaHora, plataforma } from '../api.js';
import { Acceso, CambiarContrasena, CambiarCorreo, useSesion } from './Acceso.jsx';
import { UnaSolaVez } from './Equipo.jsx';
import DatosFiscales, { FISCALES_VACIOS } from '../components/DatosFiscales.jsx';
import TamanoStps from '../components/TamanoStps.jsx';

// Precio mensual de lista (sin IVA) para estimar el ingreso. Corporativo se cotiza aparte.
const PRECIO = { esencial: () => 690, negocio: () => 1490, empresa: (e) => 1490 + 39 * Math.max(0, e.empleados_activos - 30), corporativo: () => 0 };
const dinero = (n) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 });
const fechaISO = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const fechaLarga = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const enPrueba = (e) => e.cuenta.estado === 'prueba';
const PAGANDO = ['activa', 'atraso', 'pago'];
const panelUrl = () => `${location.origin}${location.pathname}#/rh`;

export default function Plataforma() {
  const sesion = useSesion();
  const { usuario } = sesion;
  if (usuario === undefined) return <main className="inicio"><p className="tenue">Cargando…</p></main>;
  if (!usuario) return <EntrarOAlta onEntrar={sesion.entrar} />;
  if (usuario.debe_cambiar) return <CambiarContrasena usuario={usuario} obligatorio onListo={sesion.contrasenaCambiada} onCancelar={sesion.salir} />;
  if (usuario.rol !== 'plataforma') {
    return (
      <main className="inicio">
        <h1>Sin acceso</h1>
        <p className="tenue">Este panel es solo para quien opera la plataforma. Tu usuario es de {usuario.empresa ?? 'una empresa'}.</p>
        <div className="acciones"><a className="boton" href="#/rh">Ir al panel de RH</a><button className="boton-secundario" onClick={sesion.salir}>Salir</button></div>
      </main>
    );
  }
  return <Panel usuario={usuario} onSalir={sesion.salir} onTerminada={sesion.terminada} onCorreo={sesion.correoCambiado} />;
}

/** Si la plataforma aún no tiene usuario, se crea con el código de alta del registro del servidor. */
function EntrarOAlta({ onEntrar }) {
  const [lista, setLista] = useState(null);
  const [f, setF] = useState({ codigo: '', nombre: '', correo: '', contrasena: '' });
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { auth.estado().then((r) => setLista(r.plataforma_lista)).catch(() => setLista(true)); }, []);

  if (lista === null) return <main className="inicio"><p className="tenue">Cargando…</p></main>;
  if (lista) return <Acceso titulo="Plataforma" plataforma onEntrar={onEntrar} />;

  async function enviar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try { onEntrar(await auth.altaPlataforma(f)); } catch (err) { setError(err.message); setOcupado(false); }
  }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <main className="inicio acceso">
      <Marca grande />
      <p className="sobretitulo">Plataforma</p>
      <h1>Crea tu usuario</h1>
      <p className="tenue">Es la primera vez que entras. El código de alta aparece en el registro del servidor (Hostinger → tu sitio → Node.js → registros). Solo sirve una vez.</p>
      <form className="formulario" onSubmit={enviar}>
        <label>Código de alta<input required value={f.codigo} onChange={set('codigo')} placeholder="xxxx-xxxx-xxxx" autoFocus autoComplete="off" /></label>
        <label>Tu nombre<input required value={f.nombre} onChange={set('nombre')} /></label>
        <label>Correo<input type="email" autoComplete="username" required value={f.correo} onChange={set('correo')} /></label>
        <label>Contraseña (mínimo 8 caracteres)<input type="password" autoComplete="new-password" required minLength={8} value={f.contrasena} onChange={set('contrasena')} /></label>
        {error && <p className="error">{error}</p>}
        <button className="boton" disabled={ocupado}>{ocupado ? 'Creando…' : 'Crear usuario y entrar'}</button>
        <AvisoCuenta />
      </form>
    </main>
  );
}

function Panel({ usuario, onSalir, onTerminada, onCorreo }) {
  const [miCuenta, setMiCuenta] = useState(null); // null | 'correo' | 'contrasena'
  const [empresas, setEmpresas] = useState(null);
  const [planes, setPlanes] = useState(null);
  const [error, setError] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [nueva, setNueva] = useState(false);
  const [editar, setEditar] = useState(null);
  const [acceso, setAcceso] = useState(null);
  const [fiscales, setFiscales] = useState(null);
  const [tamano, setTamano] = useState(null);
  const [cuenta, setCuenta] = useState(null);
  const [credencial, setCredencial] = useState(null);
  const [version, setVersion] = useState(0);
  const recargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    const fallo = (e) => { if (e instanceof ErrorApi && (e.status === 401 || e.datos?.debe_cambiar)) onTerminada(); else setError(e.message); };
    plataforma.empresas().then(setEmpresas).catch(fallo);
    plataforma.planes().then(setPlanes).catch(fallo);
  }, [version, onTerminada]);

  const activas = empresas?.filter((e) => e.cuenta.registra) ?? [];
  const porCobrar = empresas?.filter((e) => ['atraso', 'pago'].includes(e.cuenta.estado)) ?? [];
  const pagando = empresas?.filter((e) => PAGANDO.includes(e.cuenta.estado)) ?? [];
  const ingreso = pagando.reduce((s, e) => s + (PRECIO[e.plan]?.(e) ?? 0), 0);

  return (
    <div className="panel">
      <header className="panel-barra">
        <div className="con-marca">
          <Marca />
          <div>
            <p className="sobretitulo">Plataforma</p>
            <strong>Empresas cliente</strong>
          </div>
        </div>
        <div className="acciones">
          <span className="tenue">{usuario.correo}</span>
          <button className="boton-secundario" onClick={() => setMiCuenta('correo')}>Cambiar correo</button>
          <button className="boton-secundario" onClick={() => setMiCuenta('contrasena')}>Cambiar contraseña</button>
          <button className="boton-secundario" onClick={onSalir}>Salir</button>
        </div>
      </header>

      {miCuenta && (
        <div className="modal-fondo" onClick={() => setMiCuenta(null)}>
          <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={miCuenta === 'correo' ? 'Cambiar correo' : 'Cambiar contraseña'}>
            <header className="modal-cabeza"><h2>{miCuenta === 'correo' ? 'Cambiar correo' : 'Cambiar contraseña'}</h2><button className="cerrar" onClick={() => setMiCuenta(null)} aria-label="Cerrar">×</button></header>
            {miCuenta === 'correo'
              ? <CambiarCorreo usuario={usuario} onCancelar={() => setMiCuenta(null)} onListo={(c) => { setMiCuenta(null); onCorreo(c); setAviso(`Listo: desde ahora entras con ${c}.`); }} />
              : <CambiarContrasena usuario={usuario} onCancelar={() => setMiCuenta(null)} onListo={() => { setMiCuenta(null); setAviso('Contraseña actualizada. Se cerraron tus sesiones en otros dispositivos.'); }} />}
          </div>
        </div>
      )}

      {aviso && <div className="aviso" role="status">{aviso}<button onClick={() => setAviso(null)} aria-label="Cerrar">×</button></div>}

      <main className="panel-contenido">
        <div className="indicadores">
          <Indicador titulo="Empresas activas" valor={activas.length} nota={`${activas.filter(enPrueba).length} en prueba`} />
          <Indicador titulo="Empleados registrados" valor={activas.reduce((s, e) => s + e.empleados_activos, 0)} nota="activos, todas las empresas" />
          <Indicador titulo="Ingreso mensual estimado" valor={dinero(ingreso)} nota="precio de lista sin IVA; sin pruebas ni corporativos" />
          <Indicador titulo="Por cobrar" valor={porCobrar.length} nota="con pago vencido" />
        </div>

        {credencial && (
          <UnaSolaVez titulo={credencial.titulo} filas={credencial.filas} onCerrar={() => setCredencial(null)}
            nota="Compártelo por un medio privado. La contraseña y el enlace del kiosco no se vuelven a mostrar; al entrar se le pedirá crear su propia contraseña." />
        )}

        <section className="tarjeta">
          <div className="acciones acciones-entre">
            <h2>Empresas</h2>
            {!nueva && <button className="boton" onClick={() => { setNueva(true); setCredencial(null); }}>Nueva empresa</button>}
          </div>
          {nueva && planes && (
            <NuevaEmpresa planes={planes} onCancelar={() => setNueva(false)}
              onCreada={(r) => {
                setNueva(false);
                setCredencial({
                  titulo: `Cuenta creada: ${r.empresa.nombre}`,
                  filas: [
                    ['Panel', panelUrl()], ['Correo', r.admin.correo], ['Contraseña temporal', r.admin.contrasena_temporal],
                    ['Enlace del kiosco (abrir en la tablet)', enlaceKiosco(r.kiosco.token)],
                  ],
                });
                recargar();
              }} />
          )}
          {error && <p className="error">{error}</p>}
          {!empresas ? <p className="tenue">Cargando…</p> : (
            <div className="tabla-scroll">
              <table>
                <thead><tr><th>Empresa</th><th>Plan</th><th>Empleados</th><th>Estado</th><th>Actividad</th><th /></tr></thead>
                <tbody>
                  {empresas.map((e) => (
                    <tr key={e.id} className={e.activa ? '' : 'fila-baja'}>
                      <td><strong>{e.nombre}</strong><br /><span className="tenue">{e.rfc && e.regimen_fiscal && e.codigo_postal ? e.rfc : <span className="texto-alerta">Faltan datos para facturar</span>} · desde {fechaLarga(fechaISO(e.creado_en))}</span></td>
                      <td>{planes?.[e.plan]?.nombre ?? e.plan}</td>
                      <td><Uso activos={e.empleados_activos} limite={e.limite_empleados} /></td>
                      <td><EstadoCuenta c={e.cuenta} />{e.retencion_legal && <><br /><small className="texto-alerta">Retención legal</small></>}</td>
                      <td className="tenue">
                        {e.ultima_checada ? `Última checada ${fechaHora(e.ultima_checada)}` : 'Sin checadas'}<br />
                        {e.ultimo_acceso ? `Panel ${fechaHora(e.ultimo_acceso)}` : 'Nadie ha entrado al panel'}<br />
                        {e.ultimo_respaldo ? `Respaldo ${fechaHora(e.ultimo_respaldo)}` : <span className="texto-alerta">Sin respaldo</span>}
                      </td>
                      <td className="celda-acciones">
                        <button className="enlace" onClick={() => setEditar(e)}>Plan y estado</button>
                        <button className="enlace" onClick={() => setFiscales(e)}>Facturación</button>
                        <button className="enlace" onClick={() => setTamano(e)}>Tamaño STPS</button>
                        <button className="enlace" onClick={() => setCuenta(e)}>Pago y cierre</button>
                        <button className="enlace" onClick={() => setAcceso(e)}>Acceso</button>
                      </td>
                    </tr>
                  ))}
                  {empresas.length === 0 && <tr><td colSpan={6} className="tenue">Aún no hay empresas. Crea la primera.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <Prospectos onAviso={setAviso} />
        {import.meta.env.VITE_WHATSAPP === 'true' && <WhatsApp onAviso={setAviso} />}
        <Espacio />
        <CopiaExterna onAviso={setAviso} />
        <CopiasYBajas version={version} onListo={(m) => { setAviso(m); recargar(); }} />
      </main>

      {cuenta && <CuentaCliente empresa={cuenta} onCerrar={() => setCuenta(null)} onListo={(m) => { setCuenta(null); setAviso(m); recargar(); }} />}
      {editar && planes && (
        <EditarCuenta empresa={editar} planes={planes} onCerrar={() => setEditar(null)}
          onGuardada={(msg) => { setEditar(null); setAviso(msg); recargar(); }} />
      )}
      {tamano && (
        <EditarTamano empresa={tamano} onCerrar={() => setTamano(null)} />
      )}
      {fiscales && (
        <EditarFiscales empresa={fiscales} onCerrar={() => setFiscales(null)}
          onGuardada={(msg) => { setFiscales(null); setAviso(msg); recargar(); }} />
      )}
      {acceso && (
        <AccesoEmpresa empresa={acceso} onCerrar={() => setAcceso(null)}
          onListo={(r) => {
            setAcceso(null);
            setCredencial({
              titulo: r.creado ? `Nuevo administrador de ${acceso.nombre}` : `Contraseña temporal para ${r.correo}`,
              filas: [['Panel', panelUrl()], ['Correo', r.correo], ['Contraseña temporal', r.contrasena_temporal]],
            });
            recargar();
          }} />
      )}
    </div>
  );
}

function Indicador({ titulo, valor, nota }) {
  return <div className="indicador"><span>{titulo}</span><strong>{valor}</strong>{nota && <small>{nota}</small>}</div>;
}

function Uso({ activos, limite }) {
  const pct = Math.min(100, (activos / limite) * 100);
  return (
    <div className="barra" title={`${activos} de ${limite} empleados activos`}>
      <div className="barra-pista"><div className={`barra-relleno ${activos >= limite ? 'sobre' : pct >= 80 ? 'cerca' : ''}`} style={{ width: `${pct}%` }} /></div>
      <span>{activos} / {limite}</span>
    </div>
  );
}

function NuevaEmpresa({ planes, onCancelar, onCreada }) {
  const [f, setF] = useState({ ...FISCALES_VACIOS, registro_patronal: '', plan: 'esencial', limite_empleados: planes.esencial.limite, dias_prueba: 14, admin_nombre: '', admin_correo: '' });
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function enviar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try { onCreada(await plataforma.crear({ ...f, limite_empleados: Number(f.limite_empleados), dias_prueba: Number(f.dias_prueba) })); } catch (err) { setError(err.message); setOcupado(false); }
  }

  return (
    <form className="formulario" onSubmit={enviar}>
      <div className="dos-columnas">
        <label>Razón social (como en la constancia, sin «S.A. de C.V.»)<input required value={f.nombre} onChange={set('nombre')} placeholder="TALLER RUIZ" autoFocus /></label>
        <label>Registro patronal IMSS (opcional)<input className="mono" value={f.registro_patronal} maxLength={14} onChange={(e) => setF({ ...f, registro_patronal: e.target.value.toUpperCase() })} placeholder="Y5412345109" /></label>
      </div>
      <DatosFiscales f={f} setF={setF} />
      <div className="dos-columnas">
        <label>Plan
          <select value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value, limite_empleados: planes[e.target.value].limite ?? f.limite_empleados })}>
            {Object.entries(planes).map(([k, p]) => <option key={k} value={k}>{p.nombre}{p.limite ? ` (hasta ${p.limite})` : ''}</option>)}
          </select>
        </label>
        <label>Límite de empleados activos<input type="number" min={1} required value={f.limite_empleados} onChange={set('limite_empleados')} /></label>
        <label>Días de prueba gratis<input type="number" min={0} max={90} value={f.dias_prueba} onChange={set('dias_prueba')} /></label>
        <span />
        <label>Nombre del administrador<input required value={f.admin_nombre} onChange={set('admin_nombre')} placeholder="Quien llevará RH" /></label>
        <label>Correo del administrador<input type="email" required value={f.admin_correo} onChange={set('admin_correo')} /></label>
      </div>
      <p className="tenue">Se crea la cuenta, su primer administrador con contraseña temporal y un kiosco listo para la tablet de la entrada.</p>
      {error && <p className="error">{error}</p>}
      <div className="acciones">
        <button className="boton" disabled={ocupado}>{ocupado ? 'Creando…' : 'Crear empresa'}</button>
        <button type="button" className="boton-secundario" onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

function EditarCuenta({ empresa, planes, onCerrar, onGuardada }) {
  const [f, setF] = useState({
    plan: empresa.plan, limite_empleados: empresa.limite_empleados, activa: empresa.activa, prueba_hasta: fechaISO(empresa.prueba_hasta) ?? '',
  });
  const [error, setError] = useState(null);

  async function guardar(e) {
    e.preventDefault();
    try {
      await plataforma.editar(empresa.id, { ...f, limite_empleados: Number(f.limite_empleados), prueba_hasta: f.prueba_hasta || null });
      onGuardada(`${empresa.nombre}: cambios guardados.`);
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={empresa.nombre}>
        <header className="modal-cabeza"><h2>{empresa.nombre}</h2><button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button></header>
        <form className="formulario" onSubmit={guardar}>
          <label>Plan
            <select value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value, limite_empleados: planes[e.target.value].limite ?? f.limite_empleados })}>
              {Object.entries(planes).map(([k, p]) => <option key={k} value={k}>{p.nombre}{p.limite ? ` (hasta ${p.limite})` : ''}</option>)}
            </select>
          </label>
          <label>Límite de empleados activos<input type="number" min={1} required value={f.limite_empleados} onChange={(e) => setF({ ...f, limite_empleados: e.target.value })} /></label>
          <label>Prueba gratis hasta (vacío = sin prueba)<input type="date" value={f.prueba_hasta} onChange={(e) => setF({ ...f, prueba_hasta: e.target.value })} /></label>
          <label className="casilla">
            <input type="checkbox" checked={!f.activa} onChange={(e) => setF({ ...f, activa: !e.target.checked })} />
            Suspensión total por uso indebido (nadie entra ni checa). Por falta de pago no hace falta: usa "Pago y cierre"
          </label>
          {error && <p className="error">{error}</p>}
          <div className="acciones">
            <button className="boton">Guardar</button>
            <button type="button" className="boton-secundario" onClick={onCerrar}>Cancelar</button>
          </div>
        </form>
      </div>
    </div>
  );
}

const CATEGORIAS_STPS = { micro: 'Micro (1 a 10)', pequena: 'Pequeña (11 a 50)', mediana: 'Mediana (51 a 250)', grande: 'Grande (251 o más)' };

/** Cómo se cuenta el tamaño de la empresa ante la STPS. Cada cambio pide una nota y queda en la bitácora de la empresa. */
function EditarTamano({ empresa, onCerrar }) {
  const [t, setT] = useState(null);
  const [f, setF] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [listo, setListo] = useState(false);
  const leer = (x) => { setT(x); setF({ criterio_tamano: x.criterio, plantilla_declarada: x.plantilla_declarada ?? '', categoria_manual: x.empresa.manual ? x.empresa.categoria : '', nota: '' }); };
  useEffect(() => { plataforma.tamano(empresa.id).then(leer).catch((e) => setError(e.message)); }, [empresa.id]);

  async function guardar(e) {
    e.preventDefault();
    setOcupado(true); setError(null); setListo(false);
    try { leer(await plataforma.guardarTamano(empresa.id, f)); setListo(true); } catch (err) { setError(err.message); }
    setOcupado(false);
  }
  const set = (k) => (e) => { setListo(false); setF({ ...f, [k]: e.target.value }); };

  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Tamaño STPS de ${empresa.nombre}`}>
        <header className="modal-cabeza"><h2>Tamaño STPS · {empresa.nombre}</h2><button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button></header>
        {!t ? <p>{error ?? 'Cargando…'}</p> : (
          <>
            <TamanoStps t={t} />
            <form className="formulario" onSubmit={guardar}>
              <div className="dos-columnas">
                <label>Contar
                  <select value={f.criterio_tamano} onChange={set('criterio_tamano')}>
                    <option value="empresa">Por empresa</option>
                    <option value="centro">Por centro de trabajo</option>
                  </select>
                </label>
                <label>Plantilla total declarada
                  <input type="number" min={0} value={f.plantilla_declarada} onChange={set('plantilla_declarada')} placeholder="Vacío = solo los registrados" />
                </label>
                <label>Categoría
                  <select value={f.categoria_manual} onChange={set('categoria_manual')}>
                    <option value="">Según el conteo</option>
                    {Object.entries(CATEGORIAS_STPS).map(([k, v]) => <option key={k} value={k}>Fijar: {v}</option>)}
                  </select>
                </label>
              </div>
              <label>Nota (por qué se cambia; queda en la bitácora)<input required value={f.nota} onChange={set('nota')} placeholder="Revisado con su contador: tiene 280 trabajadores en el IMSS" /></label>
              {error && <p className="error">{error}</p>}
              <div className="acciones">
                <button className="boton" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar'}</button>
                <button type="button" className="boton-secundario" onClick={onCerrar}>Cerrar</button>
                {listo && <span className="texto-ok" role="status">✓ Guardado</span>}
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

function EditarFiscales({ empresa, onCerrar, onGuardada }) {
  const [f, setF] = useState(() => Object.fromEntries(['nombre', 'registro_patronal', ...Object.keys(FISCALES_VACIOS)].map((k) => [k, empresa[k] ?? ''])));
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function guardar(e) {
    e.preventDefault();
    setOcupado(true); setError(null);
    try {
      await plataforma.fiscales(empresa.id, f);
      onGuardada(`${f.nombre}: datos para facturar guardados.`);
    } catch (err) { setError(err.message); setOcupado(false); }
  }

  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Facturación de ${empresa.nombre}`}>
        <header className="modal-cabeza"><h2>Facturación · {empresa.nombre}</h2><button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button></header>
        <form className="formulario" onSubmit={guardar}>
          <label>Razón social (como en la constancia, sin «S.A. de C.V.»)<input required value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></label>
          <DatosFiscales f={f} setF={setF} />
          <label>Registro patronal IMSS (opcional)<input className="mono" value={f.registro_patronal} maxLength={14} onChange={(e) => setF({ ...f, registro_patronal: e.target.value.toUpperCase() })} /></label>
          <p className="tenue">El cambio queda en la bitácora de la empresa. Los convenios ya firmados conservan su texto.</p>
          {error && <p className="error">{error}</p>}
          <div className="acciones">
            <button className="boton" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar'}</button>
            <button type="button" className="boton-secundario" onClick={onCerrar}>Cancelar</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AccesoEmpresa({ empresa, onCerrar, onListo }) {
  const [usuarios, setUsuarios] = useState(null);
  const [f, setF] = useState({ correo: '', nombre: '' });
  const [error, setError] = useState(null);
  useEffect(() => { plataforma.usuarios(empresa.id).then(setUsuarios).catch((e) => setError(e.message)); }, [empresa.id]);
  const existente = usuarios?.find((u) => u.correo === f.correo.trim().toLowerCase());

  async function enviar(e) {
    e.preventDefault();
    try { onListo(await plataforma.acceso(empresa.id, f)); } catch (err) { setError(err.message); }
  }

  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Acceso de ${empresa.nombre}`}>
        <header className="modal-cabeza"><h2>Acceso de {empresa.nombre}</h2><button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button></header>
        <p className="tenue">Para cuando el cliente olvidó su contraseña o se fue quien administraba la cuenta.</p>
        {usuarios && (
          <ul className="registros">
            {usuarios.map((u) => (
              <li key={u.id}>
                <span><strong>{u.nombre}</strong> <span className="tenue">{u.correo}</span></span>
                <span className="tenue">{u.rol === 'admin' ? 'Administrador' : 'RH'}{u.activo ? '' : ' · baja'}</span>
                <button className="enlace" onClick={() => setF({ correo: u.correo, nombre: u.nombre })}>Elegir</button>
              </li>
            ))}
          </ul>
        )}
        <form className="formulario" onSubmit={enviar}>
          <label>Correo<input type="email" required value={f.correo} onChange={(e) => setF({ ...f, correo: e.target.value })} /></label>
          {!existente && <label>Nombre (usuario nuevo, será administrador)<input required value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></label>}
          {error && <p className="error">{error}</p>}
          <div className="acciones">
            <button className="boton">{existente ? 'Dar contraseña temporal' : 'Crear administrador'}</button>
            <button type="button" className="boton-secundario" onClick={onCerrar}>Cancelar</button>
          </div>
        </form>
      </div>
    </div>
  );
}
