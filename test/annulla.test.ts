import { describe, expect, it } from 'vitest';
import type { JournalEntry } from '../src/model';
import { buildState } from '../src/state';

const e = (id: string, at: string, events: JournalEntry['events'], descrizione?: string): JournalEntry => ({ id, at, user: 'u', events, ...(descrizione ? { descrizione } : {}) });

const base: JournalEntry[] = [
  e('e1', '2026-12-01T10:00:00Z', [{ type: 'voce', id: 'v1', fields: { codice: 'ABC10001', direzione: 'uscita', dataPrevista: '2026-12-10' } }]),
  // spedizione che crea anche una voce nuova (v2)
  e('e2', '2026-12-05T10:00:00Z', [
    { type: 'voce', id: 'v2', fields: { codice: 'ABC10002', direzione: 'uscita' } },
    { type: 'spedizione', id: 's1', data: { data: '2026-12-05', direzione: 'uscita', controparte: 'CLI', oggetto: 'Invio', cartella: 'Consegne/x', note: '' },
      items: [{ voceId: 'v1', rev: 'A', files: [] }, { voceId: 'v2', rev: 'A', files: [] }], allegati: [] },
  ], 'Spedizione x'),
];
const annulla = (at: string, annullata: boolean) => e('a' + at, at, [{ type: 'annulla', entryId: 'e2', annullata }]);

describe('annulla registrazione', () => {
  it('senza annullamento la spedizione conta', () => {
    const s = buildState(base, '2026-12-16');
    expect(s.voci.get('v1')!.ultimaRev).toBe('A');
    expect(s.voci.has('v2')).toBe(true);
  });

  it('annullata: la spedizione resta segnata ma non conta, la voce creata sparisce', () => {
    const s = buildState([...base, annulla('2026-12-06T10:00:00Z', true)], '2026-12-16');
    const v1 = s.voci.get('v1')!;
    expect([v1.ultimaRev, v1.dataReale, v1.puntualita]).toEqual(['', '', 'MANCANTE']);
    expect(s.voci.has('v2')).toBe(false);
    expect(s.spedizioni.get('s1')!.annullata?.da).toBe('u');
    expect(v1.storico.at(-1)!.testo).toMatch(/^Annullata la registrazione .* – Spedizione x$/);
  });

  it('ripristinata: vale l\'ultimo annulla/ripristina', () => {
    const s = buildState([...base, annulla('2026-12-06T10:00:00Z', true), annulla('2026-12-07T10:00:00Z', false)], '2026-12-16');
    expect(s.voci.get('v1')!.ultimaRev).toBe('A');
    expect(s.spedizioni.get('s1')!.annullata).toBeUndefined();
    expect(s.voci.has('v2')).toBe(true);
  });

  it('una voce creata dalla registrazione annullata ma usata altrove resta', () => {
    const dopo = e('e3', '2026-12-08T10:00:00Z', [{ type: 'spedizione', id: 's2', data: { data: '2026-12-08', direzione: 'uscita', controparte: 'CLI', oggetto: 'Rev B', cartella: 'Consegne/y', note: '' }, items: [{ voceId: 'v2', rev: 'B', files: [] }], allegati: [] }]);
    const s = buildState([...base, dopo, annulla('2026-12-09T10:00:00Z', true)], '2026-12-16');
    const v2 = s.voci.get('v2')!;
    expect([v2.codice, v2.revisioni.map(r => r.rev)]).toEqual(['ABC10002', ['B']]);
  });
});
