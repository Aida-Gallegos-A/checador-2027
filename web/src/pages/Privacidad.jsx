// Avisos de privacidad: el de Codiwork (#/privacidad) y el de la empresa, para sus trabajadores.
import { useState } from 'react';
import Marca from '../components/Marca.jsx';
import { AVISO_CORTO, AVISO_INTEGRAL, FECHA } from '../legal.js';

export default function Privacidad() {
  return (
    <main className="inicio inicio-ancho legal">
      <Marca grande />
      <h1>{AVISO_INTEGRAL.titulo}</h1>
      <p className="tenue">Última actualización: {FECHA}</p>
      {AVISO_INTEGRAL.secciones.map(([t, ps]) => (
        <section key={t}><h2>{t}</h2>{ps.map((p) => <p key={p}>{p}</p>)}</section>
      ))}
      <p><a href="#/">Volver al inicio</a></p>
    </main>
  );
}

/** Aviso simplificado de Codiwork para quienes administran o usan una cuenta. */
export function AvisoCuenta() {
  return <p className="aviso-corto">{AVISO_CORTO} <a href="#/privacidad" target="_blank" rel="noreferrer">Aviso de privacidad integral</a></p>;
}

/** Aviso de la empresa para su trabajador: versión corta y, al tocar, el texto completo. `cargar` trae { empresa, domicilio, correo, texto }. */
export function AvisoEmpresa({ empresa, resumen, cargar }) {
  const [aviso, setAviso] = useState(null);
  const [error, setError] = useState(null);
  async function abrir() {
    try { setAviso(await cargar()); setError(null); } catch (e) { setError(e.message); }
  }
  return (
    <>
      <p className="aviso-corto">
        <strong>{empresa}</strong> es responsable de tus datos. {resumen}{' '}
        <button type="button" className="enlace" onClick={abrir}>Aviso de privacidad</button>
        {error && <span className="texto-critico"> No se pudo abrir: {error}</span>}
      </p>
      {aviso && (
        <div className="modal-fondo" onClick={() => setAviso(null)}>
          <div className="modal legal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Aviso de privacidad">
            <header className="modal-cabeza"><h2>Aviso de privacidad</h2><button className="cerrar" onClick={() => setAviso(null)} aria-label="Cerrar">×</button></header>
            {aviso.texto.split('\n\n').map((p) => <p key={p}>{p}</p>)}
          </div>
        </div>
      )}
    </>
  );
}
