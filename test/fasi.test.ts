import { describe, expect, it } from 'vitest';
import { buildState } from '../src/state';
import { detectHeaderRow, diffRecords, exportWorkbook, guessMapping, headers, nomeFase, readWorkbook, titoloSenzaFase, toRecords, type RecordExcel } from '../src/excel';
import { validateEntry } from '../src/validate';
import type { CodexEvent, Fase, JournalEntry } from '../src/model';

const STATI = ['', 'N/A', 'Preliminary (PRE)', 'Advanced (ADV)', 'Final except hold (FEH)', 'Final (FIN)', 'As Built (ASB)'];
const oggi = '2026-12-20';
let n = 0;
const entry = (at: string, events: CodexEvent[]): JournalEntry => ({ id: `e${++n}`, at, user: 'u', events });
const fasi: Fase[] = [
  { id: 'f1', nome: 'Preliminary (PRE)', descrizione: 'PRELIMINARY LOAD', dataPrevista: '2026-10-27', dataConcordata: '2026-11-04' },
  { id: 'f2', nome: 'Final (FIN)', descrizione: 'FINAL LOAD', dataPrevista: '2026-12-29', dataConcordata: '' },
];
const voce = entry('2026-10-01T10:00:00Z', [{ type: 'voce', id: 'V', fields: { codice: 'ABC10001', direzione: 'uscita', fasi } }]);
const sped = (id: string, data: string, rev: string, fase?: string): JournalEntry => entry(`${data}T12:00:00Z`, [{
  type: 'spedizione', id, data: { data, direzione: 'uscita', controparte: 'CLI', oggetto: id, cartella: id, note: '' },
  items: [{ voceId: 'V', rev, files: [], ...(fase ? { fase } : {}) }], allegati: [],
}]);

describe('fasi di consegna', () => {
  it('dopo la preliminary la voce resta da fare, con la scadenza della final', () => {
    const v = buildState([voce, sped('S1', '2026-11-04', 'A')], oggi).voci.get('V')!;
    expect(v.fasiStato.map(f => [f.id, f.consegna, f.puntualita])).toEqual([
      ['f1', '2026-11-04', 'IN TEMPO'], ['f2', '', 'NON ANCORA DOVUTO']]);
    expect(v.puntualita).toBe('NON ANCORA DOVUTO');
    expect(v.scadenza).toBe('2026-12-29');
    expect(v.fase).toBe('Final (FIN)');
    expect(v.previstaCorrente).toBe('2026-12-29');
  });

  it('il nuovo invio della preliminary dopo i commenti non chiude la final', () => {
    const v = buildState([voce, sped('S1', '2026-11-04', 'A'), sped('S2', '2026-11-17', 'B')], oggi).voci.get('V')!;
    expect(v.fasiStato[1].consegna).toBe('');
    expect(v.puntualita).toBe('NON ANCORA DOVUTO');
  });

  it('la fase indicata alla registrazione vale più della data', () => {
    const v = buildState([voce, sped('S1', '2026-11-04', 'A', 'f2')], oggi).voci.get('V')!;
    expect(v.fasiStato.find(f => f.id === 'f2')!.consegna).toBe('2026-11-04');
    expect(v.puntualita).toBe('MANCANTE'); // la preliminary risulta non consegnata e scaduta
  });

  it('l\'abbinamento manuale sposta la consegna su un\'altra fase', () => {
    const v = buildState([voce, sped('S1', '2026-11-04', 'A', 'f2'),
      entry('2026-12-01T10:00:00Z', [{ type: 'abbina-fase', spedizioneId: 'S1', voceId: 'V', fase: 'f1' }])], oggi).voci.get('V')!;
    expect(v.fasiStato.find(f => f.id === 'f1')!.consegna).toBe('2026-11-04');
    expect(v.fasiStato.find(f => f.id === 'f2')!.consegna).toBe('');
    expect(v.storico.some(s => s.testo.includes('abbinata alla fase Preliminary (PRE)'))).toBe(true);
  });

  it('tutte le fasi consegnate: in ritardo se almeno una lo è', () => {
    const v = buildState([voce, sped('S1', '2026-11-04', 'A'), sped('S2', '2027-01-05', 'B')], '2027-02-01').voci.get('V')!;
    expect(v.puntualita).toBe('IN RITARDO');
    expect(v.giorniRitardo).toBe(7);
  });

  it('final scaduta e non consegnata: MANCANTE', () => {
    const v = buildState([voce, sped('S1', '2026-11-04', 'A')], '2027-01-10').voci.get('V')!;
    expect(v.puntualita).toBe('MANCANTE');
    expect(v.giorniRitardo).toBe(12);
  });

  it('le fasi passano la validazione del registro; i campi estranei si scartano', () => {
    const raw = { at: '2026-10-01T10:00:00.000Z', user: 'u', events: [
      { type: 'voce', id: 'V', fields: { fasi: [{ id: 'f1', nome: 'PRE', descrizione: 'x', dataPrevista: '2026-10-27', dataConcordata: 'boh', extra: 1 }, { nome: 'senza id' }] } },
      { type: 'abbina-fase', spedizioneId: 'S1', voceId: 'V', fase: 'f1' },
    ] };
    const { entry: e } = validateEntry(raw, '20261001T100000Z_u_abcdef');
    const f = (e!.events[0] as { fields: { fasi: Fase[] } }).fields.fasi;
    expect(f).toEqual([{ id: 'f1', nome: 'PRE', descrizione: 'x', dataPrevista: '2026-10-27', dataConcordata: '' }]);
    expect(e!.events[1]).toEqual({ type: 'abbina-fase', spedizioneId: 'S1', voceId: 'V', fase: 'f1' });
  });
});

