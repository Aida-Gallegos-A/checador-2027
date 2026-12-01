// Envío de mensajes al trabajador (WhatsApp Business / Twilio).
// MVP: solo deja constancia en consola. La constancia legal del envío vive en la bitácora.

export async function enviarWhatsApp(telefono, mensaje) {
  // TODO: integrar API de WhatsApp Business o Twilio.
  // Fuera de la demo no se escriben teléfonos ni códigos en el registro del servidor.
  if (process.env.MODO_DEMO === 'true') console.log(`[whatsapp → ${telefono ?? 'sin teléfono'}] ${mensaje}`);
  return { canal: 'consola', enviado: true };
}
