# Codiwork y los lineamientos de la STPS

Lineamientos: *Disposiciones de carácter general que determinan el ámbito de aplicación y excepción del Registro Electrónico de la Jornada Laboral* (DOF, 16 de diciembre de 2026; en vigor desde el 1 de enero de 2027).

Esta matriz se actualiza al cerrar cada fase del trabajo en la rama `lineamientos-stps`.

Estados: **Cumple**, **Parcial** y **No cumple**.

Última actualización: fase 8 (conservación un año desde el cierre o la baja).

## Calendario, tamaño y exentos

| Requisito | Estado | Dónde | Pendiente |
|---|---|---|---|
| Categoría por tamaño y fecha de obligatoriedad | Cumple | [tamano.js](../server/src/lib/tamano.js): grande (251 o más) desde el 1 de mayo de 2027, mediana (51 a 250) desde el 1 de enero de 2029, pequeña (11 a 50) desde el 1 de enero de 2030. RH lo ve en Empresa («Tu obligación ante la STPS») con los días que faltan | — |
| Conteo de la plantilla | Cumple | Cuenta a los activos en Codiwork, exentos incluidos, o la plantilla declarada si es mayor. La plataforma elige contar por empresa o por centro de trabajo y puede fijar la categoría a mano. Cada cambio pide una nota y queda en la bitácora (`cambio_tamano`) | Confirmar con el abogado si se cuenta por empresa o por centro |
| Micro: adopción voluntaria | Cumple | La categoría micro (1 a 10) se muestra como «Adopción voluntaria»; el registro sigue funcionando igual | — |
| Clasificación obligado o exento, con motivo | Cumple | `empleados.exento`, `motivo_exencion` (confianza, ventas fuera del centro, autotransporte, otro con descripción) y `registro_voluntario`. Los cambios quedan en la bitácora. Si un exento no registra, la tablet y Mi checador lo frenan; si registra, sus checadas se marcan como voluntarias. Expediente, prenómina y `nomina.csv` lo indican | Texto de los motivos: [TEXTO LEGAL PENDIENTE – ABOGADO] |

## Datos obligatorios

| Requisito | Estado | Dónde | Pendiente |
|---|---|---|---|
| Razón social | Cumple | `empresas.nombre`; cambios en la bitácora (`cambio_empresa`); expediente PDF y exportaciones | — |
| RFC o registro patronal | Cumple | `empresas.rfc` es obligatorio al dar de alta la empresa. Hay `empresas.registro_patronal` y `centros.registro_patronal`. No se puede borrar el último de los dos que quede. Va en las exportaciones | — |
| Registro patronal por centro de trabajo | Cumple | `centros.registro_patronal`, editable en «Usuarios y kioscos»; cambios en la bitácora (`cambio_centro`); el expediente usa primero el del centro | — |
| Nombre del trabajador | Cumple | `empleados.nombre` | — |
| CURP | Cumple | `empleados.curp`. Se valida formato, fecha, entidad y dígito verificador ([identidad.js](../server/src/lib/identidad.js)). No se repite dentro de la misma empresa. Es obligatoria en altas nuevas y en la importación. Va en las exportaciones | — |
| Puesto o categoría | Cumple | `empleados.puesto`, obligatorio en altas nuevas. Va en las exportaciones | — |
| Faltantes de trabajadores existentes | Cumple | Aviso «Datos que pide la STPS» en Resumen y Empleados (`GET /api/rh/datos-obligatorios`), donde se completan en el momento. No frena el registro de jornada | — |
| Historial de cambios de esos datos | Cumple | Notas `alta_empleado` y `cambio_empleado` con valor anterior, valor nuevo, quién lo hizo y cuándo | — |
| Fecha, inicio, término, descansos, horas ordinarias y extra | Cumple | Bitácora y [jornada.js](../server/src/lib/jornada.js) | — |
| Incidencias en el detalle de la jornada | Cumple | Resumen semanal que firma el trabajador (versión 3), expediente PDF, prenómina, `nomina.csv` y exportaciones | — |

## Incidencias

