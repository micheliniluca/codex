import { describe, expect, it } from 'vitest';
import { buildState } from '../src/state';
import { parseShipmentFolderName } from '../src/shipment';
import { diffRecords, toIsoDate, toRecords } from '../src/excel';
import type { JournalEntry } from '../src/model';

const E = (id: string, at: string, user: string, events: JournalEntry['events'], descrizione?: string): JournalEntry => ({ id, at, user, events, descrizione });
const f = (p: string) => ({ path: p, name: p.split('\\').pop()!, ext: p.split('.').pop()!, size: 1, mtime: 0 });

describe('voci e puntualità', () => {
  const base = E('1', '2026-11-01T08:00:00Z', 'anna', [
    { type: 'voce', id: 'a', fields: { codice: 'DOC50010', direzione: 'uscita', dataPrevista: '2026-11-10' } },
    { type: 'voce', id: 'b', fields: { codice: 'DOC50011', direzione: 'uscita', dataPrevista: '2026-11-10', dataConcordata: '2026-11-20' } },
    { type: 'voce', id: 'c', fields: { codice: 'DOC50012', direzione: 'uscita', dataPrevista: '2026-11-10' } },
    { type: 'voce', id: 'd', fields: { codice: 'DOC50013', direzione: 'uscita', dataPrevista: '2026-12-31' } },
    { type: 'voce', id: 'e', fields: { codice: 'DOC50014', direzione: 'uscita', dataPrevista: '2026-11-10', stato: 'N/A' } },
  ]);
  const sped = E('2', '2026-11-13T09:00:00Z', 'bruno', [{
    type: 'spedizione', id: 's1', allegati: [],
    data: { data: '2026-11-13', direzione: 'uscita', controparte: 'CLI', oggetto: 'Prelim', cartella: 'C\\x', note: '' },
    items: [{ voceId: 'a', rev: 'A', files: [f('C\\x\\DOC50010-A.pdf')] }, { voceId: 'b', rev: 'A', files: [] }],
  }]);
  const s = buildState([sped, base], '2026-12-02');

  it('calcola data reale, ritardo e stati', () => {
    expect(s.voci.get('a')).toMatchObject({ dataReale: '2026-11-13', ultimaRev: 'A', puntualita: 'IN RITARDO', giorniRitardo: 3 });
    expect(s.voci.get('b')).toMatchObject({ scadenza: '2026-11-20', puntualita: 'IN TEMPO' }); // vale la data concordata
    expect(s.voci.get('c')).toMatchObject({ puntualita: 'MANCANTE', giorniRitardo: 22 });
    expect(s.voci.get('d')!.puntualita).toBe('NON ANCORA DOVUTO');
    expect(s.voci.get('e')!.puntualita).toBe('');
  });

  it('una seconda spedizione della stessa revisione non cambia la data reale ma aggiunge i file', () => {
    const s2 = buildState([base, sped, E('3', '2026-11-15T09:00:00Z', 'bruno', [{
      type: 'spedizione', id: 's2', allegati: [],
      data: { data: '2026-11-15', direzione: 'uscita', controparte: 'CLI', oggetto: 'Updated', cartella: 'C\\y', note: '' },
      items: [{ voceId: 'a', rev: 'A', files: [f('C\\y\\DOC50010-A_1.dwg')] }, { voceId: 'a', rev: 'B', files: [] }],
    }])], '2026-12-02');
    const a = s2.voci.get('a')!;
    expect(a.dataReale).toBe('2026-11-13');
    expect(a.revisioni.map(r => [r.rev, r.data, r.spedizioni.length, r.files.length])).toEqual([['A', '2026-11-13', 2, 2], ['B', '2026-11-15', 1, 0]]);
    expect(a.ultimaRev).toBe('B');
  });

  it('storico: creazione, modifiche campo per campo, spedizioni', () => {
    const s3 = buildState([base, sped, E('4', '2026-11-20T10:00:00Z', 'carla', [{ type: 'voce', id: 'a', fields: { dataConcordata: '2026-11-14', note: 'ok' } }], 'Modifica dal sito')], '2026-12-02');
    const st = s3.voci.get('a')!.storico.map(x => x.testo);
    expect(st[0]).toBe('Voce creata');
    expect(st.some(t => t.includes('consegnata il 13/11/2026 a CLI'))).toBe(true);
    expect(st.at(-1)).toBe('Data concordata: — → 14/11/2026; Note: — → ok (Modifica dal sito)');
    expect(s3.voci.get('a')!.puntualita).toBe('IN TEMPO');
  });
});

