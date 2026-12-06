# Codiwork

_Antes "Checador 2027"; el repositorio y los identificadores internos conservan ese nombre._

Registro electrónico de jornada **con evidencia legal**, para la reforma a la LFT (art. 132, fr. XXXIV)
que obliga a llevar el registro desde el 1 de enero de 2027 y baja la jornada de 48 a 40 h entre 2026 y 2030.

No es "otro reloj checador": cada registro queda en una bitácora encadenada que no se puede editar,
las correcciones se agregan encima sin borrar nada, y el trabajador confirma su semana en la tablet, en Mi checador o con un enlace protegido por su NIP.
Eso es lo que convierte el registro en evidencia "acordada".

## Arranque rápido

Requisitos: Node 22 o superior. No hace falta instalar PostgreSQL: en desarrollo se usa
[PGlite](https://pglite.dev) (Postgres real embebido en Node).

```bash
npm install
cp server/.env.example server/.env
npm run seed -- --reset      # empresa demo, 4 empleados y 2 semanas de checadas
npm run dev                  # API en :3001 y web en :5173
```

Abre http://localhost:5173

| Pantalla | Ruta | Acceso demo |
|---|---|---|
| Kiosco (tablet) | `#/kiosco` | PINs 1234 Juan · 5678 Ana · 4321 Pedro · 8765 María |
| Panel de RH | `#/rh` | `rh@demo.mx` / `demo1234` |
| Plataforma (alta de empresas) | `#/plataforma` | `PLATAFORMA_CORREO` / `PLATAFORMA_CONTRASENA` del `.env` |
| Mi checador (celular) | `#/mi` | se vincula con el QR que muestra RH en Empleados |
| Enlace de firma | `#/e/<token>` | lo genera RH en Firmas semanales («Enlace de firma») |

## Varias empresas

Una sola instalación atiende a todas las empresas cliente; cada una ve solo sus datos y tiene su propia
cadena de evidencia.

- **Plataforma** (`#/plataforma`): quien opera el servicio crea la empresa con su plan, su límite de
  empleados y días de prueba. Se crean a la vez su primer administrador (contraseña temporal) y un kiosco
  listo para la tablet. Ahí mismo se cambia el plan, se suspende una cuenta o se recupera el acceso de un
  cliente. No muestra la evidencia de nadie, solo conteos.
- **Usuarios**: correo y contraseña (scrypt), sesiones de 14 días que solo se guardan como hash. Roles
  `admin` (además da de alta usuarios y kioscos) y `rh`. Con contraseña temporal hay que cambiarla antes
  de ver nada. Altas, bajas y contraseñas restablecidas quedan en la bitácora.
- **Kioscos**: cada uno tiene un enlace `#/kiosco?activar=…` que se abre una vez en la tablet.
- **Límite del plan**: alta, importación y reactivación de empleados respetan `limite_empleados`.
- **Suspender** una empresa bloquea su panel, sus kioscos y Mi checador; los datos se conservan.

`SIMULAR_ANIO=2027` (en `server/.env`) calcula con el tope de 46 h para enseñar en demos cómo se verá 2027.

## Qué hay

**Servidor** (`server/`, Express 5 + PostgreSQL/PGlite)
- `bitacora`: una sola tabla de evidencia, de solo-agregar, encadenada con SHA-256. Un trigger de Postgres
  impide `UPDATE` y `DELETE`; si alguien lo salta con acceso directo a la base, la verificación lo detecta.
- Motor de jornada (`src/lib/jornada.js`): topes por año como datos, separa ordinarias / extra dobles /
  extra triples, jornada diurna-nocturna-mixta, turnos que cruzan la medianoche, salidas olvidadas que
  nunca se cierran solas.
- Kiosco: PIN → nombre → foto; hora siempre del servidor; huella SHA-256 de la foto en la bitácora;
  banderas (sin foto, reloj de la tablet desfasado, secuencia irregular) en lugar de bloqueos.
- Correcciones: se solicitan con motivo, se aprueban o rechazan una sola vez, el original se conserva.
- Firmas semanales: solo semanas terminadas; el resumen guarda su huella y si los registros cambian después,
  el resumen viejo ya no se puede firmar. Confirmar u objetar, recordatorios; todo queda en la bitácora.
  RH ve en qué canal respondió cada quien (tablet, Mi checador o enlace).
- Empleados: alta individual o **importación desde Excel/CSV** (plantilla descargable, vista previa con
  errores por fila antes de guardar, actualización por número de empleado, PINs generados en Excel),
  cambios, nuevo PIN y bajas; todo queda en la bitácora.
- **Convenio de registro electrónico** + aviso de privacidad + política de jornada (modelos adaptados a la
  modalidad): quedan listos al alta (aunque no haya teléfono), el trabajador los lee y firma; el texto exacto
  queda en la bitácora con su huella. Recordatorios y "tengo dudas".
- **Expediente PDF para inspección STPS o demanda**: convenio firmado, semanas y su confirmación, cada
  registro con su evidencia (fotos verificadas contra su huella, GPS, IP), correcciones, constancias,
  textos firmados y hashes de cada evento. La huella del PDF generado queda en la bitácora.
- Panel: resumen con alertas, nómina en CSV, verificación de integridad y datos de la empresa.

**Web** (`web/`, React + Vite): kiosco con cámara y cuenta regresiva, panel de RH y página de firma.

## Firma y avisos (sin WhatsApp)

Tres lugares para firmar, todos con el mismo registro en la bitácora (canal, método, versión y huella):

- **Tablet**: al checar con su PIN se le muestra lo pendiente («Tengo algo por firmar»). Ahí mismo crea o cambia su NIP de firma.
- **Mi checador** (`#/mi`, se instala como app): RH muestra un **QR** en Empleados → «Vincular celular» (un solo uso, 10 min,
  un celular activo por persona; RH puede desvincularlo). El trabajador firma con su **NIP de firma** de 6 dígitos.
- **Enlace de firma** (`/e/<token>`): RH lo genera y lo copia para compartirlo. Vence en 7 días; antes del NIP solo se ve el nombre
  de la empresa. 5 NIP incorrectos bloquean 15 min y avisan a RH; 10 cancelan el enlace. Si no tiene NIP, RH le da una clave temporal.

El NIP se guarda con scrypt (nunca en claro) y no se aceptan números obvios. **Avisos**: notificación al celular (Web Push) si el
trabajador la activa en Mi checador; si no, se le muestra en la tablet al checar. Las llaves van en `VAPID_PUBLIC_KEY` /
`VAPID_PRIVATE_KEY` (`npm run vapid -w server` las genera); `/api/salud` indica `notificaciones: true` cuando están cargadas.
El código del WhatsApp oficial se conserva, apagado: la pantalla de Plataforma solo aparece compilando con `VITE_WHATSAPP=true`.

## Trabajo en campo

- **Mi checador** (`#/mi`) para modalidad de campo: selfie y GPS solo al registrar, y solo con el convenio de campo vigente
  firmado. Lejos del sitio, sin GPS o sin selfie no se bloquea: se registra y se marca.
- **Sin señal**: se guarda en el teléfono (IndexedDB) y se envía al abrir la app con señal, con `id_cliente` para no duplicar.
  Cuenta la hora del teléfono ajustada por su desfase, marcada `sin_conexion`. Máximo 7 días.
- **Visitas y rondines** (clase `visita`): llegada, salida y puntos con QR. No cuentan horas. Los QR son fijos y se pueden
  fotografiar: por eso también se compara la ubicación.
- **Panel de RH · Campo**: registros del día, mapa, selfie verificada contra su huella, sitios, asignaciones y QR.
- El GPS y la hora del teléfono se pueden falsear: son evidencia de apoyo.

## Pagos, respaldos y baja de empresas

- **Estado de cuenta** (`lib/cuenta.js`): prueba, al corriente, atraso (15 días), panel limitado y cierre. Por falta de pago nunca
  se detiene el registro de un cliente; se limita el panel, que conserva expediente y descarga de datos. Una prueba vencida sin
  contratar deja de registrar tras la gracia.
- **Respaldos** (`respaldos.js`): uno diario por empresa en `RESPALDOS_DIR` (por omisión `<STORAGE_DIR>-respaldos`), verificado al
  guardarse. 14 diarios y 12 mensuales. Están en el MISMO servidor: hace falta además una copia externa. Los PIN y códigos dependen de
  `APP_SECRET`: guárdalo aparte. El respaldo no incluye a los usuarios de la plataforma.
- **Exportación**: ZIP por empresa, sin contraseñas, PIN ni tokens. Máximo 3.5 GB.
- **Restaurar**: solo una empresa que ya no existe en la base; nunca sobrescribe.
- **Eliminar**: cierre con plazo, sin retención legal, nombre exacto y contraseña. El candado de la bitácora solo permite borrar una
  empresa completa en esas condiciones. No cubre copias que haga el proveedor de hosting ni los registros del servidor.

## Copia externa

`herramientas/instalar-copia.cmd` programa en una computadora con Windows la bajada diaria de todo, cifrado (X25519 + AES-256-GCM), incluido
`APP_SECRET`. La llave privada va cifrada con una frase que no se guarda: sin ella no hay recuperación. `comprobar-copia.cmd` verifica la
copia. Para recuperar: `node herramientas/recuperar.mjs abrir <carpeta> <destino>`; pon `configuracion.json → variables` en el servidor nuevo
(ajustando rutas), copia `empresa-*` a `RESPALDOS_DIR`, crea tu usuario de plataforma y usa **Recuperación y bajas → Restaurar**.

## Pruebas

```bash
npm test
```

Cubren el cálculo de horas (2027, 2030, 12x12, nocturna, corrección) y el flujo completo del API,
incluida la detección de una alteración directa en la base.

## Producción

- `DATABASE_URL` para usar PostgreSQL real (el mismo esquema se aplica al arrancar).
- Cambiar `APP_SECRET`; definir `PLATAFORMA_CORREO` y `PLATAFORMA_CONTRASENA`; quitar `SIMULAR_ANIO` y `MODO_DEMO`.
  (`RH_TOKEN` y `EMPRESA_ID` ya no se usan.)
- `STORAGE_DIR` → reemplazar `src/lib/almacen.js` por S3 o similar.
- `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` para las notificaciones; `APP_URL` con el dominio final (los QR y enlaces lo usan).

## Siguientes pasos

1. Avisos por correo (el botón está, deshabilitado).
2. Campo: horarios de rondín con avisos de puntos omitidos; app nativa si se necesita enviar en segundo plano.
3. Home office: iniciar/pausa/terminar web, desconexión documentada, expediente NOM-037.
4. Rol de supervisor (ve solo a su equipo) y recuperación de contraseña por correo.
5. Sello de tiempo externo (NOM-151) del hash diario de la cadena.
6. Ajustar reportes cuando la STPS publique sus disposiciones en el DOF.

> Este software genera la mejor evidencia posible; no garantiza el resultado de un juicio.
> Convenios, avisos de privacidad y estrategia probatoria deben revisarse con un abogado laboralista.
