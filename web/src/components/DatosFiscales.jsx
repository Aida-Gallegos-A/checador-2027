// Datos para facturar (CFDI 4.0): se llenan solos con la Constancia de Situación Fiscal o se capturan a mano.
import { useRef, useState } from 'react';
import { leerTextoCsf, REGIMENES } from '../csf.js';

export const FISCALES_VACIOS = { rfc: '', nombre: '', regimen_capital: '', regimen_fiscal: '', codigo_postal: '', domicilio: '', correo_facturacion: '' };

/**
 * f: objeto del formulario con los campos de FISCALES_VACIOS. setF(nuevo).
 * obligatorio: RFC, régimen y C.P. no pueden quedar vacíos (alta y facturación en la plataforma).
 * conDomicilio: muestra el domicilio fiscal (la pantalla de Empresa ya lo tiene en su propio campo).
 */
export default function DatosFiscales({ f, setF, conDomicilio = true, obligatorio = true }) {
  const archivo = useRef(null);
  const [leyendo, setLeyendo] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [error, setError] = useState(null);
  const set = (k, mayus) => (e) => setF({ ...f, [k]: mayus ? e.target.value.toUpperCase() : e.target.value });

  async function leer(e) {
    const pdf = e.target.files?.[0];
    e.target.value = '';
    if (!pdf) return;
    setLeyendo(true); setError(null); setAviso(null);
    try {
      const { textoDePdf } = await import('../leerPdf.js');
      const d = leerTextoCsf(await textoDePdf(pdf));
      if (!d) throw new Error('No reconocí una Constancia de Situación Fiscal en ese PDF. Si es una foto o un escaneo, captura los datos a mano.');
      setF({
        ...f,
        rfc: d.rfc,
        nombre: d.nombre ?? f.nombre,
        regimen_capital: d.regimen_capital ?? '',
        regimen_fiscal: d.regimenes[0] ?? f.regimen_fiscal,
        codigo_postal: d.codigo_postal ?? f.codigo_postal,
        domicilio: d.domicilio ?? f.domicilio,
        csf_id_cif: d.id_cif,
      });
      const notas = ['Datos tomados de la constancia. Revísalos antes de guardar.'];
      if (d.regimenes.length > 1) notas.push(`Tiene ${d.regimenes.length} regímenes (${d.regimenes.join(', ')}): elige con cuál recibirá la factura.`);
      if (!d.regimenes.length) notas.push('No encontré el régimen fiscal: elígelo en la lista.');
      if (d.estatus && d.estatus !== 'ACTIVO') notas.push(`Ojo: en el padrón del SAT aparece como ${d.estatus}.`);
      setAviso(notas.join(' '));
    } catch (err) { setError(err.message.startsWith('No reconocí') ? err.message : `No pude leer el PDF (${err.message}). Captura los datos a mano.`); }
    setLeyendo(false);
  }

  return (
    <fieldset className="datos-fiscales">
      <legend>Datos para facturar</legend>
      <div className="acciones">
        <button type="button" className="boton-secundario" disabled={leyendo} onClick={() => archivo.current?.click()}>
          {leyendo ? 'Leyendo constancia…' : 'Llenar con la Constancia de Situación Fiscal (PDF)'}
        </button>
        <input ref={archivo} type="file" accept="application/pdf,.pdf" hidden onChange={leer} />
      </div>
      <small className="tenue">El PDF se lee en este equipo y no se guarda: solo se guardan los datos de abajo.</small>
      {!obligatorio && !(f.rfc && f.regimen_fiscal && f.codigo_postal) && <p className="texto-alerta">Faltan datos para poder facturarte: lo más rápido es subir tu constancia.</p>}
      {(() => { const cp = f.domicilio?.match(/C.?s?P.?s*(d{5})/i)?.[1]; return cp && f.codigo_postal && cp !== f.codigo_postal
        && <p className="texto-alerta">El código postal ({f.codigo_postal}) no coincide con el del domicilio fiscal ({cp}). Para facturar vale el de la constancia: corrige el que esté mal.</p>; })()}
      {aviso && <p className="texto-alerta">{aviso}</p>}
      {error && <p className="error">{error}</p>}
      <div className="dos-columnas">
        <label>RFC<input required={obligatorio} value={f.rfc} onChange={set('rfc', true)} placeholder="ABC200101XY1" minLength={12} maxLength={13} title="12 caracteres (persona moral) o 13 (persona física)" /></label>
        <label>Código postal fiscal<input required={obligatorio} value={f.codigo_postal} onChange={set('codigo_postal')} inputMode="numeric" pattern="[0-9]{5}" maxLength={5} placeholder="06600" /></label>
        <label>Régimen fiscal
          <select required={obligatorio} value={f.regimen_fiscal} onChange={set('regimen_fiscal')}>
            <option value="">Elige…</option>
            {REGIMENES.map((r) => <option key={r.clave} value={r.clave}>{r.clave} · {r.nombre}</option>)}
          </select>
        </label>
        <label>Régimen de capital <small className="tenue">(personas morales)</small><input value={f.regimen_capital} onChange={set('regimen_capital', true)} placeholder="SOCIEDAD ANONIMA DE CAPITAL VARIABLE" /></label>
        <label>Correo para enviar las facturas<input type="email" value={f.correo_facturacion} onChange={set('correo_facturacion')} placeholder="facturas@empresa.mx" /></label>
      </div>
      {conDomicilio && <label>Domicilio fiscal<textarea rows={2} value={f.domicilio} onChange={set('domicilio')} placeholder="Calle, número, colonia, alcaldía o municipio, estado, C.P." /></label>}
    </fieldset>
  );
}