describe('cartelle di spedizione', () => {
  it('data, controparte e oggetto dal nome', () => {
    expect(parseShipmentFolderName('20261113_CLI_Preliminary foundation drawing submission')).toEqual({ data: '2026-11-13', controparte: 'CLI', oggetto: 'Preliminary foundation drawing submission' });
    expect(parseShipmentFolderName('20261117_CLI_Design criteria_anchorage design report').oggetto).toBe('Design criteria_anchorage design report');
    expect(parseShipmentFolderName('Consegna varia').data).toBe('');
  });

});

describe('Excel', () => {
  it('date in vari formati', () => {
    expect(toIsoDate(new Date(2026, 10, 13))).toBe('2026-11-13');
    expect(toIsoDate('13/11/2026')).toBe('2026-11-13');
    expect(toIsoDate(46339)).toBe('2026-11-13');
    expect(toIsoDate('—')).toBe('');
  });

  it('import: nuove voci, modifiche e righe con lo stesso codice (fasi)', () => {
    const righe = [['titolo foglio'], ['Document', 'Title', 'Due Date'], ['DOC1', 'Uno', new Date(2026, 0, 5)], ['DOC2', 'Due', null], ['DOC1', 'Duplicato', null]];
    const s = buildState([E('1', '2026-01-01T00:00:00Z', 'a', [{ type: 'voce', id: 'x', fields: { codice: 'doc2', direzione: 'uscita', titolo: 'Vecchio' } }])]);
    const d = diffRecords(toRecords(righe, 1, { codice: 'Document', titolo: 'Title', dataPrevista: 'Due Date' }, 'uscita'), s.voci.values());
    expect(d).toHaveLength(2);
    expect(d[0]).toMatchObject({ voce: null, righe: [3, 5], cambi: { codice: 'DOC1', titolo: 'Uno', direzione: 'uscita' } });
    expect(d[0].cambi.fasi!.map(f => [f.descrizione, f.dataPrevista])).toEqual([['Uno', '2026-01-05'], ['Duplicato', '']]);
    expect(d[1].voce?.id).toBe('x');
    expect(d[1].cambi).toEqual({ codice: 'DOC2', titolo: 'Due' });
  });
});

describe('Excel: esporta e reimporta', () => {
  it('il file esportato da Codex reimportato non produce differenze; una cella cambiata sì', async () => {
    const { exportWorkbook, readWorkbook, detectHeaderRow, headers, guessMapping } = await import('../src/excel');
    const s = buildState([E('1', '2026-01-01T00:00:00Z', 'a', [
      { type: 'voce', id: 'x', fields: { codice: 'DOC1', direzione: 'uscita', titolo: 'Uno', dataPrevista: '2026-03-02', tag: ['a', 'b'], note: 'n' } },
      { type: 'voce', id: 'y', fields: { codice: 'DOC9', direzione: 'ingresso', titolo: 'Nove' } },
    ])]);
    const buf = exportWorkbook([...s.voci.values()], s.spedizioni, 'P');
    const sh = readWorkbook(buf)[0];
    const hr = detectHeaderRow(sh.righe);
    const map = guessMapping(headers(sh.righe, hr));
    expect(map).toMatchObject({ id: 'ID', codice: 'Codice', direzione: 'Direzione', dataPrevista: 'Data prevista', note: 'Note', tag: 'Tag' });
    const rec = toRecords(sh.righe, hr, map, 'uscita');
    expect(diffRecords(rec, s.voci.values()).every(d => !Object.keys(d.cambi).length)).toBe(true);
    rec[0].fields.note = 'cambiata';
    expect(diffRecords(rec, s.voci.values())[0].cambi).toEqual({ note: 'cambiata' });
  });
});
