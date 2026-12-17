// Estado de la cuenta de una empresa: qué puede hacer según su pago, su prueba o su cierre.
//   registra  el personal puede checar (tablet y Mi checador)
//   panel     'completo' | 'limitado' (solo consultar expediente y descargar sus datos) | 'no'
// Un atraso en el pago nunca impide checar a quien ya es cliente: llevar el registro es su obligación legal.
import { fechaLocal, sumarDias } from './jornada.js';

export const DIAS_GRACIA = 15;
const iso = (d) => (d ? (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10)) : null);

export function estadoCuenta(e, hoy = fechaLocal(new Date(), e.zona_horaria)) {
  const pagado = iso(e.pagado_hasta);
  const prueba = iso(e.prueba_hasta);
  const base = { pagado_hasta: pagado, prueba_hasta: prueba, eliminar_desde: iso(e.eliminar_desde), conservar_hasta: iso(e.conservar_hasta) };
  if (!e.activa) return { ...base, estado: 'suspendida', registra: false, panel: 'no' };
  if (base.eliminar_desde) return { ...base, estado: 'cierre', registra: false, panel: 'limitado' };
  if (prueba && hoy <= prueba && !(pagado && pagado > prueba)) return { ...base, estado: 'prueba', registra: true, panel: 'completo', vence: prueba };
  if (!pagado) {
    if (!prueba) return { ...base, estado: 'activa', registra: true, panel: 'completo' }; // sin control de pago
    const limite = sumarDias(prueba, DIAS_GRACIA);
    return { ...base, estado: 'prueba_terminada', registra: hoy <= limite, panel: 'limitado', vence: prueba, limite };
  }
  const vence = prueba && prueba > pagado ? prueba : pagado;
  const limite = sumarDias(vence, DIAS_GRACIA);
  if (hoy <= vence) return { ...base, estado: 'activa', registra: true, panel: 'completo', vence };
  if (hoy <= limite) return { ...base, estado: 'atraso', registra: true, panel: 'completo', vence, limite };
  return { ...base, estado: 'pago', registra: true, panel: 'limitado', vence, limite };
}
