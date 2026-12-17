// Guía corta del registro de jornada para el trabajador (lineamientos de la STPS, fase 7). Se muestra en la tablet y
// en Mi checador. Al terminarla, el trabajador confirma con su PIN (tablet) o su NIP (Mi checador) la frase de la
// constancia. La constancia guarda la versión y la huella exacta del texto que vio.
// Si cambia el texto, sube VERSION_GUIA: las constancias anteriores siguen valiendo para la versión que recibieron.
import { jsonCanonico, sha256 } from '../lib/cadena.js';

export const VERSION_GUIA = '2026-12-v1';
export const FRASE_CONSTANCIA = 'Recibí la capacitación del registro de jornada';

/** Las pantallas de la guía. `dias` es el plazo para pedir aclaraciones de la empresa (al menos 15). */
export function pantallasGuia({ dias = 15 } = {}) {
  return [
    {
      titulo: 'Cómo registrar tu jornada',
      puntos: [
        'Registra tu entrada al llegar, tu salida y regreso de comer, y tu salida al terminar.',
        'En la tablet de la entrada: elige qué vas a registrar, teclea tu PIN y mira a la cámara. La hora la pone el sistema, no la tablet.',
        'Si trabajas fuera o desde casa, usa Mi checador en tu celular con los botones de iniciar, pausa y terminar.',
        'Si no hay internet, registra igual: se guarda y se envía solo cuando vuelve la conexión. Si se va la luz, anota tu hora y firma en la hoja en papel de la entrada.',
        'Tu PIN es personal: no lo compartas ni registres por otra persona.',
      ],
    },
    {
      titulo: 'Faltas, permisos e incapacidades',
      puntos: [
        'Si vas a faltar, tienes un permiso, una comisión o una incapacidad, avísale a Recursos Humanos: ellos lo registran como incidencia y lo verás en tus registros.',
        'De una incapacidad solo se guardan las fechas, el tipo y el folio del IMSS. Nunca tu diagnóstico.',
        'Si la tablet o el sistema fallan y no pudiste registrar, también avísale a Recursos Humanos.',
      ],
    },
    {
      titulo: 'Si una hora no está bien',
      puntos: [
        `Tienes ${dias} días para pedir una aclaración de cualquier registro.`,
        'Pídela en «Mis registros»: en la tablet (con tu PIN y tu NIP de firma) o en Mi checador. Di qué hora es la correcta y qué pasó.',
        'Nada se borra: el registro original se conserva y, si RH aprueba tu aclaración, se agrega la corrección con quién la aprobó.',
      ],
    },
    {
      titulo: 'Consulta tus registros y firma tu semana',
      puntos: [
        'En «Mis registros» ves tus entradas, salidas, incidencias y aclaraciones.',
        'Cada semana recibes el resumen de tus horas. Revísalo día por día: si está bien, confírmalo con tu NIP; si algo no cuadra, dilo y RH lo revisa.',
        'Puedes pedirle a RH una copia de tus registros cuando la necesites.',
      ],
    },
  ];
}

/** La guía completa con su versión y huella (lo que se guarda en la constancia). */
export function guia(opciones) {
  const pantallas = pantallasGuia(opciones);
  return { version: VERSION_GUIA, frase: FRASE_CONSTANCIA, pantallas, hash: sha256(jsonCanonico({ version: VERSION_GUIA, frase: FRASE_CONSTANCIA, pantallas })) };
}
