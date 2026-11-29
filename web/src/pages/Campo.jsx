// Panel de RH · Campo: qué registró cada quien hoy, rondines, y los sitios con su gente y sus códigos QR.
import qrcode from 'qrcode-generator';
import { useCallback, useEffect, useState } from 'react';
import { fechaHora, hora, rh, sumarDias, TIPOS } from '../api.js';

const hoyMX = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
const ACCION = { llegada: 'Llegada a visita', salida: 'Salida de visita', punto: 'Punto de rondín' };
const BANDERA = {
  fuera_de_zona: 'lejos del sitio', sin_ubicacion: 'sin ubicación', sin_foto: 'sin selfie', gps_impreciso: 'GPS impreciso',
  sin_conexion: 'sin conexión', sin_convenio: 'sin convenio firmado', fuera_de_jornada: 'fuera de jornada',
  secuencia_irregular: 'fuera de secuencia', hora_dispositivo_no_cuadra: 'reloj del teléfono desfasado',
};
const mapa = (g) => `https://www.google.com/maps?q=${g.lat},${g.lng}`;

export default function Campo({ onAviso }) {
  const [sitios, setSitios] = useState(null);
  const [empleados, setEmpleados] = useState([]);
  const [error, setError] = useState(null);
  const cargar = useCallback(() => {
    rh.sitios().then(setSitios).catch((e) => setError(e.message));
    rh.empleados().then((l) => setEmpleados(l.filter((e) => e.activo && e.modalidad === 'campo'))).catch((e) => setError(e.message));
  }, []);
  useEffect(() => { cargar(); }, [cargar]);
  return (
    <>
      {error && <p className="error">{error}</p>}
      <Dia onAviso={onAviso} />
      <Sitios sitios={sitios} empleados={empleados} onCambio={cargar} onAviso={onAviso} />
    </>
  );
}

