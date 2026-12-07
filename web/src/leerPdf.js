// Abre un PDF en el navegador y devuelve su texto. pdf.js se carga solo cuando se usa.
// El archivo no sale del equipo: se lee aquí y al servidor solo van los datos que se capturan.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export async function textoDePdf(archivo) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await archivo.arrayBuffer()) }).promise;
  const partes = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 5); n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    partes.push(items.map((i) => i.str + (i.hasEOL ? '\n' : ' ')).join(''));
  }
  return partes.join('\n');
}
