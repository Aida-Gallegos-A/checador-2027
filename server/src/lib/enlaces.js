// Firma por enlace con NIP. El enlace solo dice de qué empresa es; para ver o firmar hace falta el NIP de firma
// (6 dígitos que elige el trabajador). RH nunca ve el NIP: solo puede restablecerlo con una clave temporal.
import { randomBytes, randomInt, scryptSync } from 'node:crypto';
import { agregarEvento } from './cadena.js';
import { hashToken, igualSeguro } from './seguridad.js';
import { urlApp } from './url.js';

export const VIGENCIA_ENLACE_DIAS = 7;
export const FALLOS_PARA_BLOQUEO = 5;
export const MINUTOS_BLOQUEO = 15;
export const FALLOS_MAXIMOS = 10;
const VIGENCIA_CLAVE_HORAS = 72;
const INTENTOS_CLAVE = 5;

const secreto = () => process.env.APP_SECRET ?? 'secreto-de-desarrollo';
const error = (status, mensaje, extra = {}) => ({ status, error: mensaje, ...extra });
const nota = (db, empresaId, empleadoId, datos) => db.transaction((tx) => agregarEvento(tx, { empresa_id: empresaId, empleado_id: empleadoId, clase: 'nota', datos }));

/** scrypt con sal propia y el secreto del servidor: aunque se copie la base, el NIP no se puede probar fuera. */
const derivar = (sal, nip) => scryptSync(String(nip), `nip:${sal}:${secreto()}`, 32, { N: 16384, r: 8, p: 1 }).toString('hex');

const OBVIOS = new Set(['123456', '654321', '012345', '543210', '123123', '121212']);
export function revisarNip(nip) {
  const v = String(nip ?? '');
  if (!/^\d{6}$/.test(v)) return 'El NIP debe tener 6 números';
  if (/^(\d)\1{5}$/.test(v) || OBVIOS.has(v)) return 'Ese NIP es muy fácil de adivinar. Elige otro.';
  return null;
}

export const nipCorrecto = (emp, nip) => Boolean(emp?.nip_hash) && /^\d{6}$/.test(String(nip ?? '')) && igualSeguro(derivar(emp.nip_sal, nip), emp.nip_hash);

/** Crea o cambia el NIP. `canal` dice cómo se identificó: tablet (PIN), clave_temporal… */
export async function guardarNip(db, emp, nip, { canal, ...extra }) {
  const problema = revisarNip(nip);
  if (problema) return error(400, problema);
  const sal = randomBytes(16).toString('hex');
  const { rows: [antes] } = await db.query(`SELECT nip_hash IS NOT NULL AS tenia FROM empleados WHERE id = $1 AND empresa_id = $2`, [emp.id, emp.empresa_id]);
  if (!antes) return error(404, 'No encontrado');
  await db.query(`UPDATE empleados SET nip_hash = $1, nip_sal = $2 WHERE id = $3 AND empresa_id = $4`, [derivar(sal, nip), sal, emp.id, emp.empresa_id]);
  // Con NIP ya elegido, ninguna clave temporal pendiente sirve para cambiarlo.
  await db.query(`UPDATE claves_nip SET usado_en = now() WHERE empleado_id = $1 AND empresa_id = $2 AND usado_en IS NULL`, [emp.id, emp.empresa_id]);
  const evento = await nota(db, emp.empresa_id, emp.id, { asunto: antes.tenia ? 'nip_cambiado' : 'nip_creado', canal, ...extra });
  return { evento };
}

/** RH restablece: el NIP anterior deja de servir y se genera una clave temporal (se muestra una sola vez). */
export async function restablecerNip(db, empresaId, empleadoId, registradoPor) {
  const { rows: [emp] } = await db.query(`SELECT id FROM empleados WHERE id = $1 AND empresa_id = $2 AND activo`, [empleadoId, empresaId]);
  if (!emp) return error(404, 'Empleado no encontrado');
  const clave = String(randomInt(0, 100_000_000)).padStart(8, '0');
  const expira = new Date(Date.now() + VIGENCIA_CLAVE_HORAS * 3600_000);
  await db.transaction(async (tx) => {
    await tx.query(`UPDATE empleados SET nip_hash = NULL, nip_sal = NULL WHERE id = $1 AND empresa_id = $2`, [empleadoId, empresaId]);
    await tx.query(`UPDATE claves_nip SET usado_en = now() WHERE empleado_id = $1 AND empresa_id = $2 AND usado_en IS NULL`, [empleadoId, empresaId]);
    await tx.query(`INSERT INTO claves_nip (empresa_id, empleado_id, clave_hash, expira) VALUES ($1, $2, $3, $4)`, [empresaId, empleadoId, hashToken(`nip:${clave}`), expira]);
    await agregarEvento(tx, { empresa_id: empresaId, empleado_id: empleadoId, clase: 'nota', datos: { asunto: 'nip_restablecido', clave_expira: expira, registrado_por: registradoPor } });
  });
  return { clave, expira };
}

