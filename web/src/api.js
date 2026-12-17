// Cliente del API. La sesión (RH y plataforma), el kiosco y el dispositivo guardan su token en localStorage.

const leer = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };
const quitar = (k) => { try { localStorage.removeItem(k); } catch { /* sin almacenamiento */ } };

export const tokens = {
  kiosco: () => leer('checador.kiosco', import.meta.env.VITE_KIOSCO_TOKEN ?? 'kiosco-demo'),
  setKiosco: (t) => guardar('checador.kiosco', t),
  rh: () => leer('checador.sesion', ''),
  setRh: (t) => (t ? guardar('checador.sesion', t) : quitar('checador.sesion')),
  dispositivo: () => leer('checador.dispositivo', ''),
  setDispositivo: (t) => { if (t) guardar('checador.dispositivo', t); else { try { localStorage.removeItem('checador.dispositivo'); } catch { /* nada */ } } },
};

export class ErrorApi extends Error {
  constructor(status, mensaje, datos) { super(mensaje); this.status = status; this.datos = datos; }
}

async function pedir(metodo, ruta, { body, headers = {}, signal } = {}) {
  const r = await fetch(`/api${ruta}`, {
    method: metodo,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  const datos = (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : await r.blob();
  if (!r.ok) throw new ErrorApi(r.status, datos?.error ?? `Error ${r.status}`, datos);
  return datos;
}

const rhHeaders = () => ({ authorization: `Bearer ${tokens.rh()}` });

export const auth = {
  entrar: (correo, contrasena) => pedir('POST', '/auth/entrar', { body: { correo, contrasena } }),
  estado: () => pedir('GET', '/auth/estado'),
  recuperarSolicitar: (correo) => pedir('POST', '/auth/recuperar/solicitar', { body: { correo } }),
  recuperarConfirmar: (correo, codigo, contrasena) => pedir('POST', '/auth/recuperar/confirmar', { body: { correo, codigo, contrasena } }),
  altaPlataforma: (body) => pedir('POST', '/auth/plataforma-inicial', { body }),
  yo: () => pedir('GET', '/auth/yo', { headers: rhHeaders() }),
  salir: () => pedir('POST', '/auth/salir', { headers: rhHeaders() }),
  cambiarContrasena: (actual, nueva) => pedir('POST', '/auth/contrasena', { body: { actual, nueva }, headers: rhHeaders() }),
  cambiarCorreo: (correo, contrasena) => pedir('POST', '/auth/correo', { body: { correo, contrasena }, headers: rhHeaders() }),
};

export const plataforma = {
  planes: () => pedir('GET', '/plataforma/planes', { headers: rhHeaders() }),
  empresas: () => pedir('GET', '/plataforma/empresas', { headers: rhHeaders() }),
  usuarios: (id) => pedir('GET', `/plataforma/empresas/${id}/usuarios`, { headers: rhHeaders() }),
  crear: (body) => pedir('POST', '/plataforma/empresas', { body, headers: rhHeaders() }),
  editar: (id, body) => pedir('PATCH', `/plataforma/empresas/${id}`, { body, headers: rhHeaders() }),
  fiscales: (id, body) => pedir('PATCH', `/plataforma/empresas/${id}/fiscales`, { body, headers: rhHeaders() }),
  tamano: (id) => pedir('GET', `/plataforma/empresas/${id}/tamano`, { headers: rhHeaders() }),
  guardarTamano: (id, body) => pedir('PATCH', `/plataforma/empresas/${id}/tamano`, { body, headers: rhHeaders() }),
  pago: (id, body) => pedir('POST', `/plataforma/empresas/${id}/pagos`, { body, headers: rhHeaders() }),
  cierre: (id, body) => pedir('POST', `/plataforma/empresas/${id}/cierre`, { body, headers: rhHeaders() }),
  retencion: (id, motivo) => pedir('POST', `/plataforma/empresas/${id}/retencion`, { body: { motivo }, headers: rhHeaders() }),
  eliminar: (id, body) => pedir('POST', `/plataforma/empresas/${id}/eliminar`, { body, headers: rhHeaders() }),
  bajas: () => pedir('GET', '/plataforma/bajas', { headers: rhHeaders() }),
  whatsapp: () => pedir('GET', '/plataforma/whatsapp', { headers: rhHeaders() }),
  guardarWhatsapp: (body) => pedir('PUT', '/plataforma/whatsapp', { body, headers: rhHeaders() }),
  probarWhatsapp: (telefono) => pedir('POST', '/plataforma/whatsapp/prueba', { body: { telefono }, headers: rhHeaders() }),
  copiaExterna: () => pedir('GET', '/plataforma/copia-externa', { headers: rhHeaders() }),
  crearCopiaExterna: (body) => pedir('POST', '/plataforma/copia-externa', { body, headers: rhHeaders() }),
  copias: () => pedir('GET', '/plataforma/copias', { headers: rhHeaders() }),
  espacio: (planGb, fresco) => pedir('GET', `/plataforma/espacio?plan_gb=${planGb}${fresco ? '&fresco=1' : ''}`, { headers: rhHeaders() }),
  restaurar: (body) => pedir('POST', '/plataforma/copias/restaurar', { body, headers: rhHeaders() }),
  acceso: (id, body) => pedir('POST', `/plataforma/empresas/${id}/acceso`, { body, headers: rhHeaders() }),
  prospectos: () => pedir('GET', '/plataforma/prospectos', { headers: rhHeaders() }),
  atendido: (id) => pedir('POST', `/plataforma/prospectos/${id}/atendido`, { headers: rhHeaders() }),
  borrarProspecto: (id) => pedir('DELETE', `/plataforma/prospectos/${id}`, { headers: rhHeaders() }),
};

/** Enlace que se abre una vez en la tablet para dejarla configurada como kiosco. */
export const enlaceKiosco = (token) => `${location.origin}${location.pathname}#/kiosco?activar=${encodeURIComponent(token)}`;

export const kiosco = {
  // Con plazo: si el servidor no contesta, la tablet sigue sin conexión en vez de quedarse esperando.
  info: () => pedir('GET', '/kiosco/info', { headers: { 'x-kiosco-token': tokens.kiosco() }, signal: AbortSignal.timeout(8000) }),
  identificar: (pin) => pedir('POST', '/kiosco/identificar', { body: { pin }, headers: { 'x-kiosco-token': tokens.kiosco() }, signal: AbortSignal.timeout(8000) }),
  checar: (datos) => pedir('POST', '/kiosco/checar', { body: datos, headers: { 'x-kiosco-token': tokens.kiosco() }, signal: AbortSignal.timeout(20000) }),
  llave: () => pedir('GET', '/kiosco/llave', { headers: { 'x-kiosco-token': tokens.kiosco() } }),
  checarSinConexion: (datos) => pedirK('/kiosco/checar-sin-conexion', datos),
  guia: () => pedir('GET', '/kiosco/guia', { headers: { 'x-kiosco-token': tokens.kiosco() } }),
  capacitacion: (pin, guia) => pedirK('/kiosco/capacitacion', { pin, version: guia.version, hash: guia.hash }),
  aviso: () => pedir('GET', '/kiosco/aviso', { headers: { 'x-kiosco-token': tokens.kiosco() } }),
  correccion: (datos) => pedir('POST', '/kiosco/correccion', { body: datos, headers: { 'x-kiosco-token': tokens.kiosco() } }),
  // Firmar en la tablet lo pendiente (semana o convenio). Cada llamada lleva el PIN.
  pendientes: (pin) => pedirK('/kiosco/pendientes', { pin }),
  posponer: (pin) => pedirK('/kiosco/posponer', { pin }),
  semana: (pin, resumen_id) => pedirK('/kiosco/semana/ver', { pin, resumen_id }),
  firmarSemana: (pin, resumen_id, foto) => pedirK('/kiosco/semana/confirmar', { pin, resumen_id, foto, acepto: true }),
  objetarSemana: (pin, resumen_id, motivo) => pedirK('/kiosco/semana/objetar', { pin, resumen_id, motivo }),
  convenio: (pin, convenio_id) => pedirK('/kiosco/convenio/ver', { pin, convenio_id }),
  firmarConvenio: (pin, convenio_id, aceptados, foto) => pedirK('/kiosco/convenio/firmar', { pin, convenio_id, aceptados, foto }),
  dudasConvenio: (pin, convenio_id, motivo) => pedirK('/kiosco/convenio/dudas', { pin, convenio_id, motivo }),
  nip: (pin, nip) => pedirK('/kiosco/nip', { pin, nip }),
  // «Mis registros»: PIN y NIP de firma en cada llamada (la tablet no guarda sesión).
  misRegistros: (pin, nip) => pedirK('/kiosco/mis-registros', { pin, nip }),
  aclaracion: (pin, nip, datos) => pedirK('/kiosco/mis-registros/aclaracion', { pin, nip, ...datos }),
};
function pedirK(ruta, body) { return pedir('POST', ruta, { body, headers: { 'x-kiosco-token': tokens.kiosco() } }); }

/** Motivos frecuentes para pedir revisión de una checada. */
export const MOTIVO_PERMISO = 'Tenía permiso para llegar tarde';
/** ¿Falló por no haber conexión (y no porque el servidor respondiera un error)? */
export const sinConexion = (e) => !(e instanceof ErrorApi) || e.status === 502 || e.status === 503 || e.status === 504;
export const MOTIVOS_REVISION = ['El PIN no entró a la primera', 'La tablet estaba lenta o sin conexión', 'Había fila para checar', 'Olvidé checar', MOTIVO_PERMISO];

export const rh = {
  respaldos: () => pedir('GET', '/rh/respaldos', { headers: rhHeaders() }),
  respaldar: () => pedir('POST', '/rh/respaldos', { headers: rhHeaders() }),
  exportacion: () => pedir('GET', '/rh/exportacion', { headers: rhHeaders() }),
  sitios: () => pedir('GET', '/rh/sitios', { headers: rhHeaders() }),
  altaSitio: (body) => pedir('POST', '/rh/sitios', { body, headers: rhHeaders() }),
  editarSitio: (id, body) => pedir('PATCH', `/rh/sitios/${id}`, { body, headers: rhHeaders() }),
  asignarSitio: (id, empleado_ids) => pedir('PUT', `/rh/sitios/${id}/empleados`, { body: { empleado_ids }, headers: rhHeaders() }),
  altaPunto: (id, nombre) => pedir('POST', `/rh/sitios/${id}/puntos`, { body: { nombre }, headers: rhHeaders() }),
  editarPunto: (id, body) => pedir('PATCH', `/rh/puntos/${id}`, { body, headers: rhHeaders() }),
  campo: (fecha) => pedir('GET', `/rh/campo?fecha=${fecha}`, { headers: rhHeaders() }),
  foto: (id) => pedir('GET', `/rh/fotos/${id}`, { headers: rhHeaders() }),
  usuarios: () => pedir('GET', '/rh/usuarios', { headers: rhHeaders() }),
  altaUsuario: (body) => pedir('POST', '/rh/usuarios', { body, headers: rhHeaders() }),
  editarUsuario: (id, body) => pedir('PATCH', `/rh/usuarios/${id}`, { body, headers: rhHeaders() }),
  restablecerUsuario: (id) => pedir('POST', `/rh/usuarios/${id}/contrasena`, { headers: rhHeaders() }),
  centros: () => pedir('GET', '/rh/centros', { headers: rhHeaders() }),
  altaCentro: (nombre, registro_patronal) => pedir('POST', '/rh/centros', { body: { nombre, registro_patronal }, headers: rhHeaders() }),
  editarCentro: (id, body) => pedir('PATCH', `/rh/centros/${id}`, { body, headers: rhHeaders() }),
  datosObligatorios: () => pedir('GET', '/rh/datos-obligatorios', { headers: rhHeaders() }),
  tamano: () => pedir('GET', '/rh/tamano', { headers: rhHeaders() }),
  tokenCentro: (id, desactivar = false) => pedir('POST', `/rh/centros/${id}/token`, { body: { desactivar }, headers: rhHeaders() }),
  resumen: (semana) => pedir('GET', `/rh/resumen${semana ? `?semana=${semana}` : ''}`, { headers: rhHeaders() }),
  empleados: () => pedir('GET', '/rh/empleados', { headers: rhHeaders() }),
  altaEmpleado: (body) => pedir('POST', '/rh/empleados', { body, headers: rhHeaders() }),
  editarEmpleado: (id, body) => pedir('PATCH', `/rh/empleados/${id}`, { body, headers: rhHeaders() }),
  importarEmpleados: (body) => pedir('POST', '/rh/empleados/importar', { body, headers: rhHeaders() }),
  nuevoPin: (id, body = {}) => pedir('POST', `/rh/empleados/${id}/pin`, { body, headers: rhHeaders() }),
  semanaEmpleado: (id, semana) => pedir('GET', `/rh/empleados/${id}/semana?semana=${semana}`, { headers: rhHeaders() }),
  correcciones: () => pedir('GET', '/rh/correcciones', { headers: rhHeaders() }),
  solicitarCorreccion: (body) => pedir('POST', '/rh/correcciones', { body, headers: rhHeaders() }),
  decidir: (id, body) => pedir('POST', `/rh/correcciones/${id}/decidir`, { body, headers: rhHeaders() }),
  hoy: () => pedir('GET', '/rh/hoy', { headers: rhHeaders() }),
  recordar: (id, tipo) => pedir('POST', `/rh/hoy/${id}/recordar`, { body: { tipo }, headers: rhHeaders() }),
  incidencias: (q) => pedir('GET', `/rh/incidencias?${new URLSearchParams(q)}`, { headers: rhHeaders() }),
  registrarIncidencia: (body) => pedir('POST', '/rh/incidencias', { body, headers: rhHeaders() }),
  cancelarIncidencia: (id, body) => pedir('POST', `/rh/incidencias/${id}/cancelar`, { body, headers: rhHeaders() }),
  vacaciones: (id) => pedir('GET', `/rh/empleados/${id}/vacaciones`, { headers: rhHeaders() }),
  ajustarVacaciones: (id, body) => pedir('POST', `/rh/empleados/${id}/vacaciones/ajuste`, { body, headers: rhHeaders() }),
  justificar: (body) => pedir('POST', '/rh/justificaciones', { body, headers: rhHeaders() }),
  firmas: (semana) => pedir('GET', `/rh/firmas?semana=${semana}`, { headers: rhHeaders() }),
  enviarFirmas: (body) => pedir('POST', '/rh/firmas/enviar', { body, headers: rhHeaders() }),
  recordar: (id) => pedir('POST', `/rh/firmas/${id}/recordar`, { headers: rhHeaders() }),
  verificar: () => pedir('GET', '/rh/cadena/verificar', { headers: rhHeaders() }),
  empresa: () => pedir('GET', '/rh/empresa', { headers: rhHeaders() }),
  guardarEmpresa: (body) => pedir('PATCH', '/rh/empresa', { body, headers: rhHeaders() }),
  convenios: () => pedir('GET', '/rh/convenios', { headers: rhHeaders() }),
  enviarConvenios: (body = {}) => pedir('POST', '/rh/convenios/enviar', { body, headers: rhHeaders() }),
  recordarConvenio: (id) => pedir('POST', `/rh/convenios/${id}/recordar`, { headers: rhHeaders() }),
  crearEnlace: (tipo, referencia) => pedir('POST', '/rh/enlaces', { body: { tipo, referencia }, headers: rhHeaders() }),
  enlaceCompartido: (id, medio) => pedir('POST', `/rh/enlaces/${id}/compartido`, { body: { medio }, headers: rhHeaders() }),
  vincularCelular: (id) => pedir('POST', `/rh/empleados/${id}/vincular`, { headers: rhHeaders() }),
  desvincularCelular: (id) => pedir('POST', `/rh/empleados/${id}/desvincular`, { headers: rhHeaders() }),
  restablecerNip: (id) => pedir('POST', `/rh/empleados/${id}/nip`, { headers: rhHeaders() }),
  convenioTablet: (id) => pedir('POST', `/rh/empleados/${id}/convenio-tablet`, { headers: rhHeaders() }),
  /** Descarga el expediente PDF y devuelve su huella SHA-256. */
  async expediente({ empleado_id, desde, hasta, generado_por }) {
    const q = new URLSearchParams({ empleado_id, desde, hasta, generado_por: generado_por || 'RH' });
    const r = await fetch(`/api/rh/expediente.pdf?${q}`, { headers: rhHeaders() });
    if (!r.ok) throw new ErrorApi(r.status, (await r.json().catch(() => null))?.error ?? `Error ${r.status}`);
    const nombre = /filename="?([^";]+)"?/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'expediente.pdf';
    const url = URL.createObjectURL(await r.blob());
    Object.assign(document.createElement('a'), { href: url, download: nombre }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { nombre, huella: r.headers.get('x-expediente-sha256') };
  },
  /** Exportación del registro (json, csv, incidencias, cambios, pdf). Se descarga como archivo. */
  async exportar(formato, filtros) {
    const r = await fetch(`/api/rh/exportar?${new URLSearchParams({ formato, ...filtros })}`, { headers: rhHeaders() });
    return bajarArchivo(r, `registro.${formato === 'pdf' || formato === 'json' ? formato : 'csv'}`);
  },
  /** Documento para la autoridad: ZIP con manifiesto SHA-256; devuelve la huella y el evento de la bitácora. */
  async documentoAutoridad(datos) {
    const r = await fetch('/api/rh/exportar/autoridad', { method: 'POST', headers: { ...rhHeaders(), 'content-type': 'application/json' }, body: JSON.stringify(datos) });
    const nombre = await bajarArchivo(r, 'documento-autoridad.zip');
    return { nombre, huella: r.headers.get('x-manifiesto-sha256'), evento: r.headers.get('x-evento-bitacora') };
  },
  /** Cumplimiento STPS: panel, capacitación presencial, contratos y archivos de evidencia. */
  cumplimiento: () => pedir('GET', '/rh/cumplimiento', { headers: rhHeaders() }),
  capacitacionPresencial: (datos) => pedir('POST', '/rh/capacitaciones', { body: datos, headers: rhHeaders() }),
  contrato: (empleadoId, datos) => pedir('POST', `/rh/empleados/${empleadoId}/contrato`, { body: datos, headers: rhHeaders() }),
  async verEvidencia(eventoId) {
    const r = await fetch(`/api/rh/evidencia/${eventoId}`, { headers: rhHeaders() });
    if (!r.ok) throw new ErrorApi(r.status, (await r.json().catch(() => null))?.error ?? `Error ${r.status}`);
    const url = URL.createObjectURL(await r.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
  /** Registro alterno: captura de la bitácora en papel y la hoja para imprimir. */
  registroAlterno: (datos) => pedir('POST', '/rh/registro-alterno', { body: datos, headers: rhHeaders() }),
  registrosAlternos: () => pedir('GET', '/rh/registro-alterno', { headers: rhHeaders() }),
  async formatoPapel(centroId) {
    const r = await fetch(`/api/rh/formato-papel${centroId ? `?centro_id=${centroId}` : ''}`, { headers: rhHeaders() });
    return bajarArchivo(r, 'bitacora-en-papel.pdf');
  },
  nomina: (semana) => pedir('GET', `/rh/nomina.csv?semana=${semana}`, { headers: rhHeaders() }),
  prenomina: (desde, hasta) => pedir('GET', `/rh/prenomina?desde=${desde}&hasta=${hasta}`, { headers: rhHeaders() }),
};

/** Guarda la respuesta como archivo con el nombre que manda el servidor. */
async function bajarArchivo(r, predeterminado) {
  if (!r.ok) throw new ErrorApi(r.status, (await r.json().catch(() => null))?.error ?? `Error ${r.status}`);
  const nombre = /filename="?([^";]+)"?/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? predeterminado;
  const url = URL.createObjectURL(await r.blob());
  Object.assign(document.createElement('a'), { href: url, download: nombre }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return nombre;
}

const yoHeaders = () => ({ 'x-dispositivo-token': tokens.dispositivo() });
export const yo = {
  solicitar: (telefono) => pedir('POST', '/yo/activar/solicitar', { body: { telefono } }),
  confirmar: (telefono, codigo) => pedir('POST', '/yo/activar/confirmar', { body: { telefono, codigo } }),
  estado: () => pedir('GET', '/yo', { headers: yoHeaders() }),
  checar: (tipo, lugar) => pedir('POST', '/yo/checar', { body: { tipo, lugar, hora_dispositivo: new Date().toISOString() }, headers: yoHeaders() }),
  salir: () => pedir('POST', '/yo/salir', { headers: yoHeaders() }),
  /** Registro de campo. Con poca señal se corta a los 25 s para no dejar esperando: queda guardado y se reintenta. */
  async campo(ruta, body) {
    const corte = new AbortController();
    const t = setTimeout(() => corte.abort(), 25_000);
    try { return await pedir('POST', `/yo/${ruta}`, { body, headers: yoHeaders(), signal: corte.signal }); } finally { clearTimeout(t); }
  },
  aviso: () => pedir('GET', '/yo/aviso', { headers: yoHeaders() }),
  registros: () => pedir('GET', '/yo/registros', { headers: yoHeaders() }),
  guia: () => pedir('GET', '/yo/guia', { headers: yoHeaders() }),
  capacitacion: (nip, guia) => pedir('POST', '/yo/capacitacion', { body: { nip, version: guia.version, hash: guia.hash }, headers: yoHeaders() }),
  correccion: (body) => pedir('POST', '/yo/correccion', { body, headers: yoHeaders() }),
  opciones: () => pedir('GET', '/yo/opciones'),
  vincular: (token) => pedir('POST', '/yo/vincular', { body: { token } }),
  // Firmar en la app: se ve con el dispositivo vinculado y se firma con el NIP.
  firmas: () => pedir('GET', '/yo/firmas', { headers: yoHeaders() }),
  semana: (resumen_id) => pedir('POST', '/yo/firmas/semana', { body: { resumen_id }, headers: yoHeaders() }),
  confirmarSemana: (resumen_id, nip) => pedir('POST', '/yo/firmas/semana/confirmar', { body: { resumen_id, nip, acepto: true }, headers: yoHeaders() }),
  objetarSemana: (resumen_id, motivo) => pedir('POST', '/yo/firmas/semana/objetar', { body: { resumen_id, motivo }, headers: yoHeaders() }),
  convenio: (convenio_id) => pedir('POST', '/yo/firmas/convenio', { body: { convenio_id }, headers: yoHeaders() }),
  firmarConvenio: (convenio_id, nip, aceptados) => pedir('POST', '/yo/firmas/convenio/firmar', { body: { convenio_id, nip, aceptados }, headers: yoHeaders() }),
  dudasConvenio: (convenio_id, motivo) => pedir('POST', '/yo/firmas/convenio/dudas', { body: { convenio_id, motivo }, headers: yoHeaders() }),
  nip: (actual, nip) => pedir('POST', '/yo/nip', { body: { actual, nip }, headers: yoHeaders() }),
  push: () => pedir('GET', '/yo/push', { headers: yoHeaders() }),
  suscribir: (suscripcion) => pedir('POST', '/yo/push', { body: { suscripcion }, headers: yoHeaders() }),
  desuscribir: () => pedir('DELETE', '/yo/push', { headers: yoHeaders() }),
};

export const convenios = {
  ver: (id, codigo) => pedir('POST', `/convenios/${id}/ver`, { body: { codigo } }),
  firmar: (id, codigo) => pedir('POST', `/convenios/${id}/firmar`, { body: { codigo, acepto: true } }),
  rechazar: (id, codigo, motivo) => pedir('POST', `/convenios/${id}/rechazar`, { body: { codigo, motivo } }),
};

/** Enlace de firma con NIP (público). Cada acción lleva el NIP. */
export const enlace = {
  info: (t) => pedir('GET', `/enlace/${t}`),
  abrir: (t, nip) => pedir('POST', `/enlace/${t}/abrir`, { body: { nip } }),
  confirmar: (t, nip) => pedir('POST', `/enlace/${t}/confirmar`, { body: { nip, acepto: true } }),
  objetar: (t, nip, motivo) => pedir('POST', `/enlace/${t}/objetar`, { body: { nip, motivo } }),
  firmarConvenio: (t, nip, aceptados) => pedir('POST', `/enlace/${t}/firmar-convenio`, { body: { nip, aceptados } }),
  dudas: (t, nip, motivo) => pedir('POST', `/enlace/${t}/dudas`, { body: { nip, motivo } }),
  crearNip: (t, clave, nip) => pedir('POST', `/enlace/${t}/crear-nip`, { body: { clave, nip } }),
};

export const firmas = {
  ver: (id, codigo) => pedir('POST', `/firmas/${id}/ver`, { body: { codigo } }),
  confirmar: (id, codigo) => pedir('POST', `/firmas/${id}/confirmar`, { body: { codigo, acepto: true } }),
  objetar: (id, codigo, motivo) => pedir('POST', `/firmas/${id}/objetar`, { body: { codigo, motivo } }),
};

// ---------- Formato ----------
const ZONA = 'America/Mexico_City';
export const hora = (d) => new Date(d).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit', timeZone: ZONA });
export const fechaCorta = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const fechaHora = (d) => new Date(d).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: ZONA });
export const fechaConAnio = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "HH:MM" en hora de la Ciudad de México (para <input type="time">). */
/**
 * Antes de iniciar otra jornada el mismo día en que ya terminó una: pide confirmación (un toque por error abriría
 * una jornada que no se puede borrar). La entrada normal de cada día sigue siendo de un solo toque.
 */
export function confirmarOtraJornada(ultima) {
  if (ultima?.tipo !== 'salida') return true;
  const dia = (x) => new Date(x).toLocaleDateString('en-CA', { timeZone: ZONA });
  if (dia(ultima.hora) !== dia(Date.now())) return true;
  return confirm(`Ya terminaste tu jornada de hoy a las ${hora(ultima.hora)}.\n\n¿Iniciar otra jornada hoy?`);
}

export const confirmarPausa = () => confirm('¿Salir a comer?\n\nMientras estés en pausa, ese tiempo no cuenta como trabajado.');

export const horaInput = (d) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: ZONA }).format(new Date(d));
/** Retardo en texto: "22 min" o "1 h 05 min". */
export const minutosTexto = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`);
export const sumarDias = (f, n) => { const d = new Date(`${f}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const h = (n) => `${Number(n).toLocaleString('es-MX', { maximumFractionDigits: 2 })} h`;

