// Verificación de una copia de datos, sin base de datos.
import { HASH_GENESIS, hashEvento } from './cadena.js';

/** Recalcula toda la cadena de una copia, sin base de datos. */
export function revisarCopia(tablas) {
  let previo = HASH_GENESIS;
  for (const e of tablas.bitacora) {
    if (e.prev_hash !== previo || hashEvento(e) !== e.hash) return { integra: false, total: tablas.bitacora.length, ultimo_hash: previo };
    previo = e.hash;
  }
  const c = tablas.cadena_cabeza[0];
  const integra = !c || (c.ultimo_hash === previo && c.total === tablas.bitacora.length);
  return { integra, total: tablas.bitacora.length, ultimo_hash: previo };
}
