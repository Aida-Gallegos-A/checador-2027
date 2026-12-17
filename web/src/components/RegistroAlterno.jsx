// Registro alterno (lineamientos de la STPS): sin luz o con la tablet descompuesta se usa la bitácora en papel y RH la
// captura aquí con la foto o el escaneo de la hoja firmada. Una hoja trae a varias personas: después de guardar a
// una se conservan la fecha, el motivo y la hoja, y solo se cambian la persona y sus horas.
import { useEffect, useState } from 'react';
import { fechaCorta, rh, TIPOS } from '../api.js';

const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const MOTIVOS = ['Sin luz', 'Tablet descompuesta', 'Sin internet'];
const HORAS = ['entrada', 'salida_comida', 'regreso_comida', 'salida'];
const MAX_LADO = 2000;

/** Data URL de la hoja: las fotos se reducen (las del teléfono pesan mucho); el PDF va tal cual. */
export async function leerHoja(archivo) {
  if (archivo.type === 'application/pdf') {
    if (archivo.size > 2.5 * 1024 * 1024) throw new Error('El PDF pesa más de 2.5 MB. Escanéalo con menos resolución.');
    return new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => mal(r.error); r.readAsDataURL(archivo); });
  }
  if (!archivo.type.startsWith('image/')) throw new Error('Sube una foto o un PDF de la hoja');
  const img = await createImageBitmap(archivo);
  const k = Math.min(1, MAX_LADO / Math.max(img.width, img.height));
  const lienzo = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
  return lienzo.toDataURL('image/jpeg', 0.85);
}

