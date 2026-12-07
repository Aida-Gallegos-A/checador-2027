// Documentos que el trabajador firma al alta: convenio de registro electrónico, aviso de privacidad
// y política de jornada y desconexión. Son MODELOS: deben revisarse con un abogado laboralista.
// El texto exacto que se envía queda guardado en la bitácora con su hash, así siempre se puede
// demostrar qué firmó cada persona aunque la plantilla cambie después.
import { nombreLegal } from '../lib/fiscal.js';

export const VERSION_DOCUMENTOS = '2026-12-v5';
// v3 cambia el nombre del sistema, v4 completa el aviso y v5 marca lo que cambia con la firma en tablet (pendiente de abogado);
// no piden datos nuevos: la firma de campo v2 sigue vigente.
export const VERSIONES_CAMPO_VIGENTES = ['2026-11-v2', '2026-11-v3', '2026-12-v4', '2026-12-v5'];

const EVIDENCIA = {
  presencial:
    'en la tablet (kiosco) ubicada en el centro de trabajo, tecleando un PIN personal. Al registrar, la tablet toma automáticamente '
    + 'una fotografía del rostro para acreditar quién realizó el registro. El sistema detecta si hay un rostro en la imagen, pero no '
    + 'identifica a la persona ni genera plantillas biométricas',
  campo:
    'desde "Mi checador" en el teléfono celular vinculado por EL TRABAJADOR, o en la tablet (kiosco) cuando así se '
    + 'indique. Al registrar su entrada o salida desde el celular se toma una fotografía (selfie) y la ubicación GPS ÚNICAMENTE en ese momento; '
    + 'en las visitas y los puntos de rondín que registre se toma solo la ubicación. Si sale a comer y regresa registrando desde el celular, NO se toman fotografía ni '
    + 'ubicación. La tablet toma una fotografía en cada registro y no toma ubicación. La aplicación NO rastrea la ubicación durante la jornada ni fuera de ella',
  home_office:
    'desde la página web o la aplicación, con las acciones "Iniciar", "Pausa" y "Terminar". Se guarda la dirección IP y el tipo de '
    + 'dispositivo. NO se registra la ubicación exacta del domicilio, ni se monitorea la pantalla, el teclado o la cámara',
  hibrido:
    'de la siguiente forma, según dónde labore cada día, sin que existan días fijos para cada esquema: (a) cuando labore en el centro '
    + 'de trabajo, en la tablet (kiosco) con su PIN personal, que toma automáticamente una fotografía del rostro sin identificar a la persona '
    + 'ni generar datos biométricos; (b) cuando labore fuera del centro de trabajo, desde "Mi checador" en su celular o computadora vinculados, '
    + 'con las acciones "Iniciar", "Pausa" y "Terminar", indicando si trabaja desde su domicilio o desde otro lugar. En este caso se guarda la '
    + 'dirección IP y el tipo de dispositivo; NO se registra la ubicación exacta del domicilio ni se monitorea la pantalla, el teclado o la cámara. '
    + 'Un mismo día puede iniciarse en un lugar y terminarse en otro',
};

const DATOS_POR_MODALIDAD = {
  presencial: 'fotografía del rostro tomada al momento de registrar',
  campo: 'fotografía (selfie) al registrar entrada y salida desde el celular; fotografía en cada registro desde la tablet; ubicación GPS solo al registrar desde el celular su entrada, salida, visitas y puntos de rondín (nunca en las pausas para comer); dirección IP; identificador del teléfono vinculado',
  home_office: 'dirección IP y tipo de dispositivo al momento de registrar (sin ubicación exacta del domicilio)',
  hibrido: 'fotografía del rostro al registrar en el centro de trabajo; al registrar fuera de él, dirección IP, tipo de dispositivo y el lugar declarado (domicilio u otro), sin ubicación exacta',
};

const MODALIDAD_TEXTO = { presencial: 'presencial', campo: 'de campo', home_office: 'teletrabajo (home office)', hibrido: 'híbrida (parte en el centro de trabajo y parte a distancia)' };

/** Solo el aviso de privacidad de la empresa, para consultarlo antes de registrar. */
export function avisoPrivacidad(empresa, modalidad) {
  return documentosPara(empresa, { nombre: '', numero: '', modalidad }).find((d) => d.clave === 'aviso_privacidad').texto;
}

