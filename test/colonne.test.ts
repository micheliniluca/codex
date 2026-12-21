import { describe, expect, it } from 'vitest';
import { chiaveDa, colonneValide, nuovaColonna } from '../src/colonne';
import { buildState } from '../src/state';
import { diffRecords, exportWorkbook, guessMapping, headers, readWorkbook, toRecords } from '../src/excel';
import type { ColonnaPersonalizzata, JournalEntry } from '../src/model';

const e = (n: number, user: string, events: JournalEntry['events']): JournalEntry =>
  ({ id: `2026120${n}T100000Z_${user}_x`, at: `2026-12-0${n}T10:00:00.000Z`, user, events });

describe('colonne aggiunte', () => {
  it('chiave dal nome, senza accenti e senza ripetizioni', () => {
    expect(chiaveDa('Responsabile tecnico')).toBe('responsabiletecnico');
    expect(chiaveDa('Città')).toBe('citta');
    expect(chiaveDa('2° lotto')).toBe('c2lotto');
    expect(chiaveDa('Lotto', ['lotto'])).toBe('lotto2');
    expect(nuovaColonna('Fase', 'testo', ['x'], []).valori).toEqual([]);
  });

  it('configurazione condivisa: solo colonne ben formate', () => {
    expect(colonneValide([
      { chiave: 'resp', nome: 'Resp', tipo: 'testo', valori: [] },
      { chiave: 'resp', nome: 'Doppia', tipo: 'testo' },
      { chiave: '__proto__', nome: 'x', tipo: 'testo' },
      { chiave: 'fase', nome: 'Fase', tipo: 'boh', valori: ['A', 'A', 3, ' B '] },
      'spazzatura', null,
    ])).toEqual([
      { chiave: 'resp', nome: 'Resp', tipo: 'testo', valori: [] },
      { chiave: 'fase', nome: 'Fase', tipo: 'testo', valori: ['A', 'B'] },
    ]);
    expect(colonneValide(undefined)).toEqual([]);
    // «fase di consegna» solo per le colonne data, e solo se vale proprio true
    expect(colonneValide([
      { chiave: 'final', nome: 'FINAL', tipo: 'data', valori: [], fase: true },
      { chiave: 'note2', nome: 'Note 2', tipo: 'testo', valori: [], fase: true },
      { chiave: 'adv', nome: 'ADV', tipo: 'data', valori: [], fase: 'sì' },
    ])).toEqual([
      { chiave: 'final', nome: 'FINAL', tipo: 'data', valori: [], fase: true },
      { chiave: 'note2', nome: 'Note 2', tipo: 'testo', valori: [] },
      { chiave: 'adv', nome: 'ADV', tipo: 'data', valori: [] },
    ]);
  });

  it('due utenti che modificano colonne diverse non si sovrascrivono', () => {
    const s = buildState([
      e(1, 'Anna', [{ type: 'voce', id: 'v', fields: { codice: 'A1', direzione: 'uscita' } }]),
      e(2, 'Anna', [{ type: 'voce', id: 'v', fields: { campi: { resp: 'Anna' } } }]),
      e(3, 'Bruno', [{ type: 'voce', id: 'v', fields: { campi: { fase: 'esecutivo' } } }]),
      e(4, 'Bruno', [{ type: 'voce', id: 'v', fields: { campi: { resp: '' } } }]),
    ]);
    const v = s.voci.get('v')!;
    expect(v.campi).toEqual({ fase: 'esecutivo' });
    expect(v.storico.map(x => x.testo)).toEqual(['Voce creata', 'resp: — → Anna', 'fase: — → esecutivo', 'resp: Anna → —']);
  });

  it('Excel: esportate, reimportate e abbinate per nome', () => {
    const colonne: ColonnaPersonalizzata[] = [
      { chiave: 'resp', nome: 'Responsabile', tipo: 'testo', valori: [] },
      { chiave: 'verifica', nome: 'Data verifica', tipo: 'data', valori: [] },
    ];
    const s = buildState([e(1, 'Anna', [{ type: 'voce', id: 'v', fields: { codice: 'A1', direzione: 'uscita', campi: { resp: 'Anna', verifica: '2026-12-10' } } }])]);
    const sh = readWorkbook(exportWorkbook([...s.voci.values()], s.spedizioni, 'P', colonne))[0];
    const map = guessMapping(headers(sh.righe, 0), {}, colonne);
    expect(map['campi.resp']).toBe('Responsabile');
    expect(map['campi.verifica']).toBe('Data verifica');
    const rec = toRecords(sh.righe, 0, map, 'uscita', colonne);
    expect(rec[0].fields.campi).toEqual({ resp: 'Anna', verifica: '2026-12-10' });
    expect(diffRecords(rec, s.voci.values())[0].cambi).toEqual({});
    // cambia solo una colonna aggiunta
    sh.righe[1][sh.righe[0].indexOf('Responsabile')] = 'Bruno';
    expect(diffRecords(toRecords(sh.righe, 0, map, 'uscita', colonne), s.voci.values())[0].cambi).toEqual({ campi: { resp: 'Bruno' } });
  });
});
