// «Mis registros» en la tablet: el trabajador entra con su PIN y su NIP de firma, ve los días de su plazo de
// aclaración y pide aclaraciones. La tablet es compartida: tras 1 minuto sin tocar nada se cierra sola.
import { useCallback, useEffect, useRef, useState } from 'react';
import MisRegistrosLista from './MisRegistrosLista.jsx';
import { kiosco } from '../api.js';

export const INACTIVIDAD_REGISTROS_MS = 60_000;

export default function KioscoRegistros({ pin, nip, datos, alSalir }) {
  const [d, setD] = useState(datos);
  const [restante, setRestante] = useState(INACTIVIDAD_REGISTROS_MS / 1000);
  const ultimo = useRef(Date.now());
  const actividad = useCallback(() => { ultimo.current = Date.now(); }, []);

  useEffect(() => {
    const t = setInterval(() => {
      const quedan = Math.ceil((INACTIVIDAD_REGISTROS_MS - (Date.now() - ultimo.current)) / 1000);
      if (quedan <= 0) { clearInterval(t); alSalir(); return; }
      setRestante(quedan);
    }, 1000);
    return () => clearInterval(t);
  }, [alSalir]);

  async function enviar(x) {
    actividad();
    await kiosco.aclaracion(pin, nip, x);
    setD(await kiosco.misRegistros(pin, nip));
  }

  return (
    <section className="kiosco-centro kiosco-registros" onPointerDown={actividad} onScroll={actividad}>
      <p className="sobretitulo">Mis registros</p>
      <h1>{d.empleado.nombre}</h1>
      <div className="tarjeta mi-registros">
        <MisRegistrosLista d={d} onEnviar={enviar} onActividad={actividad} />
      </div>
      <p className="tenue">{restante <= 15 ? `Se cierra en ${restante} s si no tocas nada.` : 'Se cierra solo tras 1 minuto sin uso.'}</p>
      <button className="boton boton-grande" onClick={alSalir}>Salir</button>
    </section>
  );
}
