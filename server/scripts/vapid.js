// Genera un par de llaves VAPID para las notificaciones de Mi checador. Se copian a las variables de entorno.
import * as webpush from 'web-push';

const { publicKey, privateKey } = webpush.generateVAPIDKeys();
console.log('Copia estas dos líneas en las variables de entorno del servidor (no las subas al repositorio):\n');
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('\nSi cambias las llaves, cada trabajador tendrá que volver a activar las notificaciones.');