| Requisito | Estado | Dónde | Pendiente |
|---|---|---|---|
| Falla técnica | Cumple | Incidencia `falla_tecnica` con descripción obligatoria, categoría «Falla técnica» en las correcciones, y las horas capturadas de la bitácora en papel llevan esa categoría | — |
| Comisión de trabajo | Cumple | Incidencia `comision` con descripción obligatoria | — |
| Olvido al checar | Cumple | Categoría «Olvido de registro» de la corrección (`categoria` en `correccion_solicitada` y `correccion_aprobada`); las anteriores se clasifican solas: sin registro que reemplazar es olvido | — |
| Corrección de un registro | Cumple | Categoría «Corrección de un registro» del flujo de correcciones; el original se conserva | — |
| Incapacidad (solo fechas, tipo y folio) | Cumple | Tipo obligatorio (enfermedad general, riesgo de trabajo, maternidad) y folio opcional. El texto libre no se guarda. Las incapacidades anteriores con motivo libre siguen en la bitácora (no se puede editar), pero el motivo ya no se muestra en pantallas, resumen, prenómina ni expediente | — |
| Faltas, vacaciones, permisos con y sin goce | Cumple | `permiso_con_goce` es un tipo aparte | — |
| Cancelar sin borrar | Cumple | La cancelación pide motivo y queda como otra nota (`incidencia_cancelada`); el expediente muestra las canceladas con quién, cuándo y por qué | — |
| Incidencias en la firma semanal | Cumple | Resumen versión 3: incidencias de la semana y tipo de cada corrección. Si cambia una incidencia, la firma queda desactualizada. Las firmas de la versión 2 se siguen comparando igual | — |

## Requisitos técnicos

| Requisito | Estado | Pendiente |
|---|---|---|
| Hora automática ligada a la identificación | Cumple | — |
| Nada se borra; historial; integridad y no repudio | Cumple | — |
| Exportación en JSON y CSV | Cumple | JSON con `schema_version` y tres CSV en UTF-8 con BOM (jornadas, incidencias, historial de cambios), por centro, trabajador y periodo. Formato en [exportacion.md](exportacion.md) | — |
| Exportación en PDF | Cumple | Registro de jornada en PDF con los mismos filtros, además del expediente por trabajador | — |
| Registro alterno sin internet | Cumple | **Tablet sin internet:** sigue aceptando PIN y foto; los cifra con la llave pública del servidor (RSA-OAEP + AES-GCM) y los guarda en la tablet sin mostrar el nombre; aviso visible «Sin conexión: tus registros se guardan y se enviarán». Al volver la conexión se envían solos, en orden y sin duplicar (`id_cliente`). Llegan marcados `sin_conexion` con la hora de la tablet, la de envío y la de recepción; un desfase de reloj de más de 5 minutos se corrige y se marca para RH. Lo que no se puede aplicar (PIN que no existe, persona exenta, más de 7 días) queda como nota y alerta para RH. **Sin luz o tablet descompuesta:** RH captura la bitácora en papel (pestaña Correcciones) con la foto o el PDF de la hoja firmada, la fecha y hora en que se llenó y el motivo; cada hora queda como checada alterna (origen `papel`, categoría falla técnica) con la hora de captura del servidor, sin duplicar lo ya registrado. Con más de 15 días de atraso solo la captura un administrador, escribiendo por qué. Aparece en la firma semanal del trabajador (el día va marcado). **Hoja para imprimir** desde el panel, por centro | Leyenda de la hoja para el trabajador: [TEXTO LEGAL PENDIENTE – ABOGADO] |
| Datos personales y biométricos | Parcial | Opinión legal sobre la foto (fase 9) |

## Derechos del trabajador y obligaciones de la empresa

