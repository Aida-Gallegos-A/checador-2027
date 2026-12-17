-- Codiwork · Esquema
-- Principio: todo lo que sirve como evidencia vive en `bitacora`, que es de solo-agregar
-- y está encadenada con hash. Las tablas de catálogo (empresas, empleados, centros) sí se editan.

CREATE TABLE IF NOT EXISTS empresas (
  id            serial PRIMARY KEY,
  nombre        text NOT NULL,
  zona_horaria  text NOT NULL DEFAULT 'America/Mexico_City',
  creado_en     timestamptz NOT NULL DEFAULT now()
);

-- Cabeza de la cadena por empresa. Se bloquea (FOR UPDATE) al agregar a la bitácora
-- para que dos registros simultáneos no tomen el mismo hash previo.
CREATE TABLE IF NOT EXISTS cadena_cabeza (
  empresa_id   int PRIMARY KEY REFERENCES empresas(id),
  ultimo_hash  text NOT NULL,
  ultimo_id    int,
  total        int NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS centros (
  id                 serial PRIMARY KEY,
  empresa_id         int NOT NULL REFERENCES empresas(id),
  nombre             text NOT NULL,
  token_kiosco_hash  text UNIQUE
);

CREATE TABLE IF NOT EXISTS empleados (
  id            serial PRIMARY KEY,
  empresa_id    int NOT NULL REFERENCES empresas(id),
  numero        text NOT NULL,
  nombre        text NOT NULL,
  puesto        text,
  telefono      text,
  modalidad     text NOT NULL CHECK (modalidad IN ('presencial', 'campo', 'home_office')),
  tipo_jornada  text NOT NULL DEFAULT 'diurna' CHECK (tipo_jornada IN ('diurna', 'nocturna', 'mixta')),
  -- HMAC(APP_SECRET, empresa:pin). Permite buscar por PIN sin guardarlo en claro.
  pin_indice    text,
  activo        boolean NOT NULL DEFAULT true,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, numero),
  UNIQUE (empresa_id, pin_indice)
);

-- Bitácora de evidencia (solo-agregar, encadenada).
-- clase:
--   checada                 entrada / salida_comida / regreso_comida / salida
--   correccion_solicitada   alguien pide agregar o reemplazar una checada
--   correccion_aprobada     la corrección se aplica (actúa como checada efectiva)
--   correccion_rechazada
--   resumen_enviado         resumen semanal enviado al trabajador para firma
--   recordatorio            reenvío del resumen
--   firma                   el trabajador confirma su semana
--   objecion                el trabajador objeta su semana
--   nota                    cualquier otra constancia (alta, convenio, etc.)
CREATE TABLE IF NOT EXISTS bitacora (
  id             serial PRIMARY KEY,
  empresa_id     int NOT NULL REFERENCES empresas(id),
  empleado_id    int REFERENCES empleados(id),
  clase          text NOT NULL CHECK (clase IN (
                   'checada', 'correccion_solicitada', 'correccion_aprobada', 'correccion_rechazada',
                   'resumen_enviado', 'recordatorio', 'firma', 'objecion', 'nota')),
  -- Hora del evento (para checadas: la hora efectiva). Para todo lo demás = hora_servidor.
  hora           timestamptz NOT NULL,
  hora_servidor  timestamptz NOT NULL,
  datos          jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash      text NOT NULL,
  hash           text NOT NULL UNIQUE
);

-- Migración: nuevas clases de evento (convenio). Se reemplaza la restricción en bases existentes.
ALTER TABLE bitacora DROP CONSTRAINT IF EXISTS bitacora_clase_check;
ALTER TABLE bitacora ADD CONSTRAINT bitacora_clase_check CHECK (clase IN (
  'checada', 'correccion_solicitada', 'correccion_aprobada', 'correccion_rechazada',
  'resumen_enviado', 'recordatorio', 'firma', 'objecion', 'nota',
  'convenio_enviado', 'convenio_firmado', 'convenio_rechazado', 'visita'));

-- Migración: datos de la empresa para el aviso de privacidad y el expediente.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS rfc text;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS domicilio text;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS correo_privacidad text;

-- Migración: datos para facturar a la empresa (CFDI 4.0), tomados de su Constancia de Situación Fiscal.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS regimen_fiscal text;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS codigo_postal text;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS regimen_capital text;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS correo_facturacion text;

