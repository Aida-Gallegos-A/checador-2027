# Exportación del registro de jornada

Este documento describe los archivos que Codiwork entrega para cumplir los lineamientos de la STPS sobre el registro electrónico de jornada. Sirve para revisar una entrega o para leerla con otro sistema.

**`schema_version` actual: `1.1`.** La 1.1 agrega a `registros[]` los campos `sin_conexion`, `hora_dispositivo` y `alterno`.
- El número menor cambia cuando solo se agregan campos.
- El número mayor cambia cuando se quita un campo o cambia su significado.

## Cómo se pide

Desde el panel de RH, en «Expediente y nómina» → «Exportar el registro de jornada».

Por API, con la sesión de RH:

| Petición | Qué entrega |
|---|---|
| `GET /api/rh/exportar?formato=json&desde=AAAA-MM-DD&hasta=AAAA-MM-DD` | `registro_jornada.json` |
| `formato=csv` | `jornadas.csv` |
| `formato=incidencias` | `incidencias.csv` |
| `formato=cambios` | `historial_cambios.csv` |
| `formato=pdf` | `registro_jornada.pdf` |
| `POST /api/rh/exportar/autoridad` con `{ desde, hasta, centro_id?, empleado_id?, motivo? }` | Documento para la autoridad (ZIP) |

Filtros:
- `desde` y `hasta` son obligatorios. El periodo es de 400 días como máximo.
- `centro_id` y `empleado_id` son opcionales.
- Siempre se exporta solo la empresa de la sesión. Un centro o un trabajador de otra empresa responde 404.
- La exportación también funciona con el panel limitado, por pago vencido o por cierre de la cuenta.

Cada descarga queda en la bitácora:
- las de JSON, CSV y PDF, como nota `exportacion_registro`;
- el documento para la autoridad, como nota `documento_autoridad`, junto con la huella de su manifiesto.

Horas y fechas:
- Están en la hora local de la empresa (`zona_horaria`).
- Las fechas van en formato `AAAA-MM-DD` y las horas en `HH:MM`.
- Fecha y hora juntas van en formato `AAAA-MM-DD HH:MM:SS`.

## `registro_jornada.json`

```json
{
  "schema_version": "1.1",
  "generado_en": "2027-05-03T18:00:00.000Z",
  "zona_horaria": "America/Mexico_City",
  "empresa": { "razon_social": "…", "rfc": "…", "registro_patronal": "…" },
  "filtros": { "desde": "…", "hasta": "…", "centro": { "id": 1, "nombre": "…" } | null, "trabajador": { "id": 1, "nombre": "…" } | null },
  "trabajadores": [ … ],
  "registros": [ … ],
  "incidencias": [ … ],
  "cambios": [ … ],
  "integridad": { "eventos_verificados": 1234, "cadena_integra": true, "ultimo_hash": "…" }
}
```

### `trabajadores[]`

Se incluyen los trabajadores activos y los dados de baja que tienen registros en el periodo.

| Campo | Qué es |
|---|---|
| `id`, `numero`, `nombre` | Identificación interna y nombre |
| `curp` | CURP, o `null` si no se ha capturado |
| `puesto` | Puesto o categoría |
| `centro` | Centro de trabajo asignado |
| `registro_patronal` | El del centro; si no tiene, el de la empresa |
| `modalidad` | `presencial`, `campo`, `home_office` o `hibrido` |
| `tipo_jornada` | `diurna`, `nocturna` o `mixta` |
| `activo` | `false` si fue dado de baja |
| `registro` | `obligatorio` o `voluntario` (trabajador exento que registra) |
| `exencion` | `{ motivo, nombre, registra }`, o `null` si no es exento |
| `jornadas[]` | Un elemento por día con trabajo o con incidencia (ver abajo) |
| `semanas[]` | Totales de cada semana que toca el periodo (ver abajo) |

#### `jornadas[]`

