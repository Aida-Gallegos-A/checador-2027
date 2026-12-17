// Datos de la empresa que aparecen en el aviso de privacidad, el convenio y el expediente.
import { useEffect, useState } from 'react';
import { rh } from '../api.js';
import DatosFiscales from '../components/DatosFiscales.jsx';
import TamanoStps from '../components/TamanoStps.jsx';

const PLANES = { esencial: 'Plan Esencial', negocio: 'Plan Negocio', empresa: 'Plan Empresa', corporativo: 'Plan Corporativo' };

export default function Empresa({ onCambio, onAviso }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [listo, setListo] = useState(false);

  const [tamano, setTamano] = useState(null);
  useEffect(() => { rh.empresa().then(setD).catch((e) => setError(e.message)); rh.tamano().then(setTamano).catch(() => {}); }, []);

  async function guardar(e) {
    e.preventDefault();
    setOcupado(true); setError(null); setListo(false);
    try {
      const guardada = await rh.guardarEmpresa({
        nombre: d.nombre, rfc: d.rfc ?? '', registro_patronal: d.registro_patronal ?? '', regimen_fiscal: d.regimen_fiscal ?? '', codigo_postal: d.codigo_postal ?? '',
        regimen_capital: d.regimen_capital ?? '', correo_facturacion: d.correo_facturacion ?? '', domicilio: d.domicilio ?? '', correo_privacidad: d.correo_privacidad ?? '',
        tolerancia_retardo_min: Number(d.tolerancia_retardo_min), firma_en_tablet: d.firma_en_tablet ?? 'salida',
        dias_aclaracion: Number(d.dias_aclaracion ?? 15),
      });
      setD({ ...d, ...guardada });
      onCambio();
      setListo(true);
      onAviso('Datos de la empresa guardados. Los convenios que se envíen desde ahora los incluyen; los ya firmados conservan su texto original.');
    } catch (err) { setError(err.message); }
    setOcupado(false);
  }

  if (!d) return <p>{error ?? 'Cargando…'}</p>;
  const set = (k) => (e) => { setListo(false); setD({ ...d, [k]: e.target.value }); };
  const prueba = d.prueba_hasta ? new Date(d.prueba_hasta).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : null;
  return (
    <>
    {tamano && (
      <section className="tarjeta tarjeta-form">
        <h2>Tu obligación ante la STPS</h2>
        <TamanoStps t={tamano} />
        <p className="tenue">Si tu plantilla real es mayor que la registrada aquí, o crees que la categoría no es correcta, escríbenos y la ajustamos.</p>
      </section>
    )}
    {d.cupo && (
      <section className="tarjeta tarjeta-form">
        <h2>Tu plan</h2>
        <p><strong>{PLANES[d.plan] ?? d.plan}</strong> · {d.cupo.activos} de {d.cupo.limite} empleados activos
          {prueba && <span className="tenue"> · prueba gratis hasta el {prueba}</span>}</p>
        {d.cupo.libres === 0 && <p className="texto-alerta">Llegaste al límite de tu plan. Para dar de alta a más personas, escríbenos y lo ampliamos.</p>}
      </section>
    )}
    <section className="tarjeta tarjeta-form">
      <h2>Datos de la empresa</h2>
      <p className="tenue">Aparecen en el convenio, el aviso de privacidad y el expediente para inspección. Cada cambio queda en la bitácora.</p>
      <form className="formulario" onSubmit={guardar}>
        <label>Razón social (como en tu Constancia de Situación Fiscal)<input required value={d.nombre ?? ''} onChange={set('nombre')} /></label>
        <DatosFiscales f={{ rfc: d.rfc ?? '', regimen_fiscal: d.regimen_fiscal ?? '', codigo_postal: d.codigo_postal ?? '', regimen_capital: d.regimen_capital ?? '', correo_facturacion: d.correo_facturacion ?? '', domicilio: d.domicilio ?? '', nombre: d.nombre ?? '' }}
          setF={(x) => { setListo(false); setD({ ...d, ...x }); }} conDomicilio={false} obligatorio={false} />
        <label>Registro patronal IMSS
          <input className="mono" value={d.registro_patronal ?? ''} maxLength={14} spellCheck={false} autoCapitalize="characters"
            onChange={(e) => { setListo(false); setD({ ...d, registro_patronal: e.target.value.toUpperCase() }); }} placeholder="Y5412345109" />
          <small className="tenue">11 caracteres. La STPS pide el RFC o el registro patronal en el registro de jornada. Si tienes varios registros patronales, captura el de cada centro de trabajo en «Usuarios y kioscos».</small>
        </label>
        <label>Domicilio fiscal (también va en el aviso de privacidad)<textarea rows={2} value={d.domicilio ?? ''} onChange={set('domicilio')} placeholder="Calle, número, colonia, alcaldía o municipio, C.P., estado" /></label>
        <label>Correo para derechos ARCO<input type="email" value={d.correo_privacidad ?? ''} onChange={set('correo_privacidad')} placeholder="privacidad@empresa.mx" /></label>
        <label>Tolerancia de retardo (minutos)
          <input type="number" min={0} max={120} required value={d.tolerancia_retardo_min ?? 15} onChange={set('tolerancia_retardo_min')} />
          <small className="tenue">Llegar dentro de este margen después de la hora de entrada no cuenta como retardo. Pasándolo, el retardo se cuenta desde la hora de entrada.</small>
        </label>
        <label>Días para que el trabajador pida aclaraciones
          <input type="number" min={15} max={60} required value={d.dias_aclaracion ?? 15} onChange={set('dias_aclaracion')} />
          <small className="tenue">Los lineamientos de la STPS piden al menos 15 días: puedes dar más (hasta 60), nunca menos. Es lo que el trabajador ve en «Mis registros» de la tablet y de Mi checador.</small>
        </label>
        <label>En la tablet, avisar lo que falta por firmar
          <select value={d.firma_en_tablet ?? 'salida'} onChange={set('firma_en_tablet')}>
            <option value="salida">Al registrar la salida</option>
            <option value="entrada">Al registrar la entrada</option>
            <option value="ambos">En la entrada y en la salida</option>
          </select>
          <small className="tenue">El registro siempre se guarda primero. El trabajador elige «Revisar y firmar» o «Más tarde»; si pospone, se le vuelve a mostrar en el siguiente registro.</small>
        </label>
        {error && <p className="error">{error}</p>}
        <div className="acciones">
          <button className="boton" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar'}</button>
          {listo && <span className="texto-ok" role="status">✓ Guardado</span>}
        </div>
      </form>
    </section>
    </>
  );
}