describe('import Excel con fasi', () => {
  const rec = (riga: number, titolo: string, dataPrevista: string, dataConcordata = ''): RecordExcel =>
    ({ riga, fields: { codice: 'ABC10001', direzione: 'uscita', titolo, dataPrevista, dataConcordata } });
  let k = 0;
  const id = () => `n${++k}`;

  it('righe con lo stesso codice diventano le fasi di una voce', () => {
    const d = diffRecords([rec(5, 'PRELIMINARY FOUNDATION LOAD', '2026-11-10', '2026-11-13'), rec(9, 'FINAL FOUNDATION LOAD', '2026-12-29')], [], STATI, id);
    expect(d).toHaveLength(1);
    expect(d[0].righe).toEqual([5, 9]);
    expect(d[0].cambi.titolo).toBe('FOUNDATION LOAD');
    expect(d[0].cambi.dataPrevista).toBeUndefined();
    expect(d[0].cambi.fasi!.map(f => [f.nome, f.dataPrevista, f.dataConcordata])).toEqual([
      ['Preliminary (PRE)', '2026-11-10', '2026-11-13'], ['Final (FIN)', '2026-12-29', '']]);
  });

  it('reimportando lo stesso file non cambia nulla e gli id delle fasi restano', () => {
    const [d] = diffRecords([rec(5, 'PRELIMINARY FOUNDATION LOAD', '2026-11-10', '2026-11-13'), rec(9, 'FINAL FOUNDATION LOAD', '2026-12-29')], [], STATI, id);
    const s = buildState([entry('2026-10-01T10:00:00Z', [{ type: 'voce', id: 'V', fields: d.cambi }])], oggi);
    const ids = s.voci.get('V')!.fasi.map(f => f.id);
    const [d2] = diffRecords([rec(5, 'PRELIMINARY FOUNDATION LOAD', '2026-11-10', '2026-11-13'), rec(9, 'FINAL FOUNDATION LOAD', '2027-01-05')], s.voci.values(), STATI, id);
    expect(Object.keys(d2.cambi)).toEqual(['fasi']);
    expect(d2.cambi.fasi!.map(f => f.id)).toEqual(ids);
    expect(d2.cambi.fasi![1].dataPrevista).toBe('2027-01-05');
  });

  it('una sola riga per una voce senza fasi: come prima', () => {
    const d = diffRecords([rec(5, 'ROOF LAYOUT', '2026-11-10')], [], STATI, id);
    expect(d[0].cambi.fasi).toBeUndefined();
    expect(d[0].cambi.dataPrevista).toBe('2026-11-10');
  });

  it('riconosce la fase dal testo', () => {
    expect(nomeFase('PRELIMINARY ROOF DRAWINGS', STATI)).toBe('Preliminary (PRE)');
    expect(nomeFase('ADVANCED MAIN STEEL STRUCTURE', STATI)).toBe('Advanced (ADV)');
    expect(nomeFase('FINAL ROOF DESIGN', STATI)).toBe('Final (FIN)');
    expect(nomeFase('Final except hold', STATI)).toBe('Final except hold (FEH)');
    expect(nomeFase('WORKING COPY 3D MODEL', STATI)).toBe('');
    expect(titoloSenzaFase('FINAL ROOF DESIGN')).toBe('ROOF DESIGN');
  });
});

