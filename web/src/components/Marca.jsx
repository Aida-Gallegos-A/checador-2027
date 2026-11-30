// Nombre y símbolo de la plataforma. Para cambiar de marca se edita aquí (y en index.html / manifest / icono.svg).
export const NOMBRE_APP = 'Codiwork';

export default function Marca({ grande = false }) {
  return (
    <span className={`marca ${grande ? 'marca-grande' : ''}`}>
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M25.5 9.5A11.5 11.5 0 1 0 25.5 22.5" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
        <path d="M12 16l4 4 9-9" fill="none" stroke="var(--marca-acento, #3dbb8b)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {NOMBRE_APP}
    </span>
  );
}