| Campo | Qué es |
|---|---|
| `fecha` | Día de la jornada |
| `inicio` | Hora de entrada (`null` en un día sin trabajo) |
| `termino` | Hora de salida (`null` si no hay salida registrada) |
| `descanso_min` | Minutos de comida o descanso |
| `trabajado_min` | Minutos trabajados |
| `ordinarias_min` | Lo trabajado hasta la jornada diaria: 8 h diurna, 7 h nocturna, 7.5 h mixta |
| `excedente_diario_min` | Lo trabajado por encima de la jornada diaria |
| `retardo_min` | Minutos de retardo, o `null` |
| `retardo_con_permiso` | `true` si RH justificó el retardo |
| `incompleta` | `true` si no hay salida registrada |
| `correcciones` | Tipos de corrección aplicados ese día: `olvido`, `correccion`, `falla_tecnica` |
| `incidencia` | Tipo de incidencia del día (catálogo abajo), `falta_por_validar` o `null` |
| `dia_descanso` | `true` si trabajó en su día de descanso |
| `festivo` | Nombre del festivo, o `null` |

#### `semanas[]`

Campos: `lunes`, `domingo`, `completa_en_periodo`, `dias`, `horas_totales`, `horas_ordinarias`, `extra_dobles`, `extra_triples`, `tope_semanal` y `firma`.

- Las horas extra se calculan por semana conforme a la LFT. Por eso los totales oficiales de horas extra están aquí, no en cada día.
- `firma` tiene los campos `estado`, `respondido_en` y `canal`. Los estados posibles son: `firmada`, `objetada`, `pendiente`, `firmada_con_cambios`, `desactualizada` y `sin_enviar`.
- Si el periodo corta una semana, `completa_en_periodo` es `false`. Sus totales son los de la semana completa.

### `registros[]`

Cada checada, tal como está en la bitácora.

| Campo | Qué es |
|---|---|
| `evento` | Número del evento en la bitácora |
| `trabajador_id` | A quién pertenece |
| `tipo` | `entrada`, `salida_comida`, `regreso_comida` o `salida` |
| `hora_local` | Hora del registro |
| `hora_servidor` | Hora en que lo recibió el servidor |
| `origen` | `kiosco`, `web`, `app`, `papel` (bitácora en papel), `correccion`… |
| `reemplaza_a` | En una corrección, el evento que sustituye (el original no se borra) |
| `lugar` | Lugar declarado, si lo hay |
| `banderas` | Alertas del registro (sin foto, fuera de zona…) |
| `sin_conexion` | `true` si se hizo sin internet y llegó después (desde 1.1) |
| `hora_dispositivo` | Hora que marcaba el dispositivo al registrar, o `null` (desde 1.1) |
| `alterno` | Si se capturó de la bitácora en papel: `motivo`, `hoja_llenada`, `capturado_por`, `dias_atraso`, `autorizado_por` y `evidencia_sha256` (huella de la foto o escaneo de la hoja). Si no, `null` (desde 1.1). En ese caso `origen` es `papel` y `hora_servidor` es cuándo se capturó |
| `huella` | Hash SHA-256 del evento en la cadena |

### `incidencias[]`

Se incluyen también las canceladas.

| Campo | Qué es |
|---|---|
| `evento` | Número del evento |
| `trabajador_id` | A quién pertenece |
| `tipo`, `nombre` | Tipo y su nombre (catálogo abajo) |
| `desde`, `hasta` | Fechas que cubre |
| `nota` | Descripción. Siempre `null` en una incapacidad |
| `tipo_incapacidad` | `enfermedad_general`, `riesgo_trabajo` o `maternidad` |
| `folio` | Folio del certificado de incapacidad |
| `registrado_por`, `registrado_en` | Quién la registró y cuándo |
| `cancelada` | `{ evento, en, por, motivo }`, o `null` si sigue vigente |

De una incapacidad solo se exportan fechas, tipo y folio. Nunca diagnóstico ni padecimiento.

Catálogo de tipos: `falta_injustificada`, `falta_justificada`, `permiso_con_goce`, `permiso_sin_goce`, `vacaciones`, `incapacidad`, `comision` y `falla_tecnica`.

