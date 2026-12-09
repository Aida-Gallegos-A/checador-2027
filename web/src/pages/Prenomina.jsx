// Prenómina para el contador: elegir el periodo de pago y descargar el Excel con días, incidencias y movimientos.
import { useState } from 'react';
import { rh, sumarDias } from '../api.js';
import { descargarPrenomina } from '../excel.js';

const hoyLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const finDeMes = (anio, mes) => new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10); // mes 1-12
const lunesDe = (f) => { const d = new Date(`${f}T00:00:00Z`).getUTCDay(); return sumarDias(f, d === 0 ? -6 : 1 - d); };

/** Periodos rápidos a partir de hoy. */
export function periodos(hoy = hoyLocal()) {
  const [a, m, d] = hoy.split('-').map(Number);
  const mm = String(m).padStart(2, '0');
  const mes = (anio, mesN) => [`${anio}-${String(mesN).padStart(2, '0')}-01`, finDeMes(anio, mesN)];
  const [ap, mp] = m === 1 ? [a - 1, 12] : [a, m - 1];
  const quincena = d <= 15 ? [`${a}-${mm}-01`, `${a}-${mm}-15`] : [`${a}-${mm}-16`, finDeMes(a, m)];
  const quincenaPasada = d <= 15 ? [`${ap}-${String(mp).padStart(2, '0')}-16`, finDeMes(ap, mp)] : [`${a}-${mm}-01`, `${a}-${mm}-15`];
  const lunes = lunesDe(hoy);
  return {
    quincena: { texto: 'Esta quincena', rango: quincena },
    quincena_pasada: { texto: 'Quincena pasada', rango: quincenaPasada },
    semana: { texto: 'Esta semana', rango: [lunes, sumarDias(lunes, 6)] },
    semana_pasada: { texto: 'Semana pasada', rango: [sumarDias(lunes, -7), sumarDias(lunes, -1)] },
    mes: { texto: 'Este mes', rango: mes(a, m) },
    mes_pasado: { texto: 'Mes pasado', rango: mes(ap, mp) },
  };
}

export default function Prenomina() {
  const opciones = periodos();
  const [elegido, setElegido] = useState('quincena');
  const [[desde, hasta], setRango] = useState(opciones.quincena.rango);
  const [ocupado, setOcupado] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [error, setError] = useState(null);

  function elegir(clave) {
    setElegido(clave);
    setRango(opciones[clave].rango);
    setResultado(null);
  }

  async function descargar() {
    setOcupado(true); setError(null); setResultado(null);
    try {
      const p = await rh.prenomina(desde, hasta);
      await descargarPrenomina(p);
      setResultado(p);
    } catch (e) { setError(e.message); }
    setOcupado(false);
  }

  return (
    <section className="tarjeta">
      <h2>Prenómina para el contador</h2>
      <p className="tenue">Un Excel con los días a pagar, faltas, permisos, incapacidades, vacaciones, horas extra, domingos y festivos trabajados
        de cada trabajador, más el detalle día por día. Envíaselo a tu contador para que programe los pagos.</p>
      <div className="periodos-prenomina">
        {Object.entries(opciones).map(([clave, o]) => (
          <button key={clave} type="button" className={elegido === clave ? 'boton boton-chico' : 'boton-secundario boton-chico'} onClick={() => elegir(clave)}>{o.texto}</button>
        ))}
      </div>
      <div className="fechas-prenomina">
        <label>Desde <input type="date" value={desde} onChange={(e) => { setRango([e.target.value, hasta]); setElegido(null); setResultado(null); }} /></label>
        <label>Hasta <input type="date" value={hasta} onChange={(e) => { setRango([desde, e.target.value]); setElegido(null); setResultado(null); }} /></label>
      </div>
      <button className="boton" onClick={descargar} disabled={ocupado || !desde || !hasta}>{ocupado ? 'Preparando…' : 'Descargar Excel'}</button>
      {resultado && (
        <p className={resultado.por_revisar.length ? 'texto-alerta' : 'texto-ok'} role="status">
          ✓ Descargado: {resultado.empleados.length} trabajador(es), {resultado.movimientos.length} movimiento(s).
          {resultado.por_revisar.length ? ` Ojo: hay ${resultado.por_revisar.length} pendiente(s) por revisar antes de pagar (hoja «Por revisar»).` : ' Sin pendientes.'}
          {resultado.en_curso ? ' El periodo aún no termina.' : ''}
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
