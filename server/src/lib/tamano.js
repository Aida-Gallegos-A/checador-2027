// Tamaño de la empresa y fecha desde la que le es obligatorio el registro electrónico de jornada
// (lineamientos de la STPS, DOF 16-dic-2026). Solo cálculo: los conteos salen de la base.

export const CATEGORIAS = {
  micro: { nombre: 'Micro', rango: '1 a 10 trabajadores', desde: null, voluntaria: true },
  pequena: { nombre: 'Pequeña', rango: '11 a 50 trabajadores', desde: '2030-01-01', voluntaria: false },
  mediana: { nombre: 'Mediana', rango: '51 a 250 trabajadores', desde: '2029-01-01', voluntaria: false },
  grande: { nombre: 'Grande', rango: '251 o más trabajadores', desde: '2027-05-01', voluntaria: false },
};

/** Categoría según el número de trabajadores. */
export function categoriaPorConteo(n) {
  if (n >= 251) return 'grande';
  if (n >= 51) return 'mediana';
  if (n >= 11) return 'pequena';
  return 'micro';
}

/** Días naturales de `hoy` a `fecha` (ambas AAAA-MM-DD); negativo si ya pasó. */
export function diasHasta(fecha, hoy) {
  return Math.round((Date.parse(`${fecha}T12:00:00Z`) - Date.parse(`${hoy}T12:00:00Z`)) / 86400000);
}

/**
 * Descripción completa de una categoría a una fecha. `manual` la impone (con su nota) por encima del conteo.
 * @returns {{ categoria, etiqueta, rango, desde, voluntaria, obligatoria_hoy, dias_restantes, manual, conteo }}
 */
export function situacion(conteo, hoy, manual = null) {
  const categoria = manual && CATEGORIAS[manual] ? manual : categoriaPorConteo(conteo);
  const c = CATEGORIAS[categoria];
  return {
    categoria,
    etiqueta: c.nombre,
    rango: c.rango,
    desde: c.desde,
    voluntaria: c.voluntaria,
    obligatoria_hoy: c.desde !== null && hoy >= c.desde,
    dias_restantes: c.desde ? Math.max(0, diasHasta(c.desde, hoy)) : null,
    manual: Boolean(manual && CATEGORIAS[manual]),
    conteo,
  };
}

// ---------- Trabajadores exentos del registro electrónico ----------
// La exención es solo del registro electrónico: los límites de jornada, descansos y horas extra siguen aplicando.
export const MOTIVOS_EXENCION = {
  confianza: 'Personal de confianza o mando con autonomía para organizar su tiempo',
  ventas_fuera: 'Ventas, comercio, seguros o promoción fuera del centro de trabajo',
  autotransporte: 'Autotransporte, ferrocarriles, buques o tripulaciones aeronáuticas',
  otro: 'Otro trabajo especial',
};