| Requisito | Estado | Pendiente |
|---|---|---|
| Consultar sus registros | Cumple | «Mis registros» en Mi checador y en la tablet (con PIN y NIP de firma; se cierra tras 1 minuto sin uso). Muestra registros, incidencias y aclaraciones del plazo. La consulta en la tablet queda en la bitácora (`registros_consultados`) | — |
| Pedir aclaración dentro de 15 días | Cumple | Plazo `empresas.dias_aclaracion`: 15 por omisión, la empresa lo puede ampliar hasta 60 y nunca bajar de 15 (cambio en la bitácora). Mi checador y «Mis registros» de la tablet lo aplican. RH ve cuántos días hábiles lleva cada aclaración pendiente y una alerta a los 5. 5 NIP incorrectos en la tablet bloquean «Mis registros» 15 minutos (queda en la bitácora) | — |
| Capacitación | Cumple | Guía corta de 4 pantallas (cómo registrar; faltas, permisos e incapacidades; aclaraciones; consultar registros y firmar la semana) en la tablet («Cómo usar el registro») y en Mi checador. Al terminarla, el trabajador confirma «Recibí la capacitación del registro de jornada» con su PIN (tablet) o su NIP de firma (Mi checador): queda la constancia en la bitácora (`capacitacion`) con fecha, canal, versión y huella del texto de la guía. RH registra la capacitación presencial (fecha, quién la impartió, asistentes y, si quiere, la lista firmada). Ambas salen en el expediente | — |
| Contratos ajustados | Cumple | Por trabajador, RH registra «Contrato ajustado al registro electrónico» con la fecha y, si quiere, el archivo (nota `contrato_ajustado`; se puede volver a marcar pendiente y queda el historial). La versión aceptada del aviso de privacidad sale de la firma del convenio, y el panel avisa si es anterior a la vigente | Cláusula sugerida para el contrato: [TEXTO LEGAL PENDIENTE – ABOGADO] |
| Panel «Cumplimiento STPS» | Cumple | Pestaña en el panel de RH: categoría de la empresa y fecha de obligatoriedad con días restantes; % con CURP y puesto, con convenio firmado, capacitados y con contrato ajustado; aclaraciones pendientes y su antigüedad; estado de la bitácora; lista de pendientes con un botón que lleva a donde se resuelve | — |
| Esquema híbrido | Cumple | — |
| Conservar hasta un año después de la baja | Cumple: al cerrar una empresa con registros, nada se puede eliminar antes de un año desde el cierre o desde la última baja si es posterior; la cuenta queda de solo lectura y descargable; cada baja muestra «se conserva hasta»; la base de datos también impide borrar antes de esa fecha | Fase 8 |
| Entrega a la autoridad | Cumple | «Documento para la autoridad»: ZIP con PDF, JSON y CSV más un manifiesto SHA-256; la entrega queda en la bitácora (`documento_autoridad`) con la huella del manifiesto. Funciona también con el panel limitado | — |

## Decisiones tomadas

- **Rama.** `firma-sin-whatsapp` se unió a `main`, y `lineamientos-stps` sale de `main`.
- **Cierre de una empresa.** Todo se conserva al menos un año desde la fecha de cierre. A quien ya estaba dado de baja se le cuenta el año desde su baja, si esa fecha es posterior. Mientras tanto la cuenta queda de solo lectura y descargable (fase 8).
- **Tablet sin internet.** Guarda el PIN cifrado con una llave pública del servidor y no muestra el nombre mientras no hay conexión (fase 6).
- **Registro alterno.** La categoría «falla técnica» va en cada hora capturada de la hoja; no se crea además una incidencia del día, porque la incidencia se usa para días sin registro. Los 15 días se cuentan en días naturales desde la fecha de la hoja. Una persona no puede tener en una hoja más de 18 horas entre su primera y su última hora (un turno puede cruzar la medianoche). Si un registro de la tablet sin conexión tarda más de 7 días en llegar no se aplica (misma regla que Mi checador): RH lo ve como alerta y lo captura como corrección.
- **Llave de la tablet.** Es una sola llave del servidor; la privada se guarda cifrada con una llave derivada de `APP_SECRET`. Si `APP_SECRET` cambia, los registros que una tablet tenga guardados sin enviar ya no se pueden leer: cambiarla solo con las tablets al día.
- **Capacitación en Mi checador.** Se confirma con el NIP de firma (no con el PIN de la tablet, que en el celular no se usa); si aún no tiene NIP, lo crea ahí mismo. Si la guía cambia de versión, la constancia anterior sigue valiendo para la versión que recibió; el panel cuenta como capacitado a quien tenga cualquier constancia.
- **Porcentajes del panel.** CURP y puesto se miden sobre todos los activos; convenio, capacitación y contrato, sobre quienes registran (los exentos que no registran no cuentan).
- **«Mis registros» en la tablet.** Pide el PIN y además el NIP de firma (fase 4).
- **Exentos.** Siguen contando para el tamaño de la empresa. La exención es solo del registro electrónico: si registran, sus horas cuentan igual.
- **Incapacidades viejas con motivo libre.** No se pueden editar (la bitácora no se toca), así que el motivo se oculta en todo lo que se muestra o se imprime.
- **Aclaraciones atrasadas.** Cuentan las solicitudes de corrección pendientes; los días hábiles son de lunes a viernes sin festivos de la LFT. Las objeciones a la semana firmada se siguen viendo en «Firmas semanales».
- **Revisión rápida en la tablet.** La de los 15 minutos después de checar se conserva; «Mis registros» es el camino para todo el plazo.
- **Historial de cambios en la exportación.** Trae las correcciones y cancelaciones de lo que cae en el periodo (aunque se decidieran después) y los cambios de datos hechos desde el inicio del periodo hasta que se genera.
- **Eventos nuevos.** Entran a la bitácora como `nota` con su asunto. No se toca la restricción de tipos de evento y las migraciones son solo aditivas.
