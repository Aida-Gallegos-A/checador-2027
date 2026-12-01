// Aviso de privacidad de Codiwork (visitantes, prospectos y usuarios de las empresas cliente).
// Los datos de los trabajadores son de cada empresa cliente: su aviso sale de server/src/documentos/convenio.js.
// Cambiar este texto exige cambiar FECHA y comunicarlo como dice la sección 10.
export const RESPONSABLE = {
  nombre: 'PRAGASSI CONSULTORIA EN RECURSOS HUMANOS Y CAPACITACION EMPRESARIAL S.C.',
  rfc: 'PCR150508GZ5',
  domicilio: 'Sauzales 205, Villa Cuemanco, Tlalpan, C.P. 14360, Ciudad de México',
  correo: 'soporte@pragassi.com',
  telefono: '55 5603 5598',
};
export const FECHA = '30 de noviembre de 2026';
const R = RESPONSABLE;

export const AVISO_INTEGRAL = {
  titulo: 'Aviso de privacidad integral',
  secciones: [
    ['1. Quién es responsable', [
      `${R.nombre} ("Pragassi"), RFC ${R.rfc}, con domicilio en ${R.domicilio}, es responsable de los datos personales descritos en este aviso, que recaba al ofrecer y operar Codiwork.`,
      `Contacto para datos personales: ${R.correo}, teléfono ${R.telefono}.`,
    ]],
    ['2. Datos de trabajadores de nuestros clientes', [
      'Las horas, fotografías, ubicaciones y demás datos de jornada que una empresa registra en Codiwork son responsabilidad de esa empresa. Pragassi los trata por cuenta de ella, como persona encargada.',
      'Si eres trabajador o trabajadora, consulta el aviso de privacidad de tu empresa y dirígele tus solicitudes. Si nos escribes, te indicaremos cómo contactarla.',
    ]],
    ['3. Qué datos tratamos', [
      'Prospectos y contactos: nombre, empresa, puesto, correo, teléfono y lo que nos escribas.',
      'Empresas cliente y quienes administran la cuenta: nombre o razón social, RFC, domicilio, plan, datos de facturación, nombre, correo, rol y contraseña (se guarda cifrada en un solo sentido; no podemos leerla).',
      'Uso de la plataforma: dirección IP, fecha y hora de acceso, y constancia de los movimientos que realiza cada usuario.',
      'No solicitamos datos personales sensibles para estas finalidades. Te pedimos no enviarlos.',
    ]],
    ['4. Para qué los usamos', [
      'Finalidades necesarias: atender tu solicitud, preparar una propuesta, crear y administrar la cuenta, prestar el servicio y dar soporte, cobrar y facturar, proteger la plataforma y cumplir obligaciones legales.',
      'Finalidad que requiere tu consentimiento: publicar un testimonio con tu nombre, puesto, empresa, imagen u opinión. Solo lo haremos si lo autorizas expresamente; negarte no afecta el servicio y puedes retirarlo después.',
      'No usamos tus datos para publicidad, no los vendemos y no hacemos perfiles comerciales.',
    ]],
    ['5. Navegador', [
      'Codiwork no usa herramientas de estadística ni de publicidad. Guarda en tu navegador lo necesario para funcionar: tu sesión, la configuración de la tablet, el dispositivo vinculado, las pantallas para abrir sin señal y, en trabajo de campo, los registros pendientes de enviar. Puedes borrarlos desde tu navegador, pero se cerrará tu sesión y se perderían los registros que aún no se envíen.',
    ]],
    ['6. Con quién se comparten', [
      'Usamos proveedores que tratan datos por nuestra cuenta, como el alojamiento de la plataforma (Hostinger) y, cuando se habilite, mensajería por WhatsApp. Pueden operar fuera de México.',
      'No transferimos tus datos a terceros que requieran tu consentimiento. Podemos entregarlos a autoridades competentes en los casos que la ley permite. Si esto cambiara, te lo informaremos antes y pediremos tu consentimiento cuando corresponda.',
    ]],
    ['7. Cómo limitar su uso o retirar tu consentimiento', [
      `Escribe a ${R.correo} indicando tu nombre y qué uso quieres limitar o qué consentimiento retiras. Retirarlo no tiene efectos retroactivos y algunos datos pueden conservarse si una ley o un contrato vigente lo exige.`,
    ]],
    ['8. Derechos de acceso, rectificación, cancelación y oposición (ARCO)', [
      `Tú o tu representante pueden solicitarlos gratis en ${R.correo}. Incluye: nombre y medio para responderte; documentos que acrediten tu identidad o la representación; el derecho que quieres ejercer; la descripción de los datos, y cualquier elemento que ayude a localizarlos. Para rectificar, agrega el cambio y su sustento.`,
      'Responderemos en un máximo de 20 días desde que recibamos la solicitud y, si procede, la haremos efectiva dentro de los 15 días siguientes. La ley permite ampliar cada plazo una sola vez por un periodo igual si se justifica. El acceso se entregará por medio electrónico, salvo que acordemos otro. Solo podrían cobrarse costos de reproducción, copias o envío.',
      'Si consideras que no se respetó tu derecho, puedes acudir a la Secretaría Anticorrupción y Buen Gobierno.',
    ]],
    ['9. Conservación y seguridad', [
      'Conservamos los datos mientras sean necesarios para estas finalidades y durante los plazos legales aplicables; después se bloquean, en su caso, y se suprimen. Aplicamos medidas administrativas, técnicas y físicas para protegerlos. Si una vulneración afecta de forma significativa tus derechos, te avisaremos de inmediato.',
    ]],
    ['10. Cambios a este aviso', [
      'Publicaremos los cambios en esta misma página con su fecha. Si son importantes, los avisaremos además por correo a quienes administran las cuentas activas antes de aplicarlos.',
    ]],
  ],
};

export const AVISO_CORTO = `${R.nombre}, con domicilio en ${R.domicilio}, usa los datos de tu cuenta y de tus accesos para darte el servicio, soporte, facturación y seguridad. No solicita datos sensibles ni los usa para publicidad; un testimonio solo se publica con tu autorización. Para limitar su uso o ejercer tus derechos: ${R.correo}.`;