/** Con la clave temporal de RH, el trabajador elige su NIP desde el enlace. Un solo uso. */
export async function crearNipConClave(db, enlace, clave, nip, contexto) {
  const problema = revisarNip(nip);
  if (problema) return error(400, problema);
  const { rows: [c] } = await db.query(
    `SELECT id, clave_hash, intentos FROM claves_nip
      WHERE empresa_id = $1 AND empleado_id = $2 AND usado_en IS NULL AND expira > now() ORDER BY id DESC LIMIT 1`,
    [enlace.empresa_id, enlace.empleado_id],
  );
  if (!c || c.intentos >= INTENTOS_CLAVE) return error(410, 'No tienes una clave temporal vigente. Pídela a RH.');
  if (!igualSeguro(hashToken(`nip:${String(clave ?? '').replace(/\D/g, '')}`), c.clave_hash)) {
    await db.query(`UPDATE claves_nip SET intentos = intentos + 1 WHERE id = $1`, [c.id]);
    return error(403, 'Clave temporal incorrecta');
  }
  await db.query(`UPDATE claves_nip SET usado_en = now() WHERE id = $1`, [c.id]);
  return guardarNip(db, { id: enlace.empleado_id, empresa_id: enlace.empresa_id }, nip, { canal: 'clave_temporal', enlace_id: enlace.id, ...contexto });
}

// ---------- Enlaces ----------

