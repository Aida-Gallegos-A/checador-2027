import { crearDb } from './db.js';
import { crearApp } from './app.js';
import { tareasDiarias } from './respaldos.js';
import { avisosProgramados } from './programados.js';
import { envioSemanalAutomatico } from './firmasSemanales.js';
import { asegurarUsuarioPlataforma, avisarAltaPendiente } from './routes/plataforma.js';

// Sin await de nivel superior: el servidor de Hostinger (LiteSpeed) carga este archivo con require().
async function iniciar() {
  const db = await crearDb();
  const puerto = Number(process.env.PORT ?? 3001);

  // Servidor nuevo y vacío: si así se configuró, se cargan los datos de demostración una sola vez.
  if (process.env.SEMBRAR_DEMO === 'true') {
    const { sembrarDemo, asegurarAccesoDemo } = await import('./demo.js');
    const { rows: [existe] } = await db.query('SELECT id FROM empresas LIMIT 1');
    if (!existe) await sembrarDemo(db);
    else await asegurarAccesoDemo(db);
  }
  // Usuario de quien opera la plataforma (PLATAFORMA_CORREO / PLATAFORMA_CONTRASENA).
  await asegurarUsuarioPlataforma(db);
  await avisarAltaPendiente(db);

  const servidor = crearApp(db).listen(puerto, () => {
    console.log(`Codiwork · API en http://localhost:${puerto}`);
    console.log(process.env.DATABASE_URL ? 'Base de datos: PostgreSQL' : 'Base de datos: PGlite');
  });

  // Respaldos: al arrancar y cada hora se copia a quien no tenga respaldo en las últimas 24 h.
  const revisar = () => tareasDiarias(db).catch((e) => console.error('Respaldos:', e));
  setTimeout(revisar, 15_000).unref();
  setInterval(revisar, 60 * 60 * 1000).unref();
  // Avisos de jornada abierta y comida no registrada.
  // Firmas: desde el lunes a mediodía la semana anterior se envía sola a quien no la tenga.
  const programados = () => avisosProgramados(db).catch((e) => console.error('Avisos:', e))
    .then(() => envioSemanalAutomatico(db)).catch((e) => console.error('Firmas automáticas:', e));
  setTimeout(programados, 30_000).unref();
  setInterval(programados, 60 * 60 * 1000).unref();

  // Cierre ordenado: termina las peticiones en curso y cierra la base (evita bloqueos al reiniciar).
  let cerrando = false;
  async function cerrar(senal) {
    if (cerrando) return;
    cerrando = true;
    console.log(`Cerrando (${senal})…`);
    servidor.close();
    servidor.closeAllConnections?.();
    try { await db.close(); } catch (e) { console.error(e); }
    process.exit(0);
  }
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => cerrar(s));
}

iniciar().catch((error) => {
  console.error('No se pudo iniciar el checador:', error);
  process.exit(1);
});
