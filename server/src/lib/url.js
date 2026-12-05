// Dirección pública de la app, para los enlaces de los mensajes.
export const urlApp = () => (process.env.APP_URL ?? 'http://localhost:5173').replace(/\/$/, '');
