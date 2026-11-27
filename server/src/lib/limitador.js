/** Límite simple en memoria: n intentos por llave en una ventana de tiempo. */
export function limitador(n, ventanaMs) {
  const marcas = new Map();
  return (llave) => {
    const ahora = Date.now();
    const recientes = (marcas.get(llave) ?? []).filter((t) => ahora - t < ventanaMs);
    if (recientes.length >= n) return false;
    marcas.set(llave, [...recientes, ahora]);
    return true;
  };
}