/** Nuevo enlace para un resumen o convenio pendiente. Los anteriores de ese mismo documento dejan de servir. */
export async function crearEnlace(db, { empresaId, empleadoId, tipo, referencia, registradoPor }) {
  const token = randomBytes(18).toString('base64url');
  const expira = new Date(Date.now() + VIGENCIA_ENLACE_DIAS * 86400_000);
  const enlace = await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE enlaces_firma SET invalidado_en = now(), motivo_invalidado = 'reemplazado' WHERE empresa_id = $1 AND referencia = $2 AND invalidado_en IS NULL`,
      [empresaId, referencia],
    );
    const { rows: [e] } = await tx.query(
      `INSERT INTO enlaces_firma (empresa_id, empleado_id, tipo, referencia, token_hash, expira) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, expira`,
      [empresaId, empleadoId, tipo, referencia, hashToken(`enlace:${token}`), expira],
    );
    await agregarEvento(tx, { empresa_id: empresaId, empleado_id: empleadoId, clase: 'nota', datos: { asunto: 'enlace_creado', enlace_id: e.id, tipo, referencia, expira, registrado_por: registradoPor } });
    return e;
  });
  return { id: enlace.id, expira: enlace.expira, url: `${urlApp()}/e/${token}` };
}

export async function enlacePorToken(db, token) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(String(token ?? ''))) return null;
  const { rows: [e] } = await db.query(
    `SELECT f.*, x.nombre AS empresa FROM enlaces_firma f JOIN empresas x ON x.id = f.empresa_id WHERE f.token_hash = $1`,
    [hashToken(`enlace:${token}`)],
  );
  return e ?? null;
}

/** Por qué un enlace ya no sirve (o null si sirve). */
export function estadoEnlace(e, ahora = new Date()) {
  if (!e) return error(404, 'Este enlace no existe. Revisa que lo hayas copiado completo.');
  if (e.invalidado_en) {
    return error(410, e.motivo_invalidado === 'intentos'
      ? 'Este enlace se canceló por demasiados NIP incorrectos. Pide a RH uno nuevo.'
      : 'Este enlace ya no es válido: RH envió uno más reciente o ya se respondió.');
  }
  if (new Date(e.expira) <= ahora) return error(410, 'Este enlace venció. Pide a RH uno nuevo.');
  if (e.bloqueado_hasta && new Date(e.bloqueado_hasta) > ahora) {
    const min = Math.ceil((new Date(e.bloqueado_hasta) - ahora) / 60000);
    return error(429, `Demasiados NIP incorrectos. Espera ${min} min para intentar de nuevo.`);
  }
  return null;
}

/**
 * Valida el NIP contra el trabajador del enlace y lleva la cuenta de fallos (en la base: sobrevive reinicios).
 * 5 seguidos → bloqueo de 15 min y aviso a RH; 10 en total → el enlace se cancela.
 */
export async function usarNip(db, e, nip) {
  const problema = estadoEnlace(e);
  if (problema) return problema;
  const { rows: [emp] } = await db.query(
    `SELECT id, empresa_id, nombre, nip_hash, nip_sal, sin_evidencia, activo FROM empleados WHERE id = $1 AND empresa_id = $2`,
    [e.empleado_id, e.empresa_id],
  );
  if (!emp?.activo) return error(410, 'Este enlace ya no es válido.');
  if (!emp.nip_hash) return error(409, 'Aún no tienes NIP de firma.', { sin_nip: true });
  if (nipCorrecto(emp, nip)) {
    if (e.fallos_seguidos) await db.query(`UPDATE enlaces_firma SET fallos_seguidos = 0 WHERE id = $1`, [e.id]);
    return { emp };
  }
  const { rows: [f] } = await db.query(
    `UPDATE enlaces_firma SET fallos_seguidos = fallos_seguidos + 1, fallos_total = fallos_total + 1 WHERE id = $1 RETURNING fallos_seguidos, fallos_total`,
    [e.id],
  );
  if (f.fallos_total >= FALLOS_MAXIMOS) {
    await db.query(`UPDATE enlaces_firma SET invalidado_en = now(), motivo_invalidado = 'intentos' WHERE id = $1`, [e.id]);
    await nota(db, e.empresa_id, e.empleado_id, { asunto: 'enlace_cancelado', enlace_id: e.id, referencia: e.referencia, fallos: f.fallos_total });
    return error(410, 'Este enlace se canceló por demasiados NIP incorrectos. Pide a RH uno nuevo.');
  }
  if (f.fallos_seguidos >= FALLOS_PARA_BLOQUEO) {
    await db.query(`UPDATE enlaces_firma SET fallos_seguidos = 0, bloqueado_hasta = now() + make_interval(mins => $2) WHERE id = $1`, [e.id, MINUTOS_BLOQUEO]);
    await nota(db, e.empresa_id, e.empleado_id, { asunto: 'enlace_bloqueado', enlace_id: e.id, referencia: e.referencia, minutos: MINUTOS_BLOQUEO, fallos: f.fallos_total });
    return error(429, `Demasiados NIP incorrectos. Espera ${MINUTOS_BLOQUEO} min para intentar de nuevo.`);
  }
  return error(403, 'NIP incorrecto', { intentos_restantes: FALLOS_PARA_BLOQUEO - f.fallos_seguidos });
}

/** Al responder (firmar, objetar, dudas) el enlace ya no se puede volver a usar. */
export const cerrarEnlace = (db, e) => db.query(`UPDATE enlaces_firma SET invalidado_en = now(), motivo_invalidado = 'respondido' WHERE id = $1 AND invalidado_en IS NULL`, [e.id]);

/** Enlaces bloqueados o cancelados por NIP incorrecto en los últimos 7 días: alerta para RH. */
export async function alertasEnlaces(db, empresaId) {
  const { rows } = await db.query(
    `SELECT f.id, f.empleado_id, f.bloqueado_hasta, f.motivo_invalidado, e.nombre
       FROM enlaces_firma f JOIN empleados e ON e.id = f.empleado_id
      WHERE f.empresa_id = $1 AND f.creado_en > now() - interval '7 days'
        AND (f.motivo_invalidado = 'intentos' OR (f.bloqueado_hasta IS NOT NULL AND f.invalidado_en IS NULL))`,
    [empresaId],
  );
  const { rows: app } = await db.query(
    `SELECT d.empleado_id, e.nombre FROM dispositivos d JOIN empleados e ON e.id = d.empleado_id
      WHERE d.empresa_id = $1 AND d.nip_bloqueado_hasta > now() - interval '1 day'`,
    [empresaId],
  );
  return [...app.map((r) => ({
    nivel: 'alta', codigo: 'enlace_nip', empleado_id: r.empleado_id,
    mensaje: `${r.nombre}: Mi checador se bloqueó 15 min por 5 NIP de firma incorrectos. Confirma que fue la persona.`,
  })), ...rows.map((r) => ({
    nivel: 'alta', codigo: 'enlace_nip', empleado_id: r.empleado_id,
    mensaje: r.motivo_invalidado === 'intentos'
      ? `${r.nombre}: su enlace de firma se canceló por 10 NIP incorrectos. Confirma con la persona y, si hace falta, restablece su NIP y envía uno nuevo.`
      : `${r.nombre}: su enlace de firma se bloqueó 15 min por 5 NIP incorrectos. Confirma que fue la persona.`,
  }))];
}

// ---------- NIP desde la app (Mi checador) ----------

/** El dispositivo ya está vinculado; para firmar pide además el NIP. 5 fallos seguidos bloquean ese dispositivo 15 min. */
export async function usarNipDispositivo(db, t, nip) {
  const { rows: [d] } = await db.query(
    `SELECT d.nip_fallos, d.nip_bloqueado_hasta, e.nip_hash, e.nip_sal FROM dispositivos d JOIN empleados e ON e.id = d.empleado_id
      WHERE d.id = $1 AND e.id = $2 AND e.empresa_id = $3`,
    [t.dispositivo_id, t.id, t.empresa_id],
  );
  if (!d) return error(404, 'No encontrado');
  if (d.nip_bloqueado_hasta && new Date(d.nip_bloqueado_hasta) > new Date()) {
    return error(429, `Demasiados NIP incorrectos. Espera ${Math.ceil((new Date(d.nip_bloqueado_hasta) - new Date()) / 60000)} min.`);
  }
  if (!d.nip_hash) return error(409, 'Aún no tienes NIP de firma. Créalo aquí mismo.', { sin_nip: true });
  if (nipCorrecto(d, nip)) {
    if (d.nip_fallos) await db.query(`UPDATE dispositivos SET nip_fallos = 0 WHERE id = $1`, [t.dispositivo_id]);
    return { ok: true };
  }
  const { rows: [f] } = await db.query(`UPDATE dispositivos SET nip_fallos = nip_fallos + 1 WHERE id = $1 RETURNING nip_fallos`, [t.dispositivo_id]);
  if (f.nip_fallos >= FALLOS_PARA_BLOQUEO) {
    await db.query(`UPDATE dispositivos SET nip_fallos = 0, nip_bloqueado_hasta = now() + make_interval(mins => $2) WHERE id = $1`, [t.dispositivo_id, MINUTOS_BLOQUEO]);
    await nota(db, t.empresa_id, t.id, { asunto: 'nip_bloqueado', canal: 'app', dispositivo_id: t.dispositivo_id, minutos: MINUTOS_BLOQUEO });
    return error(429, `Demasiados NIP incorrectos. Espera ${MINUTOS_BLOQUEO} min.`);
  }
  return error(403, 'NIP incorrecto', { intentos_restantes: FALLOS_PARA_BLOQUEO - f.nip_fallos });
}

/** Desde la app: crear el NIP (si no tiene) o cambiarlo con el actual. */
export async function nipDesdeApp(db, t, { actual, nuevo }) {
  const { rows: [e] } = await db.query(`SELECT nip_hash FROM empleados WHERE id = $1 AND empresa_id = $2`, [t.id, t.empresa_id]);
  if (e?.nip_hash) {
    const v = await usarNipDispositivo(db, t, actual);
    if (v.error) return v;
  }
  return guardarNip(db, { id: t.id, empresa_id: t.empresa_id }, nuevo, { canal: 'app', dispositivo_id: t.dispositivo_id });
}

// ---------- NIP en la tablet («Mis registros») ----------

/**
 * En la tablet, además del PIN, «Mis registros» pide el NIP de firma: el PIN lo puede ver quien esté atrás.
 * 5 NIP incorrectos seguidos bloquean al trabajador 15 min en las tablets de su empresa; queda en la bitácora.
 */
export async function usarNipTablet(db, empresaId, empleadoId, nip, contexto = {}) {
  const { rows: [e] } = await db.query(
    `SELECT nip_hash, nip_sal, nip_fallos_tablet, nip_bloqueado_tablet_hasta FROM empleados WHERE id = $1 AND empresa_id = $2`,
    [empleadoId, empresaId],
  );
  if (!e) return error(404, 'No encontrado');
  if (e.nip_bloqueado_tablet_hasta && new Date(e.nip_bloqueado_tablet_hasta) > new Date()) {
    return error(429, `Demasiados NIP incorrectos. Espera ${Math.ceil((new Date(e.nip_bloqueado_tablet_hasta) - new Date()) / 60000)} min.`);
  }
  if (!e.nip_hash) return error(409, 'Aún no tienes NIP de firma. Créalo en esta tablet con tu PIN.', { sin_nip: true });
  if (nipCorrecto(e, nip)) {
    if (e.nip_fallos_tablet) await db.query(`UPDATE empleados SET nip_fallos_tablet = 0 WHERE id = $1`, [empleadoId]);
    return { ok: true };
  }
  const { rows: [f] } = await db.query(`UPDATE empleados SET nip_fallos_tablet = nip_fallos_tablet + 1 WHERE id = $1 RETURNING nip_fallos_tablet`, [empleadoId]);
  if (f.nip_fallos_tablet >= FALLOS_PARA_BLOQUEO) {
    await db.query(`UPDATE empleados SET nip_fallos_tablet = 0, nip_bloqueado_tablet_hasta = now() + make_interval(mins => $2) WHERE id = $1`, [empleadoId, MINUTOS_BLOQUEO]);
    await nota(db, empresaId, empleadoId, { asunto: 'nip_bloqueado', canal: 'tablet', minutos: MINUTOS_BLOQUEO, ...contexto });
    return error(429, `Demasiados NIP incorrectos. Espera ${MINUTOS_BLOQUEO} min.`);
  }
  return error(403, 'NIP incorrecto', { intentos_restantes: FALLOS_PARA_BLOQUEO - f.nip_fallos_tablet });
}
