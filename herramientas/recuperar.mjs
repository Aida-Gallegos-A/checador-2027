// Comprueba o abre la copia externa con la frase.
//   node recuperar.mjs comprobar <carpeta-de-copias>             revisa que todo se pueda abrir; no escribe nada
//   node recuperar.mjs abrir <carpeta-de-copias> <destino>       deja los archivos descifrados en <destino>
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { abrir, abrirLlave, idDeSobre } from '../server/src/lib/sobre.js';
import { revisarCopia } from '../server/src/lib/copia.js';

const [modo, carpeta, destino] = process.argv.slice(2);
if (!['comprobar', 'abrir'].includes(modo) || !carpeta || (modo === 'abrir' && !destino)) {
  console.log('Uso: node recuperar.mjs comprobar <carpeta>   |   node recuperar.mjs abrir <carpeta> <destino>');
  process.exit(2);
}
if (modo === 'abrir' && existsSync(destino) && (await readdir(destino)).length) { console.error('El destino debe estar vacío.'); process.exit(2); }

/** Pide la frase sin mostrarla (asteriscos). También la acepta por tubería. */
async function pedirFrase() {
  const ent = process.stdin;
  ent.setEncoding('utf8');
  if (!ent.isTTY) {
    let t = '';
    for await (const c of ent) t += c;
    return t.replace(/^﻿/, '').replace(/\r?\n$/, '');
  }
  process.stdout.write('Frase de recuperacion: ');
  ent.setRawMode(true);
  return new Promise((ok) => {
    let t = '';
    const leer = (trozo) => {
      for (const c of trozo) {
        if (c === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (c === '\r' || c === '\n') {
          ent.off('data', leer);
          ent.setRawMode(false);
          ent.pause();
          process.stdout.write('\n');
          return ok(t);
        }
        if (c === '\b' || c === '\u007f') {
          if (t) { t = [...t].slice(0, -1).join(''); process.stdout.write('\b \b'); }
        } else if (c >= ' ') { t += c; process.stdout.write('*'); }
      }
    };
    ent.on('data', leer);
    ent.resume();
  });
}

async function* archivos(dir, rel = '') {
  for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) yield* archivos(dir, r);
    else if (r.endsWith('.cdw')) yield r;
  }
}

const frase = await pedirFrase();
const llaves = new Map();
for (const f of await readdir(path.join(carpeta, 'llaves'))) {
  try { llaves.set(f.replace('.json', ''), await abrirLlave(JSON.parse(await readFile(path.join(carpeta, 'llaves', f), 'utf8')), frase)); } catch { /* otra frase */ }
}
if (!llaves.size) { console.error('La frase no es correcta.'); process.exit(1); }

let bien = 0;
let otraFrase = 0;
const problemas = [];
for await (const f of archivos(carpeta)) {
  const nombre = f.slice(0, -4);
  const sobre = await readFile(path.join(carpeta, f));
  const llave = llaves.get(idDeSobre(sobre));
  if (!llave && idDeSobre(sobre)) { otraFrase += 1; continue; }
  try {
    const b = abrir(llave, nombre, sobre);
    if (/datos-.*\.gz$/.test(nombre) && !revisarCopia(JSON.parse(gunzipSync(b)).tablas).integra) throw new Error(`${nombre}: la cadena no está íntegra`);
    if (modo === 'abrir') { const d = path.join(destino, ...nombre.split('/')); await mkdir(path.dirname(d), { recursive: true }); await writeFile(d, b); }
    bien += 1;
  } catch (e) { problemas.push(e.message); }
}
console.log(`${bien} archivos correctos${otraFrase ? `, ${otraFrase} cifrados con otra frase` : ''}${problemas.length ? `, ${problemas.length} con problemas:` : '.'}`);
for (const p of problemas) console.error(`  ${p}`);
if (modo === 'abrir') console.log(`Descifrado en ${destino}. Contiene claves y datos personales: bórralo al terminar.`);
process.exitCode = problemas.length || !bien ? 1 : 0;