-- Migración: modalidad híbrida (unos días en oficina y otros remoto, sin días fijos).
ALTER TABLE empleados DROP CONSTRAINT IF EXISTS empleados_modalidad_check;
ALTER TABLE empleados ADD CONSTRAINT empleados_modalidad_check CHECK (modalidad IN ('presencial', 'campo', 'home_office', 'hibrido'));

-- Dispositivos vinculados del trabajador ("Mi checador" en su celular o computadora).
-- Se vincula con un código por WhatsApp; el token solo se guarda como hash.
CREATE TABLE IF NOT EXISTS dispositivos (
  id           serial PRIMARY KEY,
  empresa_id   int NOT NULL REFERENCES empresas(id),
  empleado_id  int NOT NULL REFERENCES empleados(id),
  token_hash   text NOT NULL UNIQUE,
  descripcion  text,
  creado_en    timestamptz NOT NULL DEFAULT now(),
  ultimo_uso   timestamptz,
  revocado_en  timestamptz
);

-- Códigos de activación pendientes (vida corta).
CREATE TABLE IF NOT EXISTS activaciones (
  id           serial PRIMARY KEY,
  empleado_id  int NOT NULL REFERENCES empleados(id),
  codigo_sal   text NOT NULL,
  codigo_hash  text NOT NULL,
  expira       timestamptz NOT NULL,
  intentos     int NOT NULL DEFAULT 0,
  usado_en     timestamptz
);

-- ---------- Plataforma para varias empresas ----------
-- Cada empresa cliente tiene su plan, su límite de empleados activos y puede suspenderse.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'esencial';
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS limite_empleados int NOT NULL DEFAULT 10;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS activa boolean NOT NULL DEFAULT true;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS prueba_hasta date;

-- Usuarios con correo y contraseña.
--   plataforma  quien opera el servicio (alta de empresas, planes); no pertenece a ninguna empresa
--   admin       RH de la empresa que además da de alta usuarios y kioscos
--   rh          RH de la empresa
CREATE TABLE IF NOT EXISTS usuarios (
  id               serial PRIMARY KEY,
  empresa_id       int REFERENCES empresas(id),
  nombre           text NOT NULL,
  correo           text NOT NULL UNIQUE,
  contrasena_hash  text NOT NULL,
  rol              text NOT NULL CHECK (rol IN ('plataforma', 'admin', 'rh')),
  activo           boolean NOT NULL DEFAULT true,
  debe_cambiar     boolean NOT NULL DEFAULT false,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  ultimo_acceso    timestamptz,
  CHECK ((rol = 'plataforma') = (empresa_id IS NULL))
);

-- Sesiones abiertas. El token solo se guarda como hash.
CREATE TABLE IF NOT EXISTS sesiones (
  id           serial PRIMARY KEY,
  usuario_id   int NOT NULL REFERENCES usuarios(id),
  token_hash   text NOT NULL UNIQUE,
  ip           text,
  creado_en    timestamptz NOT NULL DEFAULT now(),
  expira       timestamptz NOT NULL,
  revocada_en  timestamptz
);

-- ---------- Retardos ----------
-- Hora de entrada de cada trabajador (HH:MM, hora local; vacía = sin horario fijo, no se calculan retardos)
-- y minutos de tolerancia de la empresa: llegar dentro de la tolerancia no es retardo.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS tolerancia_retardo_min int NOT NULL DEFAULT 15;
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS hora_entrada text;
-- Días de descanso fijos: números de día separados por coma (0 = domingo … 6 = sábado). NULL = sin días fijos (turnos rotativos).
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS dias_descanso text;
-- Fecha de ingreso (AAAA-MM-DD): antigüedad para el saldo de vacaciones (LFT art. 76).
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS fecha_ingreso text;

