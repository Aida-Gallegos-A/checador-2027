// Avisos que no dependen de una acción: jornada abierta y comida no registrada. Se revisan cada hora.
// Cada aviso sale una sola vez por trabajador, evento y día.
import { avisar } from './lib/avisos.js';
import { estadoCuenta } from './lib/cuenta.js';
import { avisosJornada, fechaLocal, JORNADA_DIARIA, lunesDe } from './lib/jornada.js';
import { urlApp } from './lib/url.js';
import { empleadosActivos, semanasDeEmpleados, ultimaChecada } from './servicios.js';

const EVENTO = { jornada_abierta: 'jornada_abierta', sin_comida: 'comida_no_registrada', comida_corta: 'comida_no_registrada' };
const TEXTO = {
  jornada_abierta: 'Tu jornada sigue abierta. Si ya terminaste, regístralo o pide revisión en Mis registros.',
  comida_no_registrada: 'No has registrado tu comida. Si ya comiste, pide agregarla en Mis registros.',
};

export async function avisosProgramados(db, ahora = new Date()) {
  let enviados = 0;
  const { rows: empresas } = await db.query(`SELECT * FROM empresas`);
  for (const empresa of empresas) {
    if (!estadoCuenta(empresa).registra) continue;
    const hoy = fechaLocal(ahora, empresa.zona_horaria);
    const empleados = await empleadosActivos(db, empresa.id);
    if (!empleados.length) continue;
    const semanas = await semanasDeEmpleados(db, empresa, empleados, lunesDe(hoy));
    for (const s of semanas) {
      const jornada = [...s.jornadas].reverse().find((j) => j.incompleta) ?? null;
      if (!jornada) continue;
      const ultima = await ultimaChecada(db, empresa.id, s.empleado.id);
      const avisos = avisosJornada(jornada, { ahora, enPausa: ultima?.datos.tipo === 'salida_comida', diariaMin: (JORNADA_DIARIA[s.empleado.tipo_jornada] ?? 8) * 60 });
      for (const evento of new Set(avisos.map((a) => EVENTO[a]))) {
        const { rows: [ya] } = await db.query(
          `SELECT 1 FROM mensajes WHERE empresa_id = $1 AND empleado_id = $2 AND evento = $3
              AND (creado_en AT TIME ZONE $4)::date = $5::date LIMIT 1`,
          [empresa.id, s.empleado.id, evento, empresa.zona_horaria, hoy],
        );
        if (ya) continue;
        await avisar(db, { empresaId: empresa.id, empleado: s.empleado, evento, texto: { titulo: empresa.nombre, cuerpo: TEXTO[evento], url: `${urlApp()}/#/mi` } });
        enviados += 1;
      }
    }
  }
  return enviados;
}
