// Export dei documenti selezionati in ultima revisione: archivio zip o binder PDF.
// I file vengono solo letti dal server; il risultato viene scaricato dall'utente.
import JSZip from 'jszip';
import { PDFDocument, PDFHexString, PDFName, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFRef } from 'pdf-lib';
import * as XLSX from 'xlsx';
import type { FileRef, Voce } from './model';
import { compareRev } from './naming';

export type TipiFile = 'pdf' | 'tutti';

export interface ExportRow { voce: Voce; rev: string; data: string; files: FileRef[] }
export interface ExportPlan { righe: ExportRow[]; /** voci senza file (nell'ultima revisione) del tipo richiesto */ senzaFile: Voce[] }

/** Leggi un file registrato (dal server). */
export type Reader = (f: FileRef) => Promise<ArrayBuffer>;
export type Progress = (fatto: number, totale: number, nome: string) => void;

/** Ultima revisione di ogni voce con i suoi file correnti (un documento può avere più file, es. _1 e _2). */
export function planExport(voci: Voce[], tipi: TipiFile): ExportPlan {
  const righe: ExportRow[] = [];
  const senzaFile: Voce[] = [];
  for (const v of voci) {
    const revs = [...v.revisioni].sort((a, b) => compareRev(a.rev, b.rev));
    const r = revs[revs.length - 1];
    const files = (r?.filesCorrenti ?? []).filter(f => tipi === 'tutti' || f.ext === 'pdf')
      .sort((a, b) => Number(b.ext === 'pdf') - Number(a.ext === 'pdf') || a.name.localeCompare(b.name, 'it', { numeric: true }));
    if (!r || !files.length) senzaFile.push(v);
    else righe.push({ voce: v, rev: r.rev, data: r.data, files });
  }
  return { righe, senzaFile };
}

function elencoXlsx(plan: ExportPlan, titolo: string): ArrayBuffer {
  const rows = plan.righe.flatMap(r => r.files.map(f => [r.voce.codice, r.rev, r.data ? r.data.split('-').reverse().join('/') : '', r.voce.titolo, f.name, f.path]));
  const ws = XLSX.utils.aoa_to_sheet([[titolo], [], ['Codice', 'Rev', 'Data rev', 'Titolo', 'File', 'Percorso sul server'], ...rows]);
  ws['!cols'] = [16, 6, 11, 50, 34, 80].map(w => ({ wch: w }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Elenco');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

/** Nome sicuro per una voce dello zip: niente separatori, "..", caratteri vietati su Windows. */
export function zipSafe(s: string): string {
  const t = s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\.{2,}/g, '_').replace(/^\./, '_').trim();
  return t || '_';
}

/** Zip con i file dell'ultima revisione, più un elenco Excel. Nomi duplicati resi univoci. */
export async function buildZip(plan: ExportPlan, read: Reader, opts: { titolo: string; cartellePerDocumento: boolean }, progress?: Progress): Promise<{ blob: Blob; errori: string[] }> {
  const zip = new JSZip();
  const usati = new Set<string>();
  const errori: string[] = [];
  const tot = plan.righe.reduce((n, r) => n + r.files.length, 0);
  let fatto = 0;
  for (const r of plan.righe) {
    for (const f of r.files) {
      progress?.(fatto++, tot, f.name);
      let nome = opts.cartellePerDocumento ? `${zipSafe(`${r.voce.codice}_${r.rev}`)}/${zipSafe(f.name)}` : zipSafe(f.name);
      for (let i = 2; usati.has(nome.toLowerCase()); i++) nome = nome.replace(/(\.[^.]*)?$/, m => `_${i}${m}`);
      usati.add(nome.toLowerCase());
      try { zip.file(nome, await read(f), { date: new Date(f.mtime) }); }
      catch (e) { errori.push(`${f.path}: ${(e as Error).message}`); }
    }
  }
  zip.file('Elenco documenti.xlsx', elencoXlsx(plan, opts.titolo));
  progress?.(tot, tot, 'compressione…');
  // PDF e DWG sono già compressi: compressione leggera per non rallentare
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 1 } });
  return { blob, errori };
}

/* ------------------------------------------------------------------ binder */

/** Il font standard copre solo WinAnsi: i caratteri fuori set diventano "?". */
function winAnsi(s: string): string {
  return s.replace(/[^\x20-\x7E -ÿ–—‘’“”•…€]/g, '?');
}

function fit(text: string, font: PDFFont, size: number, width: number): string {
  let t = winAnsi(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(t + '…', size) > width) t = t.slice(0, -1);
  return t + '…';
}

