import { describe, expect, it } from 'vitest';
import { buildState, daFare, inScadenza, scaduta } from '../src/state';
import type { JournalEntry } from '../src/model';

const oggi = '2026-12-11';
const voce = (scadenza: string, puntualita: string) => ({ scadenza, puntualita }) as Parameters<typeof inScadenza>[0];

describe('prossime consegne', () => {
  it('conta le voci con scadenza tra oggi e oggi + N giorni', () => {
    expect(inScadenza(voce('2026-12-11', 'NON ANCORA DOVUTO'), oggi, 7)).toBe(true);
    expect(inScadenza(voce('2026-12-18', 'NON ANCORA DOVUTO'), oggi, 7)).toBe(true);
    expect(inScadenza(voce('2026-12-19', 'NON ANCORA DOVUTO'), oggi, 7)).toBe(false);
  });

  it('esclude scadute, già consegnate, senza data e indicatore spento', () => {
    expect(inScadenza(voce('2026-12-10', 'MANCANTE'), oggi, 7)).toBe(false);
    expect(inScadenza(voce('2026-12-12', 'IN TEMPO'), oggi, 7)).toBe(false);
    expect(inScadenza(voce('', ''), oggi, 7)).toBe(false);
    expect(inScadenza(voce('2026-12-12', 'NON ANCORA DOVUTO'), oggi, 0)).toBe(false);
  });

  it('usa la data concordata al posto della prevista e ignora le N/A', () => {
    const e = (id: string, data: Record<string, string>): JournalEntry => ({
      id, at: '2026-12-01T10:00:00Z', user: 'u', events: [{ type: 'voce', id, fields: { codice: id, direzione: 'uscita', ...data } }],
    } as unknown as JournalEntry);
    const s = buildState([
      e('A', { dataPrevista: '2026-12-30', dataConcordata: '2026-12-14' }),
      e('B', { dataPrevista: '2026-12-13', dataConcordata: '2026-12-30' }),
      e('C', { dataPrevista: '2026-12-13', stato: 'N/A' }),
    ], oggi);
    const ids = [...s.voci.values()].filter(v => inScadenza(v, oggi, 7)).map(v => v.codice);
    expect(ids).toEqual(['A']);
  });
});

describe('scaduta', () => {
  it('solo le voci MANCANTE (scadenza passata, non consegnate)', () => {
    expect(scaduta({ puntualita: 'MANCANTE' })).toBe(true);
    expect(scaduta({ puntualita: 'NON ANCORA DOVUTO' })).toBe(false);
    expect(scaduta({ puntualita: 'IN RITARDO' })).toBe(false);
    expect(scaduta({ puntualita: '' })).toBe(false);
  });
});

describe('daFare', () => {
  it('voci non ancora consegnate con una scadenza, dovute o scadute', () => {
    expect(daFare({ puntualita: 'NON ANCORA DOVUTO' })).toBe(true);
    expect(daFare({ puntualita: 'MANCANTE' })).toBe(true);
    expect(daFare({ puntualita: 'IN TEMPO' })).toBe(false);
    expect(daFare({ puntualita: 'IN RITARDO' })).toBe(false);
    expect(daFare({ puntualita: '' })).toBe(false);
  });
});
