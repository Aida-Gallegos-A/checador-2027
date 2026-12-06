// RH genera un enlace de firma (7 días, se abre con el NIP del trabajador) y lo comparte desde su propio WhatsApp
// o lo copia. Cada vez queda constancia en la bitácora. Correo: pendiente (se decidió posponerlo).
import { useEffect, useState } from 'react';
import { rh } from '../api.js';

export default function CompartirEnlace({ tipo, referencia, nombre, onCerrar }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [hecho, setHecho] = useState(null);

  useEffect(() => { rh.crearEnlace(tipo, referencia).then(setD).catch((e) => setError(e.message)); }, [tipo, referencia]);

  const registrar = (medio) => rh.enlaceCompartido(d.enlace_id, medio).catch(() => { /* el enlace ya está creado; no detiene a RH */ });
  async function copiar() {
    try { await navigator.clipboard.writeText(d.texto); } catch { window.prompt('Copia el mensaje:', d.texto); }
    await registrar('copiado');
    setHecho('Mensaje con el enlace copiado. Pégalo en el chat o correo que uses con la persona.');
  }

  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal modal-chico" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Enlace de firma">
        <header className="modal-cabeza">
          <h2>Enlace de firma para {nombre}</h2>
          <button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button>
        </header>
        {error && <p className="error">{error}</p>}
        {!d && !error && <p>Generando…</p>}
        {d && (
          <>
            <p className="tenue">Vence en 7 días. Antes de escribir su NIP solo se ve el nombre de la empresa. Si generas otro, este deja de servir.</p>
            {!d.tiene_nip && (
              <p className="nota-alerta">{nombre} aún no tiene NIP de firma. Puede crearlo en la tablet («Tengo algo por firmar» → «Mi NIP de firma»)
                o con una clave temporal: en <strong>Empleados</strong> usa «Restablecer NIP» y entrégasela en persona.</p>
            )}
            <p className="compartir-url">{d.url}</p>
            <div className="compartir-botones">
              {d.whatsapp_url
                ? <a className="boton" href={d.whatsapp_url} target="_blank" rel="noreferrer" onClick={() => { registrar('whatsapp'); setHecho('Se abrió WhatsApp con el mensaje listo; solo toca enviar.'); }}>Enviar por WhatsApp</a>
                : <p className="tenue">Sin teléfono registrado: copia el enlace y compártelo como prefieras.</p>}
              <button className="boton-secundario" onClick={copiar}>Copiar enlace</button>
              <button className="boton-secundario" disabled title="Pendiente">Enviar por correo (próximamente)</button>
            </div>
            {hecho && <p className="texto-ok" role="status">{hecho}</p>}
            <p className="tenue">«Enviar por WhatsApp» abre WhatsApp en tu teléfono o computadora con el mensaje escrito; lo envías tú, desde tu número.</p>
          </>
        )}
      </div>
    </div>
  );
}