function Dia({ onAviso }) {
  const [fecha, setFecha] = useState(hoyMX);
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [foto, setFoto] = useState(null);

  const cargar = useCallback(() => rh.campo(fecha).then((x) => { setD(x); setError(null); }).catch((e) => setError(e.message)), [fecha]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => () => { if (foto) URL.revokeObjectURL(foto.url); }, [foto]);

  async function verFoto(r) {
    try { setFoto({ url: URL.createObjectURL(await rh.foto(r.id)), texto: `${r.empleado} · ${fechaHora(r.hora)}` }); } catch (e) { setError(e.message); }
  }
  async function pedirConvenio(e) {
    try {
      const r = await rh.enviarConvenios({ empleado_ids: [e.id] });
      const env = r.enviados[0];
      if (!env) { setError(`No se envió a ${e.nombre}: ${r.omitidos[0]?.motivo ?? 'sin motivo'}`); return; }
      onAviso(env.codigo_demo
        ? <span>Modo demo, convenio de {e.nombre}: <a href={`#/convenio/${env.convenio_id}`} target="_blank" rel="noreferrer">{env.codigo_demo}</a></span>
        : `Convenio de campo enviado a ${e.nombre}.`);
    } catch (err) { setError(err.message); }
  }

  return (
    <section className="tarjeta">
      <div className="acciones acciones-entre">
        <h2>El día en campo</h2>
        <div className="acciones fecha-dia">
          <button className="boton-secundario" onClick={() => setFecha(sumarDias(fecha, -1))} aria-label="Día anterior">‹</button>
          <input type="date" value={fecha} max={hoyMX()} onChange={(e) => e.target.value && setFecha(e.target.value)} aria-label="Fecha" />
          <button className="boton-secundario" disabled={fecha >= hoyMX()} onClick={() => setFecha(sumarDias(fecha, 1))} aria-label="Día siguiente">›</button>
          <button className="enlace" onClick={cargar}>Actualizar</button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {!d ? <p className="tenue">Cargando…</p> : (
        <>
          {d.sin_convenio.length > 0 && (
            <div className="nota-alerta">
              <strong>Sin convenio de campo vigente firmado.</strong> Se registra su hora, pero no su selfie ni su ubicación:
              <ul className="registros">
                {d.sin_convenio.map((e) => (
                  <li key={e.id}><span>{e.nombre}</span>
                    {e.telefono ? <button className="enlace" onClick={() => pedirConvenio(e)}>Enviar convenio</button> : <span className="tenue">Captura su teléfono en Empleados</span>}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="tabla-scroll">
            <table>
              <thead><tr><th>Hora</th><th>Trabajador</th><th>Registro</th><th>Ubicación</th><th>Revisar</th><th /></tr></thead>
              <tbody>
                {d.registros.map((r) => (
                  <tr key={r.id}>
                    <td>{hora(r.hora)}{r.sin_conexion && <><br /><small className="tenue">recibido {fechaHora(r.recibido_en)}</small></>}</td>
                    <td><strong>{r.empleado}</strong></td>
                    <td>{(r.clase === 'visita' ? ACCION : TIPOS)[r.tipo]}<br /><small className="tenue">{[r.lugar, r.punto, r.nota].filter(Boolean).join(' · ')}</small></td>
                    <td>{r.gps ? <a href={mapa(r.gps)} target="_blank" rel="noreferrer">Ver mapa</a> : <span className="tenue">—</span>}
                      {r.sitio && <><br /><small className="tenue">a {r.sitio.distancia_m} m de {r.sitio.nombre}</small></>}</td>
                    <td className="texto-alerta">{r.banderas.map((b) => BANDERA[b] ?? b).join(', ')}</td>
                    <td>{r.tiene_foto && <button className="enlace" onClick={() => verFoto(r)}>Ver selfie</button>}</td>
                  </tr>
                ))}
                {d.registros.length === 0 && <tr><td colSpan={6} className="tenue">Sin registros de campo este día.</td></tr>}
              </tbody>
            </table>
          </div>
          {d.rondas.length > 0 && (
            <>
              <h3>Rondines</h3>
              <div className="tabla-scroll">
                <table>
                  <thead><tr><th>Sitio</th><th>Punto</th><th>Pases del día</th><th>Último</th></tr></thead>
                  <tbody>
                    {d.rondas.map((p) => (
                      <tr key={p.id}><td>{p.sitio}</td><td>{p.nombre}</td>
                        <td>{p.pases || <span className="texto-alerta">Sin pases</span>}</td><td>{p.ultimo ? hora(p.ultimo) : '—'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
      {foto && (
        <div className="modal-fondo" onClick={() => setFoto(null)}>
          <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Selfie">
            <header className="modal-cabeza"><h2>{foto.texto}</h2><button className="cerrar" onClick={() => setFoto(null)} aria-label="Cerrar">×</button></header>
            <img src={foto.url} alt={`Selfie de ${foto.texto}`} style={{ width: '100%', borderRadius: 8 }} />
          </div>
        </div>
      )}
    </section>
  );
}

function Sitios({ sitios, empleados, onCambio, onAviso }) {
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);

  async function guardar(e) {
    e.preventDefault();
    const [lat, lng] = form.coordenadas.split(',').map((x) => (x.trim() ? Number(x) : NaN));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) { setError('Escribe la ubicación como latitud, longitud. Por ejemplo: 19.4326, -99.1332'); return; }
    const cuerpo = { nombre: form.nombre, lat, lng, radio_m: Number(form.radio_m) };
    try {
      if (form.id) await rh.editarSitio(form.id, cuerpo); else await rh.altaSitio(cuerpo);
      setForm(null); setError(null); onCambio(); onAviso('Sitio guardado.');
    } catch (err) { setError(err.message); }
  }
  function aqui() {
    if (!navigator.geolocation) { setError('Este navegador no da la ubicación'); return; }
    navigator.geolocation.getCurrentPosition(
      ({ coords: c }) => setForm((f) => f && { ...f, coordenadas: `${c.latitude.toFixed(6)}, ${c.longitude.toFixed(6)}` }),
      () => setError('No se pudo obtener tu ubicación. Da permiso o escribe las coordenadas.'), { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  return (
    <section className="tarjeta">
      <div className="acciones acciones-entre">
        <h2>Sitios</h2>
        {!form && <button className="boton" onClick={() => setForm({ nombre: '', coordenadas: '', radio_m: 150 })}>Agregar sitio</button>}
      </div>
      <p className="tenue">Si alguien tiene sitios asignados y registra lejos de todos, se marca para revisión; nunca se bloquea. A quien se mueve todo el día no le asignes sitios.</p>
      {error && <p className="error">{error}</p>}
      {form && (
        <form className="formulario" onSubmit={guardar}>
          <label>Nombre<input required maxLength={120} value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Bodega norte, Cliente X…" autoFocus /></label>
          <label>Ubicación (latitud, longitud)
            <input required value={form.coordenadas} onChange={(e) => setForm({ ...form, coordenadas: e.target.value })} placeholder="19.4326, -99.1332" />
            <small className="tenue">En Google Maps: clic derecho sobre el lugar y copia los dos números.</small>
          </label>
          <button type="button" className="enlace" onClick={aqui}>Estoy en el sitio: usar mi ubicación</button>
          <label>Radio en metros<input type="number" min={30} max={5000} required value={form.radio_m} onChange={(e) => setForm({ ...form, radio_m: e.target.value })} /></label>
          <div className="acciones"><button className="boton">Guardar</button><button type="button" className="boton-secundario" onClick={() => { setForm(null); setError(null); }}>Cancelar</button></div>
        </form>
      )}
      {!sitios ? <p className="tenue">Cargando…</p> : sitios.map((s) => (
        <Sitio key={s.id} s={s} empleados={empleados} onCambio={onCambio} onError={setError} onAviso={onAviso}
          onEditar={() => setForm({ id: s.id, nombre: s.nombre, coordenadas: `${s.lat}, ${s.lng}`, radio_m: s.radio_m })} />
      ))}
      {sitios?.length === 0 && <p className="tenue">Aún no hay sitios.</p>}
    </section>
  );
}

function Sitio({ s, empleados, onCambio, onEditar, onError, onAviso }) {
  const [abierto, setAbierto] = useState(false);
  const [punto, setPunto] = useState('');
  const hacer = async (fn, aviso) => { try { await fn(); onError(null); onCambio(); if (aviso) onAviso(aviso); } catch (e) { onError(e.message); } };
  const alternar = (id) => {
    // Solo se mandan los que hoy son de campo: quien cambió de modalidad deja de estar asignado.
    const actuales = empleados.map((e) => e.id).filter((x) => s.empleado_ids.includes(x));
    hacer(() => rh.asignarSitio(s.id, actuales.includes(id) ? actuales.filter((x) => x !== id) : [...actuales, id]));
  };
  const activos = s.puntos.filter((p) => p.activo);
  return (
    <div className={`sitio ${s.activo ? '' : 'fila-baja'}`}>
      <div className="acciones acciones-entre">
        <div><strong>{s.nombre}</strong> <span className="tenue">· radio {s.radio_m} m · {s.empleado_ids.length} asignados · {activos.length} puntos</span></div>
        <div className="celda-acciones">
          <a className="enlace" href={mapa(s)} target="_blank" rel="noreferrer">Mapa</a>
          <button className="enlace" onClick={onEditar}>Editar</button>
          <button className="enlace" onClick={() => setAbierto(!abierto)}>{abierto ? 'Cerrar' : 'Gente y rondín'}</button>
          <button className="enlace" onClick={() => hacer(() => rh.editarSitio(s.id, { activo: !s.activo }))}>{s.activo ? 'Desactivar' : 'Activar'}</button>
        </div>
      </div>
      {abierto && (
        <div className="dos-columnas">
          <div>
            <h3>Asignados</h3>
            {empleados.map((e) => (
              <label key={e.id} className="casilla"><input type="checkbox" checked={s.empleado_ids.includes(e.id)} onChange={() => alternar(e.id)} /> {e.nombre}</label>
            ))}
            {empleados.length === 0 && <p className="tenue">No hay empleados con modalidad de campo.</p>}
          </div>
          <div>
            <h3>Puntos de rondín</h3>
            <ul className="registros">
              {s.puntos.map((p) => (
                <li key={p.id}><span className={p.activo ? '' : 'tenue'}>{p.nombre}</span>
                  <button className="enlace" onClick={() => hacer(() => rh.editarPunto(p.id, { activo: !p.activo }))}>{p.activo ? 'Desactivar' : 'Activar'}</button></li>
              ))}
            </ul>
            <form className="acciones" onSubmit={(e) => { e.preventDefault(); hacer(() => rh.altaPunto(s.id, punto)); setPunto(''); }}>
              <input required maxLength={120} value={punto} onChange={(e) => setPunto(e.target.value)} placeholder="Nombre del punto" aria-label="Nombre del punto" />
              <button className="boton-secundario">Agregar</button>
            </form>
            {activos.length > 0 && <button className="boton" onClick={() => { if (!imprimirQr(s, activos)) onError('El navegador bloqueó la ventana para imprimir. Permite ventanas emergentes.'); }}>Imprimir códigos QR</button>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Hoja para imprimir: un QR por punto. Al escanearlo se abre Mi checador en el teléfono del trabajador. */
function imprimirQr(sitio, puntos) {
  const v = window.open('', '_blank');
  if (!v) return false;
  const doc = v.document;
  doc.title = `Rondín ${sitio.nombre}`;
  doc.body.style.cssText = 'font-family:system-ui,sans-serif;display:grid;grid-template-columns:1fr 1fr;gap:24px;padding:24px;color:#000;background:#fff';
  for (const p of puntos) {
    const qr = qrcode(0, 'M');
    qr.addData(`${location.origin}${location.pathname}#/mi?punto=${encodeURIComponent(p.codigo)}`);
    qr.make();
    const caja = doc.createElement('div');
    caja.style.cssText = 'text-align:center;border:1px dashed #999;padding:16px;break-inside:avoid';
    const img = doc.createElement('img');
    img.src = qr.createDataURL(6, 12);
    img.style.maxWidth = '100%';
    const h = doc.createElement('h2');
    h.textContent = p.nombre;
    const t = doc.createElement('p');
    t.textContent = `${sitio.nombre} · Escanea con la cámara de tu teléfono`;
    caja.append(img, h, t);
    doc.body.append(caja);
  }
  setTimeout(() => v.print(), 400);
  return true;
}
