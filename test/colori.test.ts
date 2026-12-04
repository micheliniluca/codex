import { describe, expect, it } from 'vitest';
import { mappaColori, valoreCampo } from '../src/colori';

describe('colori delle righe', () => {
  it('legge campi semplici, annidati e liste', () => {
    const v = { area: ' Strutture ', campi: { fase: 'esecutivo' }, tag: ['a', 'b'], vuoto: null };
    expect(valoreCampo(v, 'area')).toBe('Strutture');
    expect(valoreCampo(v, 'campi.fase')).toBe('esecutivo');
    expect(valoreCampo(v, 'tag')).toBe('a, b');
    expect(valoreCampo(v, 'vuoto')).toBe('');
    expect(valoreCampo(v, 'campi.manca.x')).toBe('');
  });

  it('un colore per valore distinto, nessuno per i vuoti', () => {
    const m = mappaColori(['B', 'A', 'B', '', 'C'], 'casuale', 7);
    expect([...m.keys()]).toEqual(['A', 'B', 'C']);
    expect(new Set(m.values()).size).toBe(3);
  });

  it('casuale: stesso seme stessi colori, seme diverso colori rimescolati', () => {
    const v = ['A', 'B', 'C', 'D', 'E', 'F'];
    expect(mappaColori(v, 'casuale', 3)).toEqual(mappaColori(v, 'casuale', 3));
    const diversi = [1, 2, 3, 4, 5].some(s => JSON.stringify([...mappaColori(v, 'casuale', s)]) !== JSON.stringify([...mappaColori(v, 'casuale', 99)]));
    expect(diversi).toBe(true);
  });

  it('casuale: oltre la tavolozza i colori restano distinti', () => {
    const v = Array.from({ length: 40 }, (_, i) => 'v' + i);
    expect(new Set(mappaColori(v, 'casuale', 1).values()).size).toBe(40);
  });

  it('in ordine: scala dal primo all\'ultimo valore, con numeri e date in ordine naturale', () => {
    const m = mappaColori(['10', '9', '2'], 'ordine');
    expect([...m.keys()]).toEqual(['2', '9', '10']);
    expect(m.get('2')).toBe('hsl(210, 70%, 86%)');
    expect(m.get('10')).toBe('hsl(0, 70%, 86%)');
    expect([...mappaColori(['2026-12-10', '2026-01-05'], 'ordine').keys()]).toEqual(['2026-01-05', '2026-12-10']);
    expect(mappaColori(['solo'], 'ordine').get('solo')).toBe('hsl(210, 70%, 86%)');
  });
});
