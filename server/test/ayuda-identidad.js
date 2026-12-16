// Ayuda para las pruebas: desde los lineamientos de la STPS, el alta de un empleado exige CURP y puesto.
// Las pruebas que no tratan de eso completan el alta con una CURP ficticia válida y un puesto genérico.
// Las que sí tratan de eso (identidad.test.js) mandan sus propios valores, y esta ayuda no los toca.
import { digitoCurp } from '../src/lib/identidad.js';

let contador = 0;
const LETRAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** CURP ficticia con formato y dígito verificador válidos, distinta en cada llamada. */
export function curpPrueba() {
  const n = contador++;
  const base = `PR${LETRAS[Math.floor(n / 26) % 26]}${LETRAS[n % 26]}900101HDFRRN0`;
  return base + digitoCurp(base);
}

/** Si es un alta de empleado sin CURP o sin puesto, los completa. Cualquier otra petición pasa igual. */
export function completarAlta(metodo, ruta, cuerpo) {
  if (metodo !== 'POST' || !/\/rh\/empleados$/.test(ruta) || !cuerpo || typeof cuerpo !== 'object') return cuerpo;
  return { ...cuerpo, curp: 'curp' in cuerpo ? cuerpo.curp : curpPrueba(), puesto: 'puesto' in cuerpo ? cuerpo.puesto : 'Puesto de prueba' };
}
