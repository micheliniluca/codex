import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { PDFDocument, PDFName } from 'pdf-lib';
import { buildState } from '../src/state';
import { buildBinder, buildZip, planExport } from '../src/export';
import type { FileRef, JournalEntry } from '../src/model';

// File sintetici: un PDF di n pagine per ogni percorso .pdf, byte qualsiasi per i nativi.
const PAGINE: Record<string, number> = {};
const ref = (p: string, pagine = 1): FileRef => {
  if (p.endsWith('.pdf')) PAGINE[p] = pagine;
  return { path: p, name: p.split('/').pop()!, ext: p.split('.').pop()!.toLowerCase(), size: 1, mtime: 0 };
};
const read = async (f: FileRef): Promise<ArrayBuffer> => {
  if (f.ext !== 'pdf') return new TextEncoder().encode(`nativo ${f.name}`).buffer as ArrayBuffer;
  const d = await PDFDocument.create();
  for (let i = 0; i < (PAGINE[f.path] ?? 1); i++) d.addPage([842, 595]).drawText(`${f.name} p.${i + 1}`, { x: 40, y: 40 });
  const b = await d.save();
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

const D1 = 'Consegne/20261113_CLI_Prima emissione', D2 = 'Consegne/20261115_CLI_Prima emissione aggiornata', D3 = 'Consegne/20261201_CLI_Disegni generali';
const sped = (id: string, data: string, items: { voceId: string; rev: string; files: FileRef[] }[]) =>
  ({ type: 'spedizione' as const, id, allegati: [], data: { data, direzione: 'uscita' as const, controparte: 'CLI', oggetto: id, cartella: id, note: '' }, items });

const entries: JournalEntry[] = [{
  id: '1', at: '2026-12-01T00:00:00Z', user: 't', events: [
    { type: 'voce', id: 'a', fields: { codice: 'DOC50010', direzione: 'uscita', titolo: 'Tabella carichi fondazioni' } },
    { type: 'voce', id: 'b', fields: { codice: 'DOC33002', direzione: 'uscita', titolo: 'Pannelli e flange' } },
    { type: 'voce', id: 'c', fields: { codice: 'DOC99999', direzione: 'uscita', titolo: 'Mai consegnato' } },
    sped('s1', '2026-11-13', [{ voceId: 'a', rev: 'A', files: [ref(`${D1}/PDF/10001_DOC50010-A.pdf`), ref(`${D1}/DWG/10001_DOC50010-A.dwg`)] }]),
    sped('s2', '2026-11-15', [{ voceId: 'a', rev: 'A', files: [ref(`${D2}/PDF/DOC50010-A.pdf`), ref(`${D2}/DWG/DOC50010-A/DOC50010-A_1.dwg`), ref(`${D2}/DWG/DOC50010-A/DOC50010-A_2.dwg`)] }]),
    sped('s3', '2026-12-01', [{ voceId: 'b', rev: 'A', files: [ref(`${D3}/PDF/DOC33002-A_2.pdf`, 2), ref(`${D3}/PDF/DOC33002-A_1.pdf`), ref(`${D3}/DWG/DOC33002-A_1.dwg`), ref(`${D3}/DWG/DOC33002-A_2.dwg`)] }]),
  ],
}];
const s = buildState(entries, '2026-12-02');
const voci = ['b', 'a', 'c'].map(id => s.voci.get(id)!);

describe('export ultima revisione', () => {
  it('usa i file dell ultimo invio della revisione e tiene insieme le parti di un documento', () => {
    expect(s.voci.get('a')!.revisioni[0].files).toHaveLength(5);
    const p = planExport(voci, 'tutti');
    expect(p.righe.map(r => [r.voce.codice, r.files.map(f => f.name)])).toEqual([
      ['DOC33002', ['DOC33002-A_1.pdf', 'DOC33002-A_2.pdf', 'DOC33002-A_1.dwg', 'DOC33002-A_2.dwg']],
      ['DOC50010', ['DOC50010-A.pdf', 'DOC50010-A_1.dwg', 'DOC50010-A_2.dwg']],
    ]);
    expect(p.senzaFile.map(v => v.codice)).toEqual(['DOC99999']);
    expect(planExport(voci, 'pdf').righe[0].files.map(f => f.name)).toEqual(['DOC33002-A_1.pdf', 'DOC33002-A_2.pdf']);
  });

  it('zip con i file e l elenco', async () => {
    const { blob, errori } = await buildZip(planExport(voci, 'tutti'), read, { titolo: 'Prova', cartellePerDocumento: true });
    expect(errori).toEqual([]);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(Object.keys(zip.files).filter(n => !n.endsWith('/')).sort()).toEqual([
      'DOC33002_A/DOC33002-A_1.dwg', 'DOC33002_A/DOC33002-A_1.pdf', 'DOC33002_A/DOC33002-A_2.dwg', 'DOC33002_A/DOC33002-A_2.pdf',
      'DOC50010_A/DOC50010-A.pdf', 'DOC50010_A/DOC50010-A_1.dwg', 'DOC50010_A/DOC50010-A_2.dwg',
      'Elenco documenti.xlsx',
    ]);
  });

  it('binder: indice, pagine nell ordine dato, segnalibri', async () => {
    const { bytes, errori, pagine } = await buildBinder(planExport(voci, 'pdf'), read, { titolo: 'Binder di prova', sottotitolo: 'x', indice: true, segnalibri: true });
    expect(errori).toEqual([]);
    expect(pagine).toBe(1 + 1 + 2 + 1); // indice + DOC33002 (_1: 1 pagina, _2: 2 pagine) + DOC50010
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(5);
    expect(doc.catalog.get(PDFName.of('Outlines'))).toBeDefined();
  });
});