export const TIPOS = {
  entrada: 'Entrada',
  salida_comida: 'Salida a comer',
  regreso_comida: 'Regreso de comer',
  salida: 'Salida',
};
/** Catálogo de incidencias (lineamientos de la STPS). El olvido y la corrección son categorías de las correcciones. */
export const TIPOS_INCIDENCIA = {
  falta_injustificada: 'Falta injustificada', falta_justificada: 'Falta justificada (con goce)',
  permiso_con_goce: 'Permiso con goce', permiso_sin_goce: 'Permiso sin goce',
  vacaciones: 'Vacaciones', incapacidad: 'Incapacidad (IMSS)',
  comision: 'Comisión de trabajo', falla_tecnica: 'Falla técnica del sistema',
};
/** De una incapacidad solo se registran fechas, tipo y folio: nunca diagnóstico. */
export const TIPOS_INCAPACIDAD = { enfermedad_general: 'Enfermedad general', riesgo_trabajo: 'Riesgo de trabajo', maternidad: 'Maternidad' };
export const CATEGORIAS_CORRECCION = { olvido: 'Olvido de registro', correccion: 'Corrección de un registro', falla_tecnica: 'Falla técnica' };
/** Lo que se lee de una incidencia: tipo y folio en una incapacidad; la nota en las demás. */
export const detalleAusencia = (a) => (a.tipo === 'incapacidad'
  ? [TIPOS_INCAPACIDAD[a.tipo_incapacidad], a.tipo_incapacidad ? (a.folio ? `folio ${a.folio}` : 'sin folio') : null].filter(Boolean).join(', ')
  : a.motivo ?? a.nota ?? a.nombre ?? '');
/** Cómo se lee cada día sin jornada en las tablas. */
export const AUSENCIAS = { ...TIPOS_INCIDENCIA, festivo: 'Festivo', falta_por_validar: 'Falta por validar' };
export const MODALIDADES = { presencial: 'Presencial', campo: 'Campo', home_office: 'Home office', hibrido: 'Híbrido' };
export const LUGARES = { oficina: 'Oficina', casa: 'Casa', otro: 'Otro lugar', campo: 'Campo', sin_dato: 'Sin dato' };

/** Motivos por los que un trabajador está exento del registro electrónico (lineamientos de la STPS). */
export const MOTIVOS_EXENCION = {
  confianza: 'Personal de confianza o mando con autonomía para organizar su tiempo',
  ventas_fuera: 'Ventas, comercio, seguros o promoción fuera del centro de trabajo',
  autotransporte: 'Autotransporte, ferrocarriles, buques o tripulaciones aeronáuticas',
  otro: 'Otro trabajo especial',
};