### `cambios[]`

El historial de cambios trae:
- Correcciones de registros del periodo: aprobadas y rechazadas, aunque se hayan decidido después.
- Cancelaciones de incidencias del periodo.
- Retardos justificados del periodo.
- Cambios de datos hechos desde el inicio del periodo hasta que se genera el archivo: altas, cambios, bajas y reactivaciones de trabajadores, y cambios de la empresa, de los centros, del tamaño y del saldo de vacaciones.

| Campo | Qué es |
|---|---|
| `evento` | Número del evento |
| `fecha_hora` | Cuándo se hizo el cambio |
| `trabajador_id` | A quién toca; `null` si es de la empresa |
| `tipo` | `correccion_aprobada`, `correccion_rechazada`, `cambio_empleado`, `alta_empleado`, `baja_empleado`, `cambio_empresa`, `cambio_centro`, `incidencia_cancelada`… |
| `categoria` | En una corrección: `olvido`, `correccion` o `falla_tecnica` |
| `campo` | Qué cambió. En una corrección, el tipo de checada |
| `antes`, `despues` | Valor anterior y nuevo. En una corrección, la hora original (vacía si no existía) y la hora corregida |
| `motivo`, `por`, `comentario` | Por qué, quién lo hizo y el comentario de quien decidió |

Con filtro de centro o de trabajador no se incluyen los cambios de la empresa. Con filtro de centro sí se incluyen los cambios de ese centro.

## CSV

- Los tres CSV van en UTF-8 con BOM, para que Excel muestre bien los acentos.
- Usan comas, cada valor entre comillas y saltos de línea CRLF.
- Un valor que empieza con `=`, `+`, `-`, `@` o tabulador lleva un apóstrofo al frente, para que Excel no lo ejecute como fórmula.

| Archivo | Columnas |
|---|---|
| `jornadas.csv` | `numero, trabajador, curp, puesto, centro, registro_patronal, registro, fecha, inicio, termino, descanso_min, trabajado_min, ordinarias_min, excedente_diario_min, retardo_min, retardo_con_permiso, sin_salida, correcciones, incidencia, dia_descanso, festivo` |
| `incidencias.csv` | `evento, numero, trabajador, curp, tipo, desde, hasta, nota, tipo_incapacidad, folio, registrado_por, registrado_en, estado, cancelada_en, cancelada_por, motivo_cancelacion` |
| `historial_cambios.csv` | `evento, fecha_hora, numero, trabajador, tipo, categoria, campo, antes, despues, motivo, por, comentario` |

## PDF

`registro_jornada.pdf` es la versión legible para imprimir. Lleva:
1. Los datos de la empresa y el periodo.
2. El resultado de la verificación de la bitácora.
3. Un apartado por trabajador con:
   - su tabla de días;
   - los totales y la firma de cada semana;
   - sus incidencias.

## Documento para la autoridad

Es un ZIP con estos archivos:

```
registro_jornada.pdf
registro_jornada.json
jornadas.csv
incidencias.csv
historial_cambios.csv
manifiesto.json
LEEME.txt
```

`manifiesto.json` contiene:
- `formato`: `codiwork-documento-autoridad`;
- `schema_version`, `generado_en`, `empresa`, `filtros`, `motivo`, `generado_por` e `integridad`;
- `archivos`: `{ nombre: { sha256, bytes } }`.

Al generarlo, Codiwork registra en la bitácora una nota `documento_autoridad`. La nota guarda los filtros, el motivo, quién lo generó, la huella de cada archivo y el SHA-256 de `manifiesto.json`. La misma huella va en `LEEME.txt` y en el encabezado `X-Manifiesto-Sha256` de la respuesta.

Para comprobar que nada se modificó:
1. Calcula el SHA-256 de cada archivo y compáralo con el que trae `manifiesto.json`.
2. Calcula el SHA-256 de `manifiesto.json` y compáralo con el que quedó en la bitácora: en el evento que indica `LEEME.txt`, o con «Integridad de la bitácora» en el panel.
