// Aviso para RH: datos que piden los lineamientos de la STPS y aún faltan (CURP y puesto de cada trabajador activo,
// RFC o registro patronal de la empresa). Se completan aquí mismo; cada cambio queda en la bitácora.
// Es solo un aviso: nadie deja de registrar su jornada mientras tanto.
import { useEffect, useState } from 'react';
import { rh } from '../api.js';

export default function DatosObligatorios({ version = 0, onCambio, onIrAEmpresa }) {
  const [d, setD] = useState(null);
  const [abierto, setAbierto] = useState(false);
  const [valores, setValores] = useState({}); // id → { curp, puesto }
  const [errores, setErrores] = useState({});
  const [guardando, setGuardando] = useState(null);

  const cargar = () => rh.datosObligatorios().then(setD).catch(() => setD(null));
  useEffect(() => { cargar(); }, [version]);

  if (!d || (d.empleados.length === 0 && !d.empresa.falta_rfc_o_registro)) return null;

  async function guardar(e, emp) {
    e.preventDefault();
    const v = valores[emp.id] ?? {};
    const cuerpo = {};
    if (emp.falta.includes('curp') && v.curp) cuerpo.curp = v.curp;
    if (emp.falta.includes('puesto') && v.puesto) cuerpo.puesto = v.puesto;
    if (!Object.keys(cuerpo).length) return;
    setGuardando(emp.id);
    setErrores({ ...errores, [emp.id]: null });
    try {
      await rh.editarEmpleado(emp.id, cuerpo);
      await cargar();
      onCambio?.();
    } catch (err) { setErrores({ ...errores, [emp.id]: err.message }); }
    setGuardando(null);
  }

  const n = d.empleados.length;
  const cambiar = (id, k) => (e) => setValores({ ...valores, [id]: { ...valores[id], [k]: k === 'curp' ? e.target.value.toUpperCase().replace(/\s/g, '') : e.target.value } });

  return (
    <section className="tarjeta datos-obligatorios" aria-label="Datos que pide la STPS">
      <div className="acciones acciones-entre">
        <div>
          <h2>Datos que pide la STPS</h2>
          <p className="tenue">Los lineamientos del registro electrónico de jornada piden la CURP y el puesto de cada trabajador, y el RFC o el registro patronal de la empresa. Mientras los completas, todos siguen registrando normalmente.</p>
          {d.empresa.falta_rfc_o_registro && (
            <p className="texto-alerta">A la empresa le falta el RFC o el registro patronal IMSS.{' '}
              {onIrAEmpresa && <button className="enlace" onClick={onIrAEmpresa}>Capturarlo en Empresa</button>}</p>
          )}
          {n > 0 && <p><strong>{n} de {d.activos}</strong> {n === 1 ? 'trabajador activo no tiene' : 'trabajadores activos no tienen'} CURP o puesto.</p>}
        </div>
        {n > 0 && <button className="boton" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>{abierto ? 'Ocultar lista' : 'Completar ahora'}</button>}
      </div>
      {abierto && n > 0 && (
        <ul className="faltantes">
          {d.empleados.map((e) => (
            <li key={e.id}>
              <form className="faltante" onSubmit={(ev) => guardar(ev, e)}>
                <span className="faltante-nombre"><strong>{e.nombre}</strong><br /><span className="tenue">No. {e.numero}</span></span>
                {e.falta.includes('curp')
                  ? <label>CURP<input className="mono" required maxLength={18} spellCheck={false} autoCapitalize="characters" value={valores[e.id]?.curp ?? ''} onChange={cambiar(e.id, 'curp')} placeholder="18 caracteres" /></label>
                  : <span className="tenue mono">{e.curp}</span>}
                {e.falta.includes('puesto')
                  ? <label>Puesto<input required value={valores[e.id]?.puesto ?? ''} onChange={cambiar(e.id, 'puesto')} placeholder="Guardia, chofer…" /></label>
                  : <span className="tenue">{e.puesto}</span>}
                <button className="boton-secundario" disabled={guardando === e.id}>{guardando === e.id ? 'Guardando…' : 'Guardar'}</button>
                {errores[e.id] && <p className="error faltante-error">{errores[e.id]}</p>}
              </form>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