export default function RegistroAlterno({ usuario, onCambio, onAviso }) {
  const [empleados, setEmpleados] = useState([]);
  const [centros, setCentros] = useState([]);
  const [lista, setLista] = useState(null);
  const [f, setF] = useState({ empleado_id: '', fecha: hoy(), generado_en: '', motivo: MOTIVOS[0], otro: '', autorizacion: '', entrada: '', salida_comida: '', regreso_comida: '', salida: '' });
  const [hoja, setHoja] = useState(null); // { nombre, dataUrl }
  const [centroFormato, setCentroFormato] = useState('');
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [diasMax, setDiasMax] = useState(15);

  const cargar = () => rh.registrosAlternos().then((r) => { setLista(r.registros); setDiasMax(r.dias_max); }).catch((e) => setError(e.message));
  useEffect(() => {
    rh.empleados().then((l) => setEmpleados(l.filter((e) => e.activo !== false))).catch(() => {});
    rh.centros().then(setCentros).catch(() => {});
    cargar();
  }, []);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const atraso = f.fecha ? diasEntre(f.fecha, hoy()) : 0;
  const necesitaAdmin = atraso > diasMax;
  const esAdmin = usuario?.rol === 'admin';

  async function elegirHoja(e) {
    const a = e.target.files?.[0];
    if (!a) return;
    setError(null);
    try { setHoja({ nombre: a.name, dataUrl: await leerHoja(a) }); } catch (err) { setHoja(null); setError(err.message); e.target.value = ''; }
  }

  async function guardar(e) {
    e.preventDefault();
    setError(null);
    if (!hoja) { setError('Sube la foto o el escaneo de la hoja firmada'); return; }
    setOcupado(true);
    try {
      const r = await rh.registroAlterno({
        empleado_id: Number(f.empleado_id), fecha: f.fecha, generado_en: f.generado_en,
        motivo: f.motivo === 'otro' ? f.otro : f.motivo, evidencia: hoja.dataUrl,
        ...Object.fromEntries(HORAS.map((h) => [h, f[h]])),
        ...(necesitaAdmin ? { autorizacion: f.autorizacion } : {}),
      });
      onAviso(`Se capturaron ${r.eventos.length} ${r.eventos.length === 1 ? 'hora' : 'horas'} de ${r.empleado.nombre}. Las verá en su resumen semanal para confirmarlas u objetarlas.`);
      setF({ ...f, empleado_id: '', entrada: '', salida_comida: '', regreso_comida: '', salida: '' });
      cargar();
      onCambio?.();
    } catch (err) { setError(err.message); }
    setOcupado(false);
  }

  async function imprimir() {
    setError(null);
    try { await rh.formatoPapel(centroFormato); } catch (err) { setError(err.message); }
  }

  return (
    <section className="tarjeta registro-alterno">
      <h2>Registro alterno: bitácora en papel</h2>
      <p className="tenue">Si se va la luz o la tablet se descompone, en la entrada se usa la hoja en papel y aquí se captura con la foto de la hoja firmada.
        Cada hora queda marcada como alterna (falla técnica) y la persona la ve en su resumen semanal. Pasados {diasMax} días solo un administrador puede capturarla.
        Si la tablet solo se quedó sin internet no hace falta: sigue registrando y envía todo al volver la conexión.</p>

      <div className="registro-alterno-formato">
        <label>Hoja para imprimir
          <select value={centroFormato} onChange={(e) => setCentroFormato(e.target.value)}>
            <option value="">Todos los trabajadores</option>
            {centros.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </label>
        <button type="button" className="boton-secundario" onClick={imprimir}>Descargar hoja en blanco (PDF)</button>
      </div>

      <form className="formulario" onSubmit={guardar}>
        <div className="registro-alterno-hoja">
          <label>Fecha de la hoja
            <input type="date" required max={hoy()} value={f.fecha} onChange={set('fecha')} />
          </label>
          <label>Se llenó (fecha y hora)
            <input type="datetime-local" required value={f.generado_en} onChange={set('generado_en')} />
          </label>
          <label>¿Qué falló?
            <select value={f.motivo} onChange={set('motivo')}>
              {MOTIVOS.map((m) => <option key={m}>{m}</option>)}
              <option value="otro">Otro</option>
            </select>
          </label>
          {f.motivo === 'otro' && <label>Describe la falla<input required maxLength={300} value={f.otro} onChange={set('otro')} /></label>}
          <label>Foto o escaneo de la hoja firmada
            <input type="file" accept="image/*,application/pdf" onChange={elegirHoja} />
            {hoja && <small className="tenue">Hoja cargada: {hoja.nombre}. Se usa para todas las personas que captures.</small>}
          </label>
        </div>

        {necesitaAdmin && !esAdmin && <p className="error">Esta hoja tiene {atraso} días de atraso. Pasados {diasMax} días solo un administrador de la empresa puede capturarla.</p>}
        {necesitaAdmin && esAdmin && (
          <label>Autorización: esta hoja tiene {atraso} días de atraso. Escribe por qué autorizas capturarla
            <textarea required minLength={10} maxLength={500} value={f.autorizacion} onChange={set('autorizacion')} />
          </label>
        )}

        <label>Trabajador
          <select required value={f.empleado_id} onChange={set('empleado_id')}>
            <option value="">Elige a la persona</option>
            {empleados.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}
          </select>
        </label>
        <div className="registro-alterno-horas">
          {HORAS.map((h) => (
            <label key={h}>{TIPOS[h]}<input type="time" value={f[h]} onChange={set(h)} /></label>
          ))}
        </div>
        <small className="tenue">Captura las horas tal como están en la hoja; deja en blanco las que no aparecen.</small>
        {error && <p className="error">{error}</p>}
        <div className="acciones">
          <button className="boton" disabled={ocupado || (necesitaAdmin && !esAdmin)}>{ocupado ? 'Guardando…' : 'Guardar horas de esta persona'}</button>
        </div>
      </form>

      {lista?.length > 0 && (
        <>
          <h3>Capturado en los últimos 60 días</h3>
          <div className="tabla-scroll">
            <table>
              <thead><tr><th>Fecha</th><th>Trabajador</th><th>Falla</th><th>Capturó</th><th>Atraso</th></tr></thead>
              <tbody>
                {lista.map((r) => (
                  <tr key={r.id}>
                    <td>{fechaCorta(r.fecha)}</td><td>{r.empleado}</td><td>{r.motivo}</td><td>{r.capturado_por}</td>
                    <td>{r.dias_atraso} {r.dias_atraso === 1 ? 'día' : 'días'}{r.autorizado_por ? ` · autorizó ${r.autorizado_por}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
