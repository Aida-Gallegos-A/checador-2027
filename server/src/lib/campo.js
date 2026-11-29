// Trabajo en campo: ubicación, distancia al sitio y hora de los registros enviados sin conexión.

export const DIAS_SIN_CONEXION = 7;
const PRECISION_MALA_M = 200;
const MARGEN_PRECISION_MAX_M = 100;

/** Ubicación válida y redondeada, o null. Nunca se confía en lo que mande el teléfono sin revisar rangos. */
export function normalizarGps(g) {
  if (!g || typeof g !== 'object') return null;
  const { lat, lng, precision_m: p } = g;
  if (![lat, lng, p].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || p < 0 || p > 100000) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, precision_m: Math.round(p) };
}

/** Distancia en metros entre dos puntos (haversine). */
export function distanciaM(a, b) {
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * Compara la ubicación con los sitios. `exigir`: si está fuera de todos se marca (sin sitio asignado, no).
 * La imprecisión del GPS juega a favor del trabajador, hasta 100 m.
 */
export function evaluarUbicacion(gps, sitios, exigir) {
  if (!gps) return { sitio: null, banderas: ['sin_ubicacion'] };
  const banderas = gps.precision_m > PRECISION_MALA_M ? ['gps_impreciso'] : [];
  let cercano = null;
  for (const s of sitios) {
    const d = distanciaM(gps, s);
    const dentro = d - Math.min(gps.precision_m, MARGEN_PRECISION_MAX_M) <= s.radio_m;
    const mejor = !cercano || (dentro && !cercano.dentro) || (dentro === cercano.dentro && d < cercano.distancia_m);
    if (mejor) cercano = { id: s.id, nombre: s.nombre, distancia_m: d, radio_m: s.radio_m, dentro };
  }
  if (exigir && cercano && !cercano.dentro) banderas.push('fuera_de_zona');
  return { sitio: cercano, banderas };
}

/**
 * Hora efectiva. En línea: la del servidor. Sin conexión: la del teléfono, ajustada con el desfase de su reloj
 * medido al enviar. Nunca futura ni más vieja que DIAS_SIN_CONEXION.
 */
export function horaDeEnvio({ sin_conexion, hora_dispositivo, enviado_en }, ahora = new Date()) {
  if (sin_conexion !== true) return { hora: undefined, datos: {}, banderas: [] };
  const h = new Date(hora_dispositivo ?? NaN);
  const e = new Date(enviado_en ?? NaN);
  if (Number.isNaN(+h) || Number.isNaN(+e) || h > e) return { error: 'Hora del dispositivo inválida' };
  const desfase = ahora - e;
  const hora = new Date(+h + desfase);
  if (ahora - hora > DIAS_SIN_CONEXION * 86400000) {
    return { error: `El registro tiene más de ${DIAS_SIN_CONEXION} días. Pide a RH que lo agregue como corrección.` };
  }
  return {
    hora,
    datos: { sin_conexion: true, enviado_en: e.toISOString(), recibido_en: ahora.toISOString(), desfase_reloj_s: Math.round(desfase / 1000) },
    banderas: ['sin_conexion', ...(Math.abs(desfase) > 5 * 60000 ? ['hora_dispositivo_no_cuadra'] : [])],
  };
}

export const ID_CLIENTE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