export function documentosPara(empresa, empleado) {
  const patron = nombreLegal(empresa);
  const rfc = empresa.rfc ? `, con RFC ${empresa.rfc}` : '';
  const domicilio = empresa.domicilio ?? '[domicilio de la empresa pendiente de capturar]';
  const correo = empresa.correo_privacidad ?? '[correo de privacidad pendiente de capturar]';
  const trab = empleado.nombre;
  const mod = empleado.modalidad;

  const convenio = [
    `CONVENIO PARA EL USO DEL REGISTRO ELECTRÓNICO DE JORNADA`,
    `Que celebran ${patron}${rfc} (en adelante, "LA EMPRESA") y ${trab}, número de empleado ${empleado.numero} (en adelante, "EL TRABAJADOR"), conforme al artículo 132, fracción XXXIV, de la Ley Federal del Trabajo.`,
    `PRIMERA. Objeto. Las partes acuerdan que la hora de inicio y de término de la jornada, así como las pausas para tomar alimentos, se registrarán por medios electrónicos en el sistema Codiwork, y que dicho registro será el medio para acreditar la jornada efectivamente laborada.`,
    `SEGUNDA. Forma de registro. EL TRABAJADOR, en modalidad ${MODALIDAD_TEXTO[mod]}, registrará su entrada, salida a comer, regreso y salida ${EVIDENCIA[mod]}.`,
    `TERCERA. Hora del registro. La hora de cada registro es la del servidor del sistema y no la del dispositivo, de modo que no puede ser modificada por ninguna de las partes.${mod === 'campo' ? ' Cuando no haya señal, el registro se guarda en el teléfono y se envía después: su hora será la del teléfono, ajustada con su diferencia respecto al servidor al enviarse, y quedará señalado como "sin conexión" junto con la hora en que se recibió.' : ''}`,
    `CUARTA. Inalterabilidad. Los registros no se borran ni se editan. Si EL TRABAJADOR olvida registrar o considera que un registro es incorrecto, podrá solicitar una corrección indicando el motivo; la corrección se agrega al historial con quién la pidió, quién la autorizó y cuándo, y el registro original se conserva.`,
    `QUINTA. Confirmación semanal. [TEXTO LEGAL PENDIENTE – ABOGADO: dónde recibe y cómo confirma el resumen semanal (tablet con PIN y fotografía; enlace con NIP; aplicación)] Cada semana EL TRABAJADOR podrá revisar el resumen de sus horas ordinarias y extraordinarias, día por día, y confirmarlo o manifestar su inconformidad; en este último caso LA EMPRESA revisará el registro y le enviará un resumen corregido. La confirmación no impide a EL TRABAJADOR ejercer los derechos que la ley le otorga.`,
    `SEXTA. Tiempo extraordinario. El tiempo extraordinario solo se laborará cuando LA EMPRESA lo autorice, se registrará en el sistema y se pagará conforme a la Ley Federal del Trabajo. Si EL TRABAJADOR continúa laborando después de cumplir su jornada, el sistema lo registrará como tiempo extraordinario.`,
    ...(mod === 'hibrido' ? [`SEXTA BIS. Proporción de trabajo a distancia. El sistema calcula qué parte de la jornada se labora fuera del centro de trabajo. Si en un periodo supera el cuarenta por ciento, LA EMPRESA aplicará al TRABAJADOR las obligaciones de teletrabajo de los artículos 330-A a 330-K de la Ley Federal del Trabajo y de la NOM-037-STPS-2023, y se lo notificará.`] : []),
    `SÉPTIMA. Acceso. EL TRABAJADOR podrá consultar en cualquier momento su historial de registros y solicitar una copia.`,
    `OCTAVA. Conservación. Los registros se conservarán durante la relación de trabajo y, al menos, un año después de su terminación, y se pondrán a disposición de la autoridad laboral cuando lo requiera.`,
    `NOVENA. Firma electrónica. [TEXTO LEGAL PENDIENTE – ABOGADO: forma de firma (tablet con PIN personal y fotografía; enlace con NIP de firma) y su valor como manifestación de voluntad]`,
  ].join('\n\n');

  const aviso = [
    `AVISO DE PRIVACIDAD INTEGRAL PARA EL REGISTRO DE JORNADA`,
    `Responsable. ${patron}${rfc}, con domicilio en ${domicilio}, es responsable del tratamiento de los datos personales que se describen a continuación, conforme a la Ley Federal de Protección de Datos Personales en Posesión de los Particulares.`,
    `Datos que se tratan. Nombre, número de empleado, puesto, teléfono celular, horas de entrada, salida y pausas, y ${DATOS_POR_MODALIDAD[mod]}.`,
    `Datos que NO se tratan. No se realiza reconocimiento facial ni se generan datos biométricos. No se rastrea la ubicación fuera del momento de registrar. No se monitorean pantallas, teclados ni conversaciones.`,
    `Datos sensibles. No se solicitan datos personales sensibles. Al escribir un motivo de corrección u objeción, evite incluir información de salud u otra de ese tipo.`,
    `Finalidades necesarias. (1) Llevar el registro electrónico de la jornada (art. 132, fr. XXXIV, LFT); (2) calcular horas ordinarias y extraordinarias para el pago de salarios; (3) acreditar la jornada ante la autoridad o en un procedimiento; (4) [TEXTO LEGAL PENDIENTE – ABOGADO: medios para hacerle llegar convenios, resúmenes y recordatorios (tablet, notificaciones de la aplicación, enlace)]; (5) proteger el sistema y atender correcciones.`,
    `Datos que se tratan con su consentimiento. ${mod === 'home_office' ? 'Para esta modalidad no se recaban fotografía ni ubicación. Si cambia de modalidad se le informará antes.' : `La fotografía${mod === 'campo' ? ' y la ubicación se usan' : ' se usa'} para corroborar el registro. Puede retirar su consentimiento en cualquier momento, sin efectos retroactivos, escribiendo a ${correo}; LA EMPRESA lo indicará en el sistema y, a partir de entonces, se registrará su hora sin ${mod === 'campo' ? 'fotografía ni ubicación' : 'fotografía'}. Retirarlo no dará lugar a represalias.`} No se usan sus datos para publicidad.`,
    `Encargado y transferencias. El sistema Codiwork, operado por PRAGASSI CONSULTORIA EN RECURSOS HUMANOS Y CAPACITACION EMPRESARIAL S.C., trata los datos por cuenta de LA EMPRESA, con proveedores de alojamiento y mensajería que pueden operar fuera de México y no pueden usarlos para fines propios. Los datos podrán entregarse a la autoridad laboral o jurisdiccional en los casos que la ley permite. No se realizan otras transferencias que requieran su consentimiento.`,
    `Cómo limitar el uso. Escriba a ${correo} indicando qué uso o divulgación desea limitar. No procede cuando el dato sea necesario para cumplir una obligación legal.`,
    `Derechos ARCO. Usted o su representante pueden solicitar gratis el acceso, rectificación, cancelación u oposición en ${correo}, con: nombre y medio para recibir respuesta; documentos que acrediten su identidad o la representación; el derecho y los datos de que se trata, y lo que ayude a localizarlos. Para rectificar, agregue el cambio y su sustento. LA EMPRESA responderá en un máximo de 20 días y, si procede, lo hará efectivo dentro de los 15 días siguientes; cada plazo puede ampliarse una vez si se justifica. Solo podrían cobrarse costos de reproducción, copias o envío. Puede acudir a la Secretaría Anticorrupción y Buen Gobierno si considera que no se respetó su derecho.`,
    `Conservación. Durante la relación laboral y un año después de su terminación, salvo que una disposición legal o un procedimiento en curso exija más tiempo; después se bloquean, en su caso, y se suprimen.`,
    `Cambios. Se publicarán en este aviso, disponible en la tablet y en Mi checador, y los cambios importantes se comunicarán [TEXTO LEGAL PENDIENTE – ABOGADO: medio de comunicación].`,
  ].join('\n\n');

  const politica = [
    `POLÍTICA DE JORNADA, TIEMPO EXTRA Y DESCONEXIÓN`,
    `1. Jornada. La jornada de EL TRABAJADOR es ${empleado.tipo_jornada ?? 'diurna'}, con el horario pactado en su contrato, y respeta el máximo semanal vigente cada año conforme a la reforma a la Ley Federal del Trabajo (46 horas en 2027, 44 en 2028, 42 en 2029 y 40 en 2030), sin reducción de salario.`,
    `2. Registro completo. Debe registrarse todo el tiempo laborado, incluido el que se trabaje fuera del horario a solicitud de un superior.`,
    `3. Tiempo extra autorizado. Ningún superior puede pedir trabajo fuera de la jornada sin registrarlo como tiempo extraordinario. El sistema avisa al supervisor antes de rebasar los límites legales.`,
    `4. Desconexión. Al terminar su jornada, EL TRABAJADOR no está obligado a responder llamadas, mensajes o correos de trabajo, salvo emergencias o tiempo extraordinario autorizado y registrado.${mod === 'home_office' || mod === 'hibrido' ? ' Esta política forma parte de las obligaciones de la NOM-037-STPS-2023 sobre teletrabajo.' : ''}`,
    `5. Inconformidades. Si EL TRABAJADOR considera que su resumen semanal no refleja lo que trabajó, debe indicarlo al responder el resumen. Ninguna inconformidad dará lugar a represalias.`,
  ].join('\n\n');

  return [
    { clave: 'convenio_registro', titulo: 'Convenio de registro electrónico de jornada', version: VERSION_DOCUMENTOS, texto: convenio },
    { clave: 'aviso_privacidad', titulo: 'Aviso de privacidad', version: VERSION_DOCUMENTOS, texto: aviso },
    { clave: 'politica_jornada', titulo: 'Política de jornada y desconexión', version: VERSION_DOCUMENTOS, texto: politica },
  ];
}
