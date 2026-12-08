// Escáner de Mi checador: el QR que muestra RH (librería qrcode) se lee con jsQR y de ahí sale el token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import jsQR from 'jsqr';

// tokenDeQr vive en un .jsx; se copia la expresión para no necesitar React aquí.
const { readFileSync } = await import('node:fs');
const fuente = readFileSync(new URL('../../web/src/components/EscanearQr.jsx', import.meta.url), 'utf8');
const cuerpo = /export function tokenDeQr\(texto\) \{([\s\S]*?)\n\}/.exec(fuente)[1];
const tokenDeQr = new Function('texto', cuerpo);

function imagenDe(texto, escala = 6, margen = 4) {
  const { modules } = QRCode.create(texto, { errorCorrectionLevel: 'M' });
  const lado = (modules.size + margen * 2) * escala;
  const datos = new Uint8ClampedArray(lado * lado * 4).fill(255);
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (!modules.get(y, x)) continue;
      for (let dy = 0; dy < escala; dy++) {
        for (let dx = 0; dx < escala; dx++) {
          const i = (((y + margen) * escala + dy) * lado + (x + margen) * escala + dx) * 4;
          datos[i] = datos[i + 1] = datos[i + 2] = 0;
        }
      }
    }
  }
  return { datos, lado };
}

test('el QR de vinculación se lee y da el token', () => {
  const token = 'Ab3_dE-fGh1JkLmNoPqRsTuV';
  const { datos, lado } = imagenDe(`https://codiwork.mx/v/${token}`);
  const qr = jsQR(datos, lado, lado, { inversionAttempts: 'dontInvert' });
  assert.equal(qr.data, `https://codiwork.mx/v/${token}`);
  assert.equal(tokenDeQr(qr.data), token);
});

test('token desde las dos formas del enlace; otros QR no sirven', () => {
  assert.equal(tokenDeQr('https://x.mx/v/Ab3_dE-fGh1JkLmNoPqRsTuV'), 'Ab3_dE-fGh1JkLmNoPqRsTuV');
  assert.equal(tokenDeQr('https://x.mx/#/mi?vincular=Ab3_dE-fGh1JkLmNoPqRsTuV'), 'Ab3_dE-fGh1JkLmNoPqRsTuV');
  assert.equal(tokenDeQr('https://otra-cosa.com/menu'), null);
  assert.equal(tokenDeQr('https://x.mx/v/corto'), null);
});