describe('export e reimport con fasi', () => {
  it('una riga per fase con lo stesso ID; reimportato non cambia nulla', () => {
    const s = buildState([voce, sped('S1', '2026-11-04', 'A')], oggi);
    const sh = readWorkbook(exportWorkbook([...s.voci.values()], s.spedizioni, 'P'))[0];
    const hr = detectHeaderRow(sh.righe);
    const map = guessMapping(headers(sh.righe, hr));
    expect(map.fase).toBe('Fase');
    const rec = toRecords(sh.righe, hr, map, 'uscita');
    expect(rec.map(r => [r.id, r.fase, r.fields.dataPrevista])).toEqual([['V', 'Preliminary (PRE)', '2026-10-27'], ['V', 'Final (FIN)', '2026-12-29']]);
    const d = diffRecords(rec, s.voci.values(), STATI);
    expect(d).toHaveLength(1);
    expect(d[0].cambi).toEqual({ titolo: 'LOAD' });
  });
});

describe('fasi dalle colonne data di fase', () => {
  const colonne = [{ chiave: 'working', nome: 'WORKING COPY' }, { chiave: 'prelim', nome: 'PRELIMINARY' }, { chiave: 'final', nome: 'FINAL' }];
  const voceCol = entry('2026-10-01T10:00:00Z', [{ type: 'voce', id: 'V', fields: {
    codice: 'ABC10010', direzione: 'uscita', dataPrevista: '2026-11-10', campi: { prelim: '2026-11-10', final: '2026-12-29', working: '' },
  } }]);

  it('consegnata la preliminary, resta da fare la final: prossima consegna 29/12', () => {
    const v = buildState([voceCol, sped('S1', '2026-11-15', 'A')], oggi, colonne).voci.get('V')!;
    expect(v.fasiDaColonne).toBe(true);
    expect(v.fasiStato.map(f => [f.id, f.nome, f.consegna, f.puntualita, f.giorniRitardo])).toEqual([
      ['col:prelim', 'PRELIMINARY', '2026-11-15', 'IN RITARDO', 5], ['col:final', 'FINAL', '', 'NON ANCORA DOVUTO', null]]);
    expect(v.puntualita).toBe('NON ANCORA DOVUTO');
    expect(v.scadenza).toBe('2026-12-29');
    expect(v.prossimaConsegna).toBe('2026-12-29');
    expect(v.fase).toBe('FINAL');
  });

  it('senza colonne di fase in configurazione resta una sola scadenza, come prima', () => {
    const v = buildState([voceCol, sped('S1', '2026-11-15', 'A')], oggi).voci.get('V')!;
    expect(v.fasiDaColonne).toBe(false);
    expect(v.puntualita).toBe('IN RITARDO');
    expect(v.prossimaConsegna).toBe('');
  });

  it('la consegna si può riassegnare a una fase da colonna', () => {
    const v = buildState([voceCol, sped('S1', '2026-11-15', 'A'),
      entry('2026-11-20T10:00:00Z', [{ type: 'abbina-fase', spedizioneId: 'S1', voceId: 'V', fase: 'col:final' }])], oggi, colonne).voci.get('V')!;
    expect(v.fasiStato.map(f => f.consegna)).toEqual(['', '2026-11-15']);
    expect(v.puntualita).toBe('MANCANTE');
    expect(v.prossimaConsegna).toBe('2026-11-10');
  });

  it('le fasi della voce prevalgono sulle colonne', () => {
    const v = buildState([voce, sped('S1', '2026-11-04', 'A')], oggi, colonne).voci.get('V')!;
    expect(v.fasiDaColonne).toBe(false);
    expect(v.fasiStato.map(f => f.id)).toEqual(['f1', 'f2']);
  });
});