-- ---------- Campo ----------
CREATE TABLE IF NOT EXISTS sitios (
  id          serial PRIMARY KEY,
  empresa_id  int NOT NULL REFERENCES empresas(id),
  nombre      text NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  radio_m     int NOT NULL DEFAULT 150,
  activo      boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS empleado_sitios (
  empleado_id int NOT NULL REFERENCES empleados(id),
  sitio_id    int NOT NULL REFERENCES sitios(id),
  PRIMARY KEY (empleado_id, sitio_id)
);
-- Puntos de rondín: cada uno tiene un QR pegado en el lugar. El código no es secreto (se puede reimprimir);
-- quien registra se identifica con su propio dispositivo.
CREATE TABLE IF NOT EXISTS puntos_ronda (
  id          serial PRIMARY KEY,
  empresa_id  int NOT NULL REFERENCES empresas(id),
  sitio_id    int NOT NULL REFERENCES sitios(id),
  nombre      text NOT NULL,
  codigo      text NOT NULL UNIQUE,
  activo      boolean NOT NULL DEFAULT true
);
-- Un registro reenviado (se perdió la respuesta) no se duplica.
CREATE UNIQUE INDEX IF NOT EXISTS bitacora_id_cliente
  ON bitacora (empleado_id, (datos->>'id_cliente')) WHERE datos->>'id_cliente' IS NOT NULL;

-- ---------- Pagos, cierre y respaldos ----------
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS pagado_hasta date;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS eliminar_desde date;     -- cierre en curso: desde cuándo se puede eliminar
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS retencion_legal text;    -- motivo; mientras exista, no se puede eliminar
-- Lineamientos STPS, fase 8: fecha del cierre y hasta cuándo se conserva todo (un año desde el cierre o desde la última baja).
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS cierre_en date;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS conservar_hasta date;
-- El trabajador retiró su consentimiento: se registra su hora, sin foto ni ubicación.
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS sin_evidencia boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS pagos (
  id              serial PRIMARY KEY,
  empresa_id      int NOT NULL REFERENCES empresas(id),
  pagado_hasta    date NOT NULL,
  monto           numeric(12,2),
  referencia      text,
  registrado_por  text NOT NULL,
  creado_en       timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS respaldos (
  id              serial PRIMARY KEY,
  empresa_id      int NOT NULL REFERENCES empresas(id),
  archivo         text NOT NULL,
  sha256          text NOT NULL,
  bytes           int NOT NULL,
  eventos         int NOT NULL,
  fotos           int NOT NULL,
  fotos_faltantes int NOT NULL,
  integro         boolean NOT NULL,
  tipo            text NOT NULL,
  creado_por      text NOT NULL,
  creado_en       timestamptz NOT NULL DEFAULT now()
);
-- Copia externa: llave pública para cifrar (la privada va cifrada con una frase que no se guarda) y su conexión.
CREATE TABLE IF NOT EXISTS copia_externa (
  id               serial PRIMARY KEY,
  llave_id         text NOT NULL UNIQUE,
  publica          text NOT NULL,
  privada_cifrada  jsonb NOT NULL,
  token_hash       text NOT NULL UNIQUE,
  activa           boolean NOT NULL DEFAULT true,
  creado_por       text NOT NULL,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  ultimo_intento   timestamptz,
  ultima_copia     timestamptz,
  archivos         int,
  errores          int
);
-- WhatsApp: una sola línea de Codiwork. El token y el secreto de la app se guardan cifrados (llave derivada de APP_SECRET).
CREATE TABLE IF NOT EXISTS config_whatsapp (
  id                    int PRIMARY KEY CHECK (id = 1),
  phone_number_id       text NOT NULL,
  waba_id               text,
  version_api           text NOT NULL,
  token_cifrado         jsonb NOT NULL,
  secreto_app_cifrado   jsonb,
  verificacion          text NOT NULL,
  activo                boolean NOT NULL DEFAULT false,
  respuestas_recibidas  int NOT NULL DEFAULT 0,
  actualizado_por       text NOT NULL,
  actualizado_en        timestamptz NOT NULL DEFAULT now()
);
-- Constancia de cada mensaje: a quién (últimos 4 dígitos), qué plantilla, y si Meta lo entregó.
CREATE TABLE IF NOT EXISTS mensajes (
  id              serial PRIMARY KEY,
  empresa_id      int REFERENCES empresas(id),
  empleado_id     int,
  telefono        text,
  plantilla       text NOT NULL,
  referencia      int,
  estado          text NOT NULL,
  wamid           text UNIQUE,
  error           text,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz
);
CREATE INDEX IF NOT EXISTS mensajes_referencia ON mensajes (empresa_id, referencia);
-- Avisos por varios canales (push, correo, WhatsApp oficial, tablet): por cuál salió y de qué evento.
ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS canal text;
ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS evento text;
CREATE INDEX IF NOT EXISTS mensajes_evento ON mensajes (empresa_id, empleado_id, evento, creado_en);

-- Constancia de empresas eliminadas, sin datos de trabajadores.
CREATE TABLE IF NOT EXISTS bajas_empresa (
  id                   serial PRIMARY KEY,
  empresa_id           int NOT NULL UNIQUE,
  nombre               text NOT NULL,
  rfc                  text,
  eventos              int NOT NULL,
  empleados            int NOT NULL,
  ultimo_hash          text,
  eliminado_por        text NOT NULL,
  eliminado_en         timestamptz NOT NULL DEFAULT now(),
  archivos_pendientes  jsonb NOT NULL DEFAULT '[]'::jsonb
);

-- Firma en la tablet: en qué registro se le muestra al trabajador lo que tiene por firmar.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS firma_en_tablet text NOT NULL DEFAULT 'salida';
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_firma_en_tablet_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_firma_en_tablet_check CHECK (firma_en_tablet IN ('salida', 'entrada', 'ambos'));

CREATE INDEX IF NOT EXISTS bitacora_empleado_hora ON bitacora (empresa_id, empleado_id, clase, hora);
CREATE INDEX IF NOT EXISTS bitacora_empresa_id ON bitacora (empresa_id, id);

-- Nadie (ni la propia aplicación) puede editar o borrar la bitácora.
CREATE OR REPLACE FUNCTION bitacora_inmutable() RETURNS trigger AS $$
BEGIN
  -- Única excepción: eliminar por completo una empresa cuyo cierre ya venció, sin retención legal y pasado el año de
  -- conservación (lineamientos de la STPS). Nunca se puede editar, ni borrar eventos sueltos desde la aplicación.
  IF TG_OP = 'DELETE' AND current_setting('codiwork.baja_empresa', true) = OLD.empresa_id::text
     AND EXISTS (SELECT 1 FROM empresas e WHERE e.id = OLD.empresa_id AND e.retencion_legal IS NULL
                   AND e.eliminar_desde <= (now() AT TIME ZONE 'America/Mexico_City')::date
                   AND (e.conservar_hasta IS NULL OR e.conservar_hasta <= (now() AT TIME ZONE 'America/Mexico_City')::date)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'La bitácora de evidencia no se puede modificar ni borrar (id %)', OLD.id;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_bitacora_inmutable ON bitacora;
CREATE TRIGGER trg_bitacora_inmutable
  BEFORE UPDATE OR DELETE ON bitacora
  FOR EACH ROW EXECUTE FUNCTION bitacora_inmutable();

-- ---------- Firma por enlace con NIP (fase 3) ----------
-- NIP de firma de 6 dígitos que elige el trabajador (en la tablet, o con una clave temporal que da RH).
-- Solo se guarda su derivación scrypt con sal; RH nunca lo ve y solo puede restablecerlo.
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS nip_hash text;
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS nip_sal text;

-- Clave temporal de un solo uso para crear el NIP cuando el trabajador no pasa por la tablet.
CREATE TABLE IF NOT EXISTS claves_nip (
  id           serial PRIMARY KEY,
  empresa_id   int NOT NULL REFERENCES empresas(id),
  empleado_id  int NOT NULL REFERENCES empleados(id),
  clave_hash   text NOT NULL,
  expira       timestamptz NOT NULL,
  intentos     int NOT NULL DEFAULT 0,
  usado_en     timestamptz,
  creado_en    timestamptz NOT NULL DEFAULT now()
);

-- Enlace de firma: un token al azar (solo su hash), 7 días de vigencia, ligado a un resumen o convenio.
-- 5 NIP incorrectos seguidos lo bloquean 15 min; 10 en total lo invalidan.
CREATE TABLE IF NOT EXISTS enlaces_firma (
  id                serial PRIMARY KEY,
  empresa_id        int NOT NULL REFERENCES empresas(id),
  empleado_id       int NOT NULL REFERENCES empleados(id),
  tipo              text NOT NULL CHECK (tipo IN ('semana', 'convenio')),
  referencia        int NOT NULL,
  token_hash        text NOT NULL UNIQUE,
  expira            timestamptz NOT NULL,
  fallos_seguidos   int NOT NULL DEFAULT 0,
  fallos_total      int NOT NULL DEFAULT 0,
  bloqueado_hasta   timestamptz,
  invalidado_en     timestamptz,
  motivo_invalidado text,
  creado_en         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS enlaces_firma_referencia ON enlaces_firma (empresa_id, referencia);

-- ---------- Mi checador como app: QR, firma en la app y notificaciones (fase 4) ----------
-- RH muestra un QR (un solo uso, 10 min) que el trabajador escanea para vincular su celular.
CREATE TABLE IF NOT EXISTS vinculaciones_qr (
  id           serial PRIMARY KEY,
  empresa_id   int NOT NULL REFERENCES empresas(id),
  empleado_id  int NOT NULL REFERENCES empleados(id),
  token_hash   text NOT NULL UNIQUE,
  expira       timestamptz NOT NULL,
  usado_en     timestamptz,
  creado_por   text,
  creado_en    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS metodo text;
-- Suscripción Web Push del navegador (endpoint y llaves públicas del dispositivo).
ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS push_suscripcion jsonb;
-- NIP de firma desde la app: 5 incorrectos seguidos bloquean 15 min ese dispositivo.
ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS nip_fallos int NOT NULL DEFAULT 0;
ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS nip_bloqueado_hasta timestamptz;

-- ---------- Sitio de venta: prospectos que piden el checklist o una demo ----------
-- Datos de contacto de personas de otras empresas (aviso de privacidad integral, sección 3).
-- Se pueden borrar desde el panel de plataforma (derechos ARCO).
CREATE TABLE IF NOT EXISTS prospectos (
  id           serial PRIMARY KEY,
  nombre       text NOT NULL,
  empresa      text NOT NULL,
  empleados    int,
  telefono     text,
  correo       text,
  origen       text NOT NULL DEFAULT 'checklist',
  atendido_en  timestamptz,
  creado_en    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS prospectos_creado ON prospectos (creado_en DESC);

-- ---------- Lineamientos de la STPS (DOF 16-dic-2026): datos obligatorios del registro ----------
-- Empresa: RFC o registro patronal IMSS. Si tiene varios registros patronales, cada centro de trabajo lleva el suyo.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS registro_patronal text;
ALTER TABLE centros ADD COLUMN IF NOT EXISTS registro_patronal text;
-- Trabajador: CURP (única dentro de la empresa) y centro de trabajo al que pertenece. El puesto ya existía.
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS curp text;
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS centro_id int REFERENCES centros(id);
CREATE UNIQUE INDEX IF NOT EXISTS empleados_curp ON empleados (empresa_id, curp) WHERE curp IS NOT NULL;

-- ---------- Lineamientos de la STPS: tamaño de la empresa y trabajadores exentos ----------
-- Tamaño: se cuenta por empresa o por centro de trabajo (la ley no lo aclara; lo elige la plataforma).
-- plantilla_declarada: trabajadores totales que la empresa dice tener, aunque no todos estén en Codiwork.
-- categoria_manual: corrección manual de la categoría (con su nota); NULL = la del conteo.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS criterio_tamano text NOT NULL DEFAULT 'empresa';
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_criterio_tamano_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_criterio_tamano_check CHECK (criterio_tamano IN ('empresa', 'centro'));
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS plantilla_declarada int;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS categoria_manual text;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS nota_tamano text;
-- Trabajador obligado al registro electrónico o exento (con motivo). Un exento puede seguir registrando de forma voluntaria.
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS exento boolean NOT NULL DEFAULT false;
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS motivo_exencion text;
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS detalle_exencion text;
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS registro_voluntario boolean NOT NULL DEFAULT true;

-- Lineamientos STPS, fase 4: plazo para que el trabajador pida aclaraciones (mínimo 15 días; la empresa solo puede
-- ampliarlo) y bloqueo del NIP en la tablet al consultar «Mis registros».
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS dias_aclaracion int NOT NULL DEFAULT 15;
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_dias_aclaracion_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_dias_aclaracion_check CHECK (dias_aclaracion BETWEEN 15 AND 60);
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS nip_fallos_tablet int NOT NULL DEFAULT 0;
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS nip_bloqueado_tablet_hasta timestamptz;

-- Lineamientos STPS, fase 6: registro alterno.
-- Llave del servidor con la que la tablet cifra el PIN y la foto de los registros que guarda sin conexión.
-- La privada va cifrada con una llave derivada de APP_SECRET.
CREATE TABLE IF NOT EXISTS llave_kiosco (
  id               int PRIMARY KEY CHECK (id = 1),
  publica          text NOT NULL,
  privada_cifrada  jsonb NOT NULL,
  creada_en        timestamptz NOT NULL DEFAULT now()
);
-- Un registro de la tablet sin conexión se reconoce por su id_cliente aunque no se haya encontrado a la persona.
CREATE INDEX IF NOT EXISTS bitacora_empresa_id_cliente ON bitacora (empresa_id, (datos->>'id_cliente')) WHERE datos->>'id_cliente' IS NOT NULL;
