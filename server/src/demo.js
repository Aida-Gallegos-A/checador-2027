// Datos de demostración: empresa, 5 empleados (incluido un híbrido), dos semanas de registros,
// convenios firmados, correcciones y firmas semanales. Lo usan `npm run seed` y el primer arranque
// en un servidor nuevo cuando SEMBRAR_DEMO=true.
import { agregarEvento, jsonCanonico, sha256 } from './lib/cadena.js';
import { fechaLocal, inicioDelDiaLocal, lunesDe, sumarDias } from './lib/jornada.js';
import { generarSal, hashCodigo, hashToken, indicePin } from './lib/seguridad.js';
import { armarResumen, empleadosActivos, obtenerEmpresa, semanasDeEmpleados } from './servicios.js';
import { enviarConvenio } from './convenios.js';
import { crearUsuario } from './lib/sesiones.js';
import { evaluarUbicacion } from './lib/campo.js';

const ZONA = 'America/Mexico_City';
export const TOKEN_KIOSCO_DEMO = 'kiosco-demo';
const TOKEN_KIOSCO = TOKEN_KIOSCO_DEMO;

export async function sembrarDemo(db) {
  const { rows: [empresa] } = await db.query(
    `INSERT INTO empresas (nombre, zona_horaria, rfc, domicilio, correo_privacidad)
     VALUES ('Seguridad y Logística Demo, S.A. de C.V.', $1, 'SLD200101AB1',
             'Av. Insurgentes Sur 1000, Col. Del Valle, Benito Juárez, 03100, Ciudad de México', 'privacidad@demo.mx')
     RETURNING *`,
    [ZONA],
  );
  const E = empresa.id;
  const { rows: [centro] } = await db.query(
    `INSERT INTO centros (empresa_id, nombre, token_kiosco_hash, registro_patronal) VALUES ($1, 'Oficina central', $2, 'Y5412345109') RETURNING id`,
    [E, hashToken(TOKEN_KIOSCO)],
  );

  // CURP ficticias con formato válido. Luis queda sin CURP para que se vea el aviso de datos que pide la STPS.
  const personas = [
    { numero: '001', nombre: 'Juan Pérez', curp: 'PEJU850312HDFRRN09', puesto: 'Almacenista', modalidad: 'presencial', pin: '1234', telefono: '+525500000001', hora_entrada: '08:00' },
    { numero: '002', nombre: 'Ana López', curp: 'LOAN900715MDFPNN06', puesto: 'Recepcionista', modalidad: 'presencial', pin: '5678', telefono: '+525500000002', hora_entrada: '08:30' },
    { numero: '003', nombre: 'Pedro Ramírez', curp: 'RAPE880101HMCMDD01', puesto: 'Guardia (12x12)', modalidad: 'campo', pin: '4321', telefono: '+525500000003' },
    { numero: '004', nombre: 'María Torres', curp: 'TOMA920520MJCRRR09', puesto: 'Analista', modalidad: 'home_office', pin: '8765', telefono: '+525500000004', hora_entrada: '09:00' },
    { numero: '005', nombre: 'Luis Navarro', puesto: 'Contador', modalidad: 'hibrido', pin: '2468', telefono: '+525500000005', hora_entrada: '09:00' },
  ];
  const emp = {};
  for (const p of personas) {
    const { rows: [r] } = await db.query(
      `INSERT INTO empleados (empresa_id, numero, nombre, puesto, telefono, modalidad, pin_indice, hora_entrada, curp, centro_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [E, p.numero, p.nombre, p.puesto, p.telefono, p.modalidad, indicePin(E, p.pin), p.hora_entrada ?? null, p.curp ?? null, p.modalidad === 'campo' ? null : centro.id],
    );
    emp[p.pin] = r.id;
    await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: E, empleado_id: r.id, clase: 'nota',
      datos: { asunto: 'alta_empleado', numero: p.numero, nombre: p.nombre, curp: p.curp ?? null, puesto: p.puesto, modalidad: p.modalidad, tipo_jornada: 'diurna', registrado_por: 'Demo' },
    }));
    // Convenio enviado por WhatsApp; Juan, Ana y Pedro ya lo firmaron, María está pendiente.
    const { convenio_id } = await enviarConvenio(db, empresa, { id: r.id, ...p, tipo_jornada: 'diurna' }, { enviadoPor: 'Demo' });
    if (p.pin !== '8765') {
      const { rows: [conv] } = await db.query(`SELECT datos FROM bitacora WHERE id = $1`, [convenio_id]);
      await db.transaction((tx) => agregarEvento(tx, {
        empresa_id: E, empleado_id: r.id, clase: 'convenio_firmado',
        datos: {
          convenio_id, version: conv.datos.version, hash_documentos: conv.datos.hash_documentos,
          documentos: conv.datos.documentos.map(({ clave, hash }) => ({ clave, hash })),
          metodo: 'codigo_whatsapp', telefono: p.telefono, ip: '187.190.0.1', agente: 'demo',
        },
      }));
    }
  }

  // Sitio de Pedro (guardia) con dos puntos de rondín.
  const { rows: [sitio] } = await db.query(
    `INSERT INTO sitios (empresa_id, nombre, lat, lng, radio_m) VALUES ($1, 'Bodega Centro', 19.4326, -99.1332, 150) RETURNING *`, [E],
  );
  await db.query(`INSERT INTO empleado_sitios (empleado_id, sitio_id) VALUES ($1, $2)`, [emp['4321'], sitio.id]);
  for (const n of ['Acceso principal', 'Andén de carga']) {
    await db.query(`INSERT INTO puntos_ronda (empresa_id, sitio_id, nombre, codigo) VALUES ($1, $2, $3, $4)`, [E, sitio.id, n, `demo-${sha256(`${E}:${n}`).slice(0, 16)}`]);
  }
  const conSitio = (gps) => ({ gps, sitio: evaluarUbicacion(gps, [sitio], true).sitio });

  /** Instante local: fecha 'YYYY-MM-DD' + 'HH:MM'. */
  const en = (fecha, hhmm) => {
    const [h, m] = hhmm.split(':').map(Number);
    return new Date(inicioDelDiaLocal(fecha, ZONA).getTime() + (h * 60 + m) * 60000);
  };

  const ids = {};
  async function checar(pin, fecha, tipo, hhmm, extra = {}) {
    const ev = await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: E, empleado_id: emp[pin], clase: 'checada', hora: en(fecha, hhmm),
      datos: { tipo, origen: extra.origen ?? 'demo', ...(extra.lugar ? { lugar: extra.lugar } : {}), evidencia: extra.evidencia ?? {}, banderas: extra.banderas ?? [] },
    }));
    ids[`${pin}:${fecha}:${tipo}`] = ev.id;
    return ev;
  }

  const hoy = fechaLocal(new Date(), ZONA);
  const lunesActual = lunesDe(hoy);
  const lunesPasado = sumarDias(lunesActual, -7);

  // Días a generar: toda la semana pasada y la actual hasta ayer.
  const dias = [];
  for (let d = lunesPasado; d < hoy; d = sumarDias(d, 1)) dias.push(d);

  for (const fecha of dias) {
    const dow = new Date(`${fecha}T12:00:00Z`).getUTCDay(); // 0 domingo … 6 sábado
    const semanaPasada = fecha < lunesActual;

    // Juan: lunes a sábado, 8 a 17 con comida → 48 h, rebasa el tope de 46 h de 2027.
    if (dow >= 1 && dow <= 6) {
      await checar('1234', fecha, 'entrada', dow === 2 ? '08:12' : '07:58');
      await checar('1234', fecha, 'salida_comida', '13:00');
      await checar('1234', fecha, 'regreso_comida', '14:00');
      await checar('1234', fecha, 'salida', '17:02');
    }

    // Ana: lunes a viernes, 9 a 18 con comida. El miércoles de esta semana olvidó checar salida.
    // El viernes pasado estuvo en comisión (fuera de la oficina): no checó.
    if (dow >= 1 && dow <= 5 && !(dow === 5 && semanaPasada)) {
      await checar('5678', fecha, 'entrada', '08:55');
      await checar('5678', fecha, 'salida_comida', '14:00');
      await checar('5678', fecha, 'regreso_comida', '15:00');
      if (!(dow === 3 && !semanaPasada)) await checar('5678', fecha, 'salida', '18:03');
    }

    // Pedro: guardia 12x12, cuatro turnos por semana (lun, mar, jue, vie). Paga extra doble y triple.
    if ([1, 2, 4, 5].includes(dow)) {
      const gps = { lat: 19.4326, lng: -99.1332, precision_m: 12 };
      await checar('4321', fecha, 'entrada', '07:00', { origen: 'app', evidencia: conSitio(gps) });
      const lejos = dow === 4 && semanaPasada;
      await checar('4321', fecha, 'salida', '19:05', {
        origen: 'app',
        evidencia: conSitio(lejos ? { lat: 19.36, lng: -99.18, precision_m: 30 } : gps),
        banderas: lejos ? ['fuera_de_zona'] : [],
      });
    }

    // María: home office, lunes a viernes, 9 a 17 con pausa.
    if (dow >= 1 && dow <= 5) {
      const evidencia = { ip: '201.141.0.10', dispositivo: 'Navegador web' };
      await checar('8765', fecha, 'entrada', '09:00', { origen: 'web', evidencia });
      await checar('8765', fecha, 'salida_comida', '14:00', { origen: 'web', evidencia });
      await checar('8765', fecha, 'regreso_comida', '14:45', { origen: 'web', evidencia });
      await checar('8765', fecha, 'salida', '17:45', { origen: 'web', evidencia });
    }

    // Luis: híbrido sin días fijos. Semana pasada: lun y jue en oficina, mar/mié/vie en casa (60% remoto).
    // Esta semana: lunes en casa, martes en oficina, miércoles mixto (mañana en casa, tarde en oficina).
    if (dow >= 1 && dow <= 5) {
      const web = (lugar) => ({ origen: 'web', lugar, evidencia: { ip: '189.203.11.40', dispositivo: 'Android · Chrome' } });
      const kiosco = { origen: 'kiosco', lugar: 'oficina' };
      const enOficina = semanaPasada ? [1, 4].includes(dow) : dow === 2;
      const mixto = !semanaPasada && dow === 3;
      if (mixto) {
        await checar('2468', fecha, 'entrada', '08:30', web('casa'));
        await checar('2468', fecha, 'salida_comida', '12:30', web('casa'));
        await checar('2468', fecha, 'regreso_comida', '14:00', kiosco);
        await checar('2468', fecha, 'salida', '18:00', kiosco);
      } else {
        const m = enOficina ? kiosco : web('casa');
        await checar('2468', fecha, 'entrada', '09:00', m);
        await checar('2468', fecha, 'salida_comida', '14:00', m);
        await checar('2468', fecha, 'regreso_comida', '15:00', m);
        await checar('2468', fecha, 'salida', '18:00', m);
      }
    }
  }

  // Corrección pendiente: Ana pide registrar la salida que olvidó el miércoles.
  const miercoles = sumarDias(lunesActual, 2);
  if (miercoles < hoy) {
    await db.transaction((tx) => agregarEvento(tx, {
      empresa_id: E, empleado_id: emp['5678'], clase: 'correccion_solicitada', hora: en(miercoles, '18:00'),
      datos: { tipo: 'salida', reemplaza: null, motivo: 'Olvidé checar al salir, me fui a las 6 pm', solicitado_por: 'Ana López' },
    }));
  }
  // Corrección pendiente: desde el kiosco, Juan pide que su entrada del martes pasado (8:12) quede a las 8:00.
  const martesPasado = sumarDias(lunesPasado, 1);
  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: E, empleado_id: emp['1234'], clase: 'correccion_solicitada', hora: en(martesPasado, '08:00'),
    datos: { tipo: 'entrada', reemplaza: ids[`1234:${martesPasado}:entrada`], motivo: 'El PIN no entró a la primera', solicitado_por: 'Juan Pérez (desde el kiosco Oficina central)', origen: 'kiosco' },
  }));

  // Comisión de Ana el viernes pasado (catálogo de incidencias de la STPS): sale en su resumen semanal.
  const viernesPasado = sumarDias(lunesPasado, 4);
  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: E, empleado_id: emp['5678'], clase: 'nota',
    datos: { asunto: 'incidencia', tipo: 'comision', desde: viernesPasado, hasta: viernesPasado, dias_habiles: 1, motivo: 'Entrega de documentos en el SAT', registrado_por: 'RH Demo' },
  }));

  // Firmas de la semana pasada: Juan firma, María objeta, Ana y Pedro pendientes.
  const empresaRow = await obtenerEmpresa(db, E);
  const semanas = await semanasDeEmpleados(db, empresaRow, await empleadosActivos(db, E), lunesPasado);
  async function enviarResumen(pin) {
    const resumen = armarResumen(semanas.find((s) => s.empleado.id === emp[pin]), ZONA);
    const sal = generarSal();
    return db.transaction((tx) => agregarEvento(tx, {
      empresa_id: E, empleado_id: emp[pin], clase: 'resumen_enviado',
      datos: { semana: lunesPasado, resumen, hash_resumen: sha256(jsonCanonico(resumen)), codigo_sal: sal, codigo_hash: hashCodigo(sal, '000000'), canal: 'whatsapp' },
    }));
  }
  const rJuan = await enviarResumen('1234');
  await enviarResumen('5678');
  const rPedro = await enviarResumen('4321');
  const rMaria = await enviarResumen('8765');
  const rLuis = await enviarResumen('2468');
  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: E, empleado_id: emp['2468'], clase: 'firma',
    datos: { resumen_id: rLuis.id, semana: lunesPasado, hash_resumen: rLuis.datos.hash_resumen, canal: 'app', metodo: 'nip', demo: true },
  }));

  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: E, empleado_id: emp['1234'], clase: 'firma',
    datos: { resumen_id: rJuan.id, semana: lunesPasado, hash_resumen: rJuan.datos.hash_resumen, canal: 'tablet', metodo: 'pin_tablet', centro: 'Recepción', demo: true },
  }));
  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: E, empleado_id: emp['8765'], clase: 'objecion',
    datos: { resumen_id: rMaria.id, semana: lunesPasado, hash_resumen: rMaria.datos.hash_resumen, motivo: 'El jueves mi jefe me llamó a las 7:30 pm por un reporte urgente; fue casi una hora más.', canal: 'enlace', demo: true },
  }));
  await db.transaction((tx) => agregarEvento(tx, {
    empresa_id: E, empleado_id: emp['4321'], clase: 'recordatorio',
    datos: { resumen_id: rPedro.id, numero: 1, codigo_sal: 'demo', codigo_hash: hashCodigo('demo', '000000'), canal: 'push' },
  }));

  const { rows: [{ total }] } = await db.query(`SELECT count(*)::int AS total FROM bitacora`);
  console.log(`Listo: empresa demo, ${personas.length} empleados, ${total} eventos en la bitácora.`);
  console.log(`Kiosco: token "${TOKEN_KIOSCO}" · PINs 1234 Juan, 5678 Ana, 4321 Pedro, 8765 María, 2468 Luis (híbrido)`);
  console.log(`Mi checador (#/mi): celular de Luis 55 0000 0005`);
  await asegurarAccesoDemo(db);
  console.log(`Panel de RH: ${CORREO_DEMO} / ${CONTRASENA_DEMO}`);
}

export const CORREO_DEMO = 'rh@demo.mx';
export const CONTRASENA_DEMO = 'demo1234';
export const RFC_DEMO = 'SLD200101AB1';

/**
 * Usuario de RH de la empresa demo (para enseñar el producto). También lo agrega a bases sembradas
 * antes de que existieran los usuarios. Nunca toca empresas que no sean la demo.
 */
export async function asegurarAccesoDemo(db) {
  const { rows: [empresa] } = await db.query(`SELECT id FROM empresas WHERE rfc = $1 ORDER BY id LIMIT 1`, [RFC_DEMO]);
  if (!empresa) return;
  const { rows: [ya] } = await db.query(`SELECT 1 FROM usuarios WHERE correo = $1`, [CORREO_DEMO]);
  if (ya) return;
  await crearUsuario(db, { empresaId: empresa.id, nombre: 'RH Demo', correo: CORREO_DEMO, contrasena: CONTRASENA_DEMO, rol: 'admin', debeCambiar: false });
}
