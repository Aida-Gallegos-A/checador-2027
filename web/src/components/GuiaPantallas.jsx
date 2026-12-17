// Guía del registro de jornada (lineamientos de la STPS): unas pantallas cortas, una a la vez. La usan la tablet y
// Mi checador; al final cada uno pide su confirmación (PIN en la tablet, NIP en Mi checador).
import { useEffect, useState } from 'react';

export default function GuiaPantallas({ guia, alTerminar, alSalir, inactividadMs = null, textoTerminar = 'Terminé la guía' }) {
  const [i, setI] = useState(0);
  const p = guia.pantallas[i];
  const ultima = i === guia.pantallas.length - 1;

  // En la tablet, si nadie toca nada, vuelve al inicio.
  useEffect(() => {
    if (!inactividadMs) return undefined;
    const t = setTimeout(alSalir, inactividadMs);
    return () => clearTimeout(t);
  }, [i, inactividadMs, alSalir]);

  return (
    <div className="guia">
      <p className="sobretitulo">Guía del registro de jornada · {i + 1} de {guia.pantallas.length}</p>
      <h2>{p.titulo}</h2>
      <ul>{p.puntos.map((x) => <li key={x}>{x}</li>)}</ul>
      <div className="guia-puntos" aria-hidden>
        {guia.pantallas.map((x, n) => <span key={x.titulo} className={n === i ? 'activo' : ''} />)}
      </div>
      <div className="acciones">
        {i > 0 ? <button type="button" className="boton-secundario boton-grande" onClick={() => setI(i - 1)}>Anterior</button>
          : <button type="button" className="boton-secundario boton-grande" onClick={alSalir}>Salir</button>}
        {ultima ? <button type="button" className="boton boton-grande" onClick={alTerminar}>{textoTerminar}</button>
          : <button type="button" className="boton boton-grande" onClick={() => setI(i + 1)}>Siguiente</button>}
      </div>
    </div>
  );
}
