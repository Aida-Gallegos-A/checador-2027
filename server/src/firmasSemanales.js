// Envío del resumen semanal para firmar: lo usan el botón «Enviar» de RH y el envío automático de los lunes.
import { agregarEvento } from './lib/cadena.js';
import { avisar } from './lib/avisos.js';
import { estadoCuenta } from './lib/cuenta.js';
import { fechaLocal, lunesDe, sumarDias } from './lib/jornada.js';
import { generarCodigo, generarSal, hashCodigo } from './lib/seguridad.js';
import { urlApp } from './lib/url.js';
import { enlace } from './lib/whatsapp.js';
import {
  armarResumen, empleadosActivos, estadoFirmas, firmasConCambios, huellaResumen, instanteLocal, semanasDeEmpleados,
} from './servicios.js';

const fmtFecha = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Hora local del lunes a partir de la cual se envía sola la semana anterior. */
export const HORA_ENVIO_AUTOMATICO = '12:00';

/**
 * Envía el resumen de la semana `lunes` a cada empleado activo (o solo a `soloEmpleado`).
 * - Nunca a quien ya firmó esa semana y no tiene cambios.
 * - A quien ya tiene uno pendiente, solo si se pide para esa persona (reenvío) — si no, se usa «recordar».
 * - `soloSinEnviar`: solo a quien nunca se le ha enviado esa semana (envío automático).
 */
export async function enviarResumenes(db, empresa, lunes, { soloEmpleado = null, soloSinEnviar = false } = {}) {
  const empleados = (await empleadosActivos(db, empresa.id)).filter((e) => !soloEmpleado || e.id === soloEmpleado);
  const semanas = await semanasDeEmpleados(db, empresa, empleados, lunes);
  const firmas = firmasConCambios(await estadoFirmas(db, empresa.id, lunes), semanas, empresa.zona_horaria);

  const enviados = [];
  for (const s of semanas) {
    const previa = firmas.get(s.empleado.id);
    if (soloSinEnviar && previa) continue; // ya se le envió alguna vez: lo que siga lo decide RH
    if (previa?.estado === 'firmada') continue; // firmada y sin cambios
    if (previa?.estado === 'pendiente' && !soloEmpleado) continue; // ya tiene uno vigente: usar "recordar"

    const resumen = armarResumen(s, empresa.zona_horaria);
    const codigo = generarCodigo();
    const sal = generarSal();
    const evento = await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: empresa.id, empleado_id: s.empleado.id, clase: 'resumen_enviado',
      datos: {
        semana: lunes, resumen, hash_resumen: huellaResumen(resumen), reemplaza_firma: previa?.cambio ? previa.resumen_id : undefined,
        codigo_sal: sal, codigo_hash: hashCodigo(sal, codigo), ...(soloSinEnviar ? { automatico: true } : {}),
      },
    }));
    const extra = Math.round((resumen.extra_dobles + resumen.extra_triples) * 100) / 100;
    await avisar(db, {
      empresaId: empresa.id, empleado: s.empleado, evento: 'semana_por_firmar', referencia: evento.id,
      texto: { titulo: empresa.nombre, cuerpo: `Tu semana del ${fmtFecha(lunes)} al ${fmtFecha(s.domingo)} está lista para revisar y firmar.`, url: `${urlApp()}/a/${enlace('f', evento.id, codigo)}` },
      whatsapp: { plantilla: 'codiwork_resumen', variables: [s.empleado.nombre.split(' ')[0], empresa.nombre, fmtFecha(lunes), fmtFecha(s.domingo), resumen.ordinarias, extra], boton: enlace('f', evento.id, codigo) },
    });
    enviados.push({ empleado_id: s.empleado.id, empleado: s.empleado.nombre, resumen_id: evento.id, resumen, codigo });
  }
  return enviados;
}

/**
 * Envío automático: desde el lunes a las 12:00 (hora de la empresa) se manda la semana anterior
 * a quien aún no la tiene. Solo la semana inmediata anterior, para no mandar semanas viejas de golpe.
 * Se puede llamar las veces que sea: quien ya la recibió no la vuelve a recibir.
 */
export async function envioSemanalAutomatico(db, ahora = new Date()) {
  let total = 0;
  const { rows: empresas } = await db.query('SELECT * FROM empresas');
  for (const empresa of empresas) {
    if (!estadoCuenta(empresa).registra) continue;
    const hoy = fechaLocal(ahora, empresa.zona_horaria);
    const lunesActual = lunesDe(hoy);
    if (ahora < instanteLocal(lunesActual, HORA_ENVIO_AUTOMATICO, empresa.zona_horaria)) continue;
    const lunesPasado = sumarDias(lunesActual, -7);
    const enviados = await enviarResumenes(db, empresa, lunesPasado, { soloSinEnviar: true });
    if (enviados.length) console.log(`Firmas: ${enviados.length} resumen(es) de la semana ${lunesPasado} enviados solos en ${empresa.nombre}`);
    total += enviados.length;
  }
  return total;
}
