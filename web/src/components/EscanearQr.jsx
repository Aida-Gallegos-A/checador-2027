// Escanea el QR de vinculación con la cámara, dentro de Mi checador.
// Hace falta en iPhone: la app de la pantalla de inicio guarda sus datos aparte de Safari, así que el
// celular tiene que vincularse desde la propia app (si se escanea con la cámara, queda vinculado Safari).
import { useEffect, useRef, useState } from 'react';

/** Saca el token de un enlace de vinculación (…/v/<token> o …#/mi?vincular=<token>). */
export function tokenDeQr(texto) {
  const m = /\/v\/([A-Za-z0-9_-]{20,40})(?:[?#/]|$)/.exec(texto) ?? /[?&]vincular=([A-Za-z0-9_-]{20,40})/.exec(texto);
  return m?.[1] ?? null;
}

export default function EscanearQr({ onToken, onCancelar }) {
  const video = useRef(null);
  const [error, setError] = useState(null);
  const [aviso, setAviso] = useState(null);
  const alLeer = useRef(onToken); // la cámara no se reinicia aunque cambie la función
  alLeer.current = onToken;

  useEffect(() => {
    let flujo = null;
    let vivo = true;
    let espera = null;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('sin-camara');
        const [{ default: jsQR }, medios] = await Promise.all([
          import('jsqr'),
          navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }),
        ]);
        flujo = medios;
        if (!vivo) { flujo.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current;
        v.srcObject = flujo;
        v.setAttribute('playsinline', ''); // iPhone: sin esto abre el video a pantalla completa
        await v.play();
        const lienzo = document.createElement('canvas');
        const ctx = lienzo.getContext('2d', { willReadFrequently: true });
        const leer = () => {
          if (!vivo) return;
          if (v.videoWidth) {
            const escala = Math.min(1, 640 / v.videoWidth);
            lienzo.width = Math.round(v.videoWidth * escala);
            lienzo.height = Math.round(v.videoHeight * escala);
            ctx.drawImage(v, 0, 0, lienzo.width, lienzo.height);
            const qr = jsQR(ctx.getImageData(0, 0, lienzo.width, lienzo.height).data, lienzo.width, lienzo.height, { inversionAttempts: 'dontInvert' });
            if (qr?.data) {
              const token = tokenDeQr(qr.data);
              if (token) { vivo = false; alLeer.current(token); return; }
              setAviso('Ese código no es el de Codiwork. Apunta al QR que te muestra RH.');
            }
          }
          espera = setTimeout(leer, 200);
        };
        leer();
      } catch (e) {
        setError(e?.name === 'NotAllowedError'
          ? 'No diste permiso para usar la cámara. Actívalo en Ajustes → Codiwork (o Safari) → Cámara, y vuelve a intentarlo.'
          : 'No se pudo abrir la cámara de este celular.');
      }
    })();
    return () => { vivo = false; clearTimeout(espera); flujo?.getTracks().forEach((t) => t.stop()); };
  }, []);

  return (
    <div className="escaner">
      {error ? <p className="error">{error}</p> : (
        <>
          <video ref={video} className="escaner-video" muted playsInline />
          <p className="tenue">Apunta al código QR que te muestra RH en su pantalla.</p>
          {aviso && <p className="texto-alerta">{aviso}</p>}
        </>
      )}
      <button type="button" className="boton-secundario" onClick={onCancelar}>Cancelar</button>
    </div>
  );
}
