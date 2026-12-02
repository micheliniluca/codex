import { describe, expect, it } from 'vitest';
import { compareRev, parseName, parseWithProfile, suggestProfile } from '../src/naming';
import type { NamingProfile } from '../src/model';

const sep: NamingProfile = {
  nome: 'Standard', modo: 'separatori', separatori: '-_', regex: '',
  segmenti: [{ campo: 'commessa' }, { campo: 'disciplina' }, { campo: 'tipo' }, { campo: 'progressivo' }, { campo: 'rev' }],
};

describe('codifica a segmenti', () => {
  it('ricava codice, revisione e campi mantenendo i separatori originali', () => {
    const r = parseWithProfile('ABC123-STR-DWG-0001_R01.pdf', sep)!;
    expect(r.codice).toBe('ABC123-STR-DWG-0001');
    expect(r.rev).toBe('R01');
    expect(r.campi).toEqual({ commessa: 'ABC123', disciplina: 'STR', tipo: 'DWG', progressivo: '0001' });
  });

  it('PDF e nativo con lo stesso nome danno lo stesso risultato', () => {
    expect(parseWithProfile('A-B-C-1_R2.dwg', sep)).toEqual(parseWithProfile('A-B-C-1_R2.pdf', sep));
  });

  it('rifiuta nomi con un numero di segmenti diverso', () => {
    expect(parseWithProfile('Verbale riunione 12-11.pdf', sep)).toBeNull();
    expect(parseWithProfile('A-B-C-D-E-F.pdf', sep)).toBeNull();
  });

  it('ignora i segmenti senza nome ma li tiene nel codice', () => {
    const p: NamingProfile = { ...sep, segmenti: [{ campo: 'commessa' }, { campo: '' }, { campo: 'rev' }] };
    const r = parseWithProfile('X1-ZZ-R3.pdf', p)!;
    expect(r.codice).toBe('X1-ZZ');
    expect(r.campi).toEqual({ commessa: 'X1' });
  });

  it('revisione anche in mezzo al nome', () => {
    const p: NamingProfile = { ...sep, segmenti: [{ campo: 'commessa' }, { campo: 'rev' }, { campo: 'progressivo' }] };
    const r = parseWithProfile('X1_B_0003.pdf', p)!;
    expect(r.rev).toBe('B');
    expect(r.codice).toBe('X1_0003');
  });

  it('senza segmento rev non riconosce', () => {
    expect(parseWithProfile('A-B.pdf', { ...sep, segmenti: [{ campo: 'a' }, { campo: 'b' }] })).toBeNull();
  });
});

describe('codifica con espressione regolare', () => {
  const re: NamingProfile = { nome: 'Regex', modo: 'regex', separatori: '', segmenti: [], regex: '(?<commessa>[A-Z]{3}\\d{3})_(?<progressivo>\\d+)_R(?<rev>\\d+)' };

  it('usa i gruppi nominati e toglie la revisione dal codice', () => {
    const r = parseWithProfile('ABC123_0042_R07.pdf', re)!;
    expect(r.rev).toBe('07');
    expect(r.codice).toBe('ABC123_0042_R');
    expect(r.campi).toEqual({ commessa: 'ABC123', progressivo: '0042' });
  });

  it('gruppo codice esplicito', () => {
    const r = parseWithProfile('ABC123_0042_R07.pdf', { ...re, regex: '(?<codice>[A-Z]{3}\\d{3}_\\d+)_R(?<rev>\\d+)' })!;
    expect(r.codice).toBe('ABC123_0042');
  });

  it('regex non valida non fa esplodere nulla', () => {
    expect(parseWithProfile('x.pdf', { ...re, regex: '(?<rev>' })).toBeNull();
  });
});

describe('più profili', () => {
  it('vince il primo che corrisponde; nessuno → da compilare a mano', () => {
    const corto: NamingProfile = { ...sep, nome: 'Corto', segmenti: [{ campo: 'commessa' }, { campo: 'rev' }] };
    expect(parseName('X1_R0.pdf', [sep, corto]).profilo).toBe('Corto');
    expect(parseName('nome libero.pdf', [sep, corto])).toEqual({ profilo: null, codice: '', rev: '', campi: {} });
  });

  it('proposta dal campione: ultimo segmento = rev', () => {
    const p = suggestProfile('ABC123-STR-DWG-0001_R01.pdf');
    expect(p.segmenti.map(s => s.campo)).toEqual(['commessa', 'disciplina', 'tipo', 'progressivo', 'rev']);
    expect(parseWithProfile('ABC123-STR-DWG-0001_R01.pdf', p)?.rev).toBe('R01');
  });
});

describe('ordine delle revisioni', () => {
  it('confronto naturale', () => {
    expect(compareRev('R2', 'R10')).toBeLessThan(0);
    expect(compareRev('A', 'B')).toBeLessThan(0);
    expect(compareRev('01', '02')).toBeLessThan(0);
    expect(compareRev('r01', 'R01')).toBe(0);
  });
});
