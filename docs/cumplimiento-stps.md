# Codiwork y los lineamientos de la STPS

Lineamientos: *Disposiciones de carácter general que determinan el ámbito de aplicación y excepción del Registro Electrónico de la Jornada Laboral* (DOF, 16 de diciembre de 2026; en vigor desde el 1 de enero de 2027).

Esta matriz se actualiza al cerrar cada fase del trabajo en la rama `lineamientos-stps`.

Estados: **Cumple**, **Parcial** y **No cumple**.

Última actualización: fase 2 (tamaño, calendario y exentos).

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
| Razón social | Cumple | `empresas.nombre`; cambios en la bitácora (`cambio_empresa`); expediente PDF | Exportaciones (fase 5) |
| RFC o registro patronal | Cumple | `empresas.rfc` es obligatorio al dar de alta la empresa. Hay `empresas.registro_patronal` y `centros.registro_patronal`. No se puede borrar el último de los dos que quede | Exportaciones (fase 5) |
| Registro patronal por centro de trabajo | Cumple | `centros.registro_patronal`, editable en «Usuarios y kioscos»; cambios en la bitácora (`cambio_centro`); el expediente usa primero el del centro | — |
| Nombre del trabajador | Cumple | `empleados.nombre` | — |
| CURP | Cumple | `empleados.curp`. Se valida formato, fecha, entidad y dígito verificador ([identidad.js](../server/src/lib/identidad.js)). No se repite dentro de la misma empresa. Es obligatoria en altas nuevas y en la importación | Exportaciones (fase 5) |
| Puesto o categoría | Cumple | `empleados.puesto`, obligatorio en altas nuevas | Exportaciones (fase 5) |
| Faltantes de trabajadores existentes | Cumple | Aviso «Datos que pide la STPS» en Resumen y Empleados (`GET /api/rh/datos-obligatorios`), donde se completan en el momento. No frena el registro de jornada | — |
| Historial de cambios de esos datos | Cumple | Notas `alta_empleado` y `cambio_empleado` con valor anterior, valor nuevo, quién lo hizo y cuándo | — |
| Fecha, inicio, término, descansos, horas ordinarias y extra | Cumple | Bitácora y [jornada.js](../server/src/lib/jornada.js) | — |
| Incidencias en el detalle de la jornada | Parcial | Se cuentan en el cálculo y en `nomina.csv` | Fases 3 y 5 |

## Incidencias

| Requisito | Estado | Pendiente |
|---|---|---|
| Falla técnica | No cumple | Fase 3 |
| Comisión de trabajo | No cumple | Fase 3 |
| Olvido al checar | Parcial: es un motivo de corrección | Fase 3 |
| Incapacidad (solo fechas, tipo y folio) | Parcial: tiene un campo de motivo libre | Fase 3 |
| Corrección, faltas, vacaciones, permiso sin goce | Cumple | Falta el permiso con goce como tipo aparte (fase 3) |

## Requisitos técnicos

| Requisito | Estado | Pendiente |
|---|---|---|
| Hora automática ligada a la identificación | Cumple | — |
| Nada se borra; historial; integridad y no repudio | Cumple | — |
| Exportación en JSON y CSV | Parcial | Fase 5 |
| Exportación en PDF | Parcial: hay expediente por trabajador | Fase 5 |
| Registro alterno sin internet | Parcial: solo modalidad campo | Fase 6 |
| Datos personales y biométricos | Parcial | Opinión legal sobre la foto (fase 9) |

## Derechos del trabajador y obligaciones de la empresa

| Requisito | Estado | Pendiente |
|---|---|---|
| Consultar sus registros | Parcial | Fase 4 |
| Pedir aclaración dentro de 15 días | No cumple: hoy son 7 días en Mi checador y 15 minutos en la tablet | Fase 4 |
| Capacitación | No cumple | Fase 7 |
| Contratos ajustados | No cumple | Fase 7 |
| Esquema híbrido | Cumple | — |
| Conservar hasta un año después de la baja | No cumple: el cierre permite eliminar a los 30 días | Fase 8 (decisión: un año desde el cierre) |
| Entrega a la autoridad | Parcial | Fase 5 |

## Decisiones tomadas

- **Rama.** `firma-sin-whatsapp` se unió a `main`, y `lineamientos-stps` sale de `main`.
- **Cierre de una empresa.** Todo se conserva al menos un año desde la fecha de cierre. A quien ya estaba dado de baja se le cuenta el año desde su baja, si esa fecha es posterior. Mientras tanto la cuenta queda de solo lectura y descargable (fase 8).
- **Tablet sin internet.** Guarda el PIN cifrado con una llave pública del servidor y no muestra el nombre mientras no hay conexión (fase 6).
- **«Mis registros» en la tablet.** Pide el PIN y además el NIP de firma (fase 4).
- **Exentos.** Siguen contando para el tamaño de la empresa. La exención es solo del registro electrónico: si registran, sus horas cuentan igual.
- **Eventos nuevos.** Entran a la bitácora como `nota` con su asunto. No se toca la restricción de tipos de evento y las migraciones son solo aditivas.
