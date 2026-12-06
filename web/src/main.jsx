import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './estilos.css';

// Para abrir Mi checador sin señal (solo en la versión publicada).
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// Android/Chrome avisa una sola vez, al cargar, que se puede instalar: se guarda para el botón "Instalar" de Mi checador.
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__codiworkInstalar = e;
  dispatchEvent(new Event('codiwork-instalable'));
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