/** Segnalibri di primo livello (pdf-lib non ha un'API di alto livello per l'indice). */
function addOutline(doc: PDFDocument, items: { titolo: string; pagina: number }[]): void {
  if (!items.length) return;
  const pages = doc.getPages();
  const root = doc.context.nextRef();
  const refs: PDFRef[] = items.map(() => doc.context.nextRef());
  items.forEach((it, i) => {
    doc.context.assign(refs[i], doc.context.obj({
      Title: PDFHexString.fromText(it.titolo),
      Parent: root,
      Dest: [pages[it.pagina].ref, PDFName.of('Fit')],
      ...(i > 0 ? { Prev: refs[i - 1] } : {}),
      ...(i < refs.length - 1 ? { Next: refs[i + 1] } : {}),
    }));
  });
  doc.context.assign(root, doc.context.obj({ Type: 'Outlines', First: refs[0], Last: refs[refs.length - 1], Count: refs.length }));
  doc.catalog.set(PDFName.of('Outlines'), root);
  doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}

const A4: [number, number] = [595.28, 841.89];
const RIGHE_PRIMA = 30, RIGHE_ALTRE = 40;

/**
 * Unisce i PDF dell'ultima revisione nell'ordine dato. Facoltativi: indice iniziale con numeri di pagina
 * e segnalibri per documento.
 */
export async function buildBinder(
  plan: ExportPlan, read: Reader,
  opts: { titolo: string; sottotitolo: string; indice: boolean; segnalibri: boolean },
  progress?: Progress,
): Promise<{ bytes: Uint8Array; errori: string[]; pagine: number }> {
  const out = await PDFDocument.create();
  out.setTitle(opts.titolo);
  out.setCreator('Codex');
  const errori: string[] = [];
  const docs = plan.righe.map(r => ({ r, files: r.files.filter(f => f.ext === 'pdf') })).filter(x => x.files.length);
  const nIndice = opts.indice ? 1 + Math.max(0, Math.ceil((docs.length - RIGHE_PRIMA) / RIGHE_ALTRE)) : 0;
  const indicePages: PDFPage[] = [];
  for (let i = 0; i < nIndice; i++) indicePages.push(out.addPage(A4));

  const voci: { r: ExportRow; pagina: number; pagine: number }[] = [];
  const tot = docs.reduce((n, d) => n + d.files.length, 0);
  let fatto = 0;
  for (const { r, files } of docs) {
    const start = out.getPageCount();
    for (const f of files) {
      progress?.(fatto++, tot, f.name);
      try {
        const src = await PDFDocument.load(await read(f), { ignoreEncryption: true, updateMetadata: false });
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach(p => out.addPage(p));
      } catch (e) { errori.push(`${f.path}: ${(e as Error).message}`); }
    }
    if (out.getPageCount() > start) voci.push({ r, pagina: start, pagine: out.getPageCount() - start });
  }

  if (opts.indice) {
    const font = await out.embedFont(StandardFonts.Helvetica);
    const bold = await out.embedFont(StandardFonts.HelveticaBold);
    const [W, H] = A4;
    const M = 50;
    const col = { cod: M, rev: M + 120, tit: M + 155, pag: W - M - 30 };
    let idx = 0;
    indicePages.forEach((page, pi) => {
      let y = H - M;
      if (pi === 0) {
        page.drawText(fit(opts.titolo, bold, 18, W - 2 * M), { x: M, y: y - 18, size: 18, font: bold, color: rgb(0.14, 0.23, 0.42) });
        y -= 40;
        page.drawText(fit(opts.sottotitolo, font, 10, W - 2 * M), { x: M, y, size: 10, font, color: rgb(0.4, 0.45, 0.5) });
        y -= 30;
      }
      page.drawText('Codice', { x: col.cod, y, size: 9, font: bold });
      page.drawText('Rev', { x: col.rev, y, size: 9, font: bold });
      page.drawText('Titolo', { x: col.tit, y, size: 9, font: bold });
      page.drawText('Pag.', { x: col.pag, y, size: 9, font: bold });
      y -= 6;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) });
      y -= 14;
      const max = pi === 0 ? RIGHE_PRIMA : RIGHE_ALTRE;
      for (let k = 0; k < max && idx < voci.length; k++, idx++) {
        const v = voci[idx];
        page.drawText(fit(v.r.voce.codice, font, 9, 115), { x: col.cod, y, size: 9, font });
        page.drawText(fit(v.r.rev, font, 9, 30), { x: col.rev, y, size: 9, font });
        page.drawText(fit(v.r.voce.titolo, font, 9, col.pag - col.tit - 10), { x: col.tit, y, size: 9, font });
        page.drawText(String(v.pagina + 1), { x: col.pag, y, size: 9, font });
        y -= 17;
      }
      page.drawText(`${pi + 1} / ${nIndice}`, { x: W - M - 20, y: 30, size: 8, font, color: rgb(0.5, 0.5, 0.5) });
    });
  }
  if (opts.segnalibri) {
    addOutline(out, [
      ...(opts.indice ? [{ titolo: 'Indice', pagina: 0 }] : []),
      ...voci.map(v => ({ titolo: `${v.r.voce.codice} rev ${v.r.rev}${v.r.voce.titolo ? ' – ' + v.r.voce.titolo : ''}`, pagina: v.pagina })),
    ]);
  }
  progress?.(tot, tot, 'salvataggio…');
  return { bytes: await out.save(), errori, pagine: out.getPageCount() };
}
