import { describe, expect, it } from 'vitest';
import { campiCodifica, campiVoce, parseName, parseSchema, parseWithProfile, pezziDa, schemaDaPezzi, suggestSchemaProfile, tagliAutomatici } from '../src/naming';
import type { NamingProfile } from '../src/model';

const p: NamingProfile = {
  nome: 'Commessa', modo: 'schema', separatori: '', segmenti: [], regex: '',
  schema: '{commessa}_{progetto:3}{gruppo:2}{disegno:3}-{rev}[_{parte}]',
  fuoriCodice: ['commessa'],
};

describe('codifica a schema', () => {
  it('campi a lunghezza fissa senza separatori', () => {
    const r = parseWithProfile('69042_STA50011-A.pdf', p)!;
    expect(r.codice).toBe('STA50011');
    expect(r.rev).toBe('A');
    expect(r.campi).toEqual({ commessa: '69042', progetto: 'STA', gruppo: '50', disegno: '011' });
  });

  it('parte facoltativa e revisione a due caratteri', () => {
    const r = parseWithProfile('69042_STA50011-B1_2.dwg', p)!;
    expect([r.codice, r.rev, r.campi.parte]).toEqual(['STA50011', 'B1', '2']);
  });

  it('codice con la commessa se non esclusa', () => {
    expect(parseWithProfile('69042_STA50011-A.pdf', { ...p, fuoriCodice: [] })!.codice).toBe('69042_STA50011');
  });

  it('rifiuta i nomi che non rispettano lo schema', () => {
    for (const n of ['69042_STA5011-A.pdf', '69042-STA50011-A.pdf', 'Verbale.pdf', '69042_STA50011-A-B.pdf'])
      expect(parseWithProfile(n, p), n).toBeNull();
  });

  it('maiuscole e minuscole indifferenti', () => {
    expect(parseWithProfile('69042_sta50011-a.pdf', p)!.codice).toBe('sta50011');
  });

  it('errori dello schema', () => {
    expect(parseSchema('{commessa}_{codice}')).toEqual({ errore: 'Manca il campo {rev} (la revisione).' });
    expect('errore' in parseSchema('{a}{a}-{rev}')).toBe(true);
    expect('errore' in parseSchema('{a-b}-{rev}')).toBe(true);
    expect('errore' in parseSchema('[_[{x}]]{rev}')).toBe(true);
    expect('errore' in parseSchema('{rev:0}')).toBe(true);
    expect(parseSchema('{c}-{rev}')).toMatchObject({ campi: ['c', 'rev'] });
  });

  it('i caratteri speciali dello schema sono testo', () => {
    const q: NamingProfile = { ...p, schema: '{a}.(x)+{rev}', fuoriCodice: [] };
    expect(parseWithProfile('AB.(x)+C.pdf', q)).toMatchObject({ codice: 'AB', rev: 'C' });
    expect(parseWithProfile('AB.(xxx)+C.pdf', q)).toBeNull();
  });
});

describe('caratteri in più nel nome', () => {
  const q: NamingProfile = { ...p, schema: '{commessa}_{progetto:3}{gruppo:2}{disegno:3}-{rev}[_{parte}]' };

  it('la parte è solo un numero: aggiunte non previste non vengono scambiate per la parte', () => {
    expect(parseWithProfile('12345_ABC10001-A_1.pdf', q)).toMatchObject({ codice: 'ABC10001', rev: 'A', campi: { parte: '1' } });
    expect(parseWithProfile('12345_ABC10001-A_firmato.pdf', q)).toBeNull();
  });

  it('spazi e parentesi non finiscono nella revisione (copie di Windows)', () => {
    expect(parseWithProfile('12345_ABC10001-A (1).pdf', q)).toBeNull();
    expect(parseWithProfile('12345_ABC10001-A - Copia.pdf', q)).toBeNull();
  });

  it('aggiunte dichiarate nello schema sono riconosciute senza sporcare il codice', () => {
    const r = { ...q, schema: q.schema + '[_{nota}]', fuoriCodice: ['commessa', 'nota'] };
    expect(parseWithProfile('12345_ABC10001-A_firmato.pdf', r)).toMatchObject({ codice: 'ABC10001', rev: 'A', campi: { nota: 'firmato' } });
    expect(parseWithProfile('12345_ABC10001-A_2_firmato.pdf', r)).toMatchObject({ codice: 'ABC10001', rev: 'A', campi: { parte: '2', nota: 'firmato' } });
    const copia = { ...q, schema: q.schema + '[ ({copia})]', fuoriCodice: ['commessa', 'copia'] };
    expect(parseWithProfile('12345_ABC10001-A (1).pdf', copia)).toMatchObject({ codice: 'ABC10001', rev: 'A' });
  });

  it('campo nel codice dopo la revisione: il codice salta la revisione', () => {
    const r = { ...q, schema: q.schema + '[_{nota}]' };
    expect(parseWithProfile('12345_ABC10001-A_1_X2.pdf', r)!.codice).toBe('ABC10001_X2');
  });

  it('variante facoltativa', () => {
    const r = { ...q, schema: '{commessa}_{progetto:3}{gruppo:2}{disegno:3}[{variante:1}]-{rev}[_{parte}]' };
    expect(parseWithProfile('12345_ABC10001B-A.pdf', r)).toMatchObject({ codice: 'ABC10001B', rev: 'A', campi: { variante: 'B' } });
    expect(parseWithProfile('12345_ABC10001-A.pdf', r)).toMatchObject({ codice: 'ABC10001', rev: 'A' });
  });
});

describe('colonne della codifica', () => {
  it('elenca i campi di tutte le codifiche, senza revisione e parte', () => {
    const sepP: NamingProfile = { nome: 's', modo: 'separatori', separatori: '-', regex: '', segmenti: [{ campo: 'fase' }, { campo: '' }, { campo: 'rev' }] };
    const reP: NamingProfile = { nome: 'r', modo: 'regex', separatori: '', segmenti: [], regex: '(?<codice>X\\d+)-(?<rev>\\w)(?:_(?<parte>\\d+))?(?<lotto>L\\d)?' };
    expect(campiCodifica([p, sepP, reP])).toEqual(['commessa', 'progetto', 'gruppo', 'disegno', 'fase', 'lotto']);
  });

  it('campi dal nome del file, altrimenti dal codice', () => {
    expect(campiVoce('ABC10001', ['12345_ABC10001-A_1.pdf'], [p])).toEqual({ commessa: '12345', progetto: 'ABC', gruppo: '10', disegno: '001' });
    // voce della LOD senza file: solo i campi che stanno nel codice
    expect(campiVoce('ABC10002', [], [p])).toEqual({ progetto: 'ABC', gruppo: '10', disegno: '002' });
    expect(campiVoce('Relazione generale', ['Verbale.pdf'], [p])).toEqual({});
    // più file, alcuni senza commessa: i campi si sommano
    const breve: NamingProfile = { ...p, nome: 'breve', schema: '{progetto:3}{gruppo:2}{disegno:3}-{rev}' };
    expect(campiVoce('ABC10001', ['ABC10001-A.pdf', '12345_ABC10001-A.pdf'], [breve, p])).toMatchObject({ commessa: '12345', disegno: '001' });
  });

  it('dal codice solo se la revisione non sta in mezzo', () => {
    const q: NamingProfile = { ...p, schema: '{progetto:3}-{rev}-{disegno:3}', fuoriCodice: [] };
    expect(campiVoce('ABC-001', [], [q])).toEqual({});
  });
});

describe('costruttore dello schema da un esempio', () => {
  it('taglia ai separatori e tra lettere e cifre', () => {
    const es = '69042_STA50011-A';
    const pezzi = pezziDa(es, tagliAutomatici(es));
    expect(pezzi.map(x => x.testo)).toEqual(['69042', '_', 'STA', '50011', '-', 'A']);
    expect(schemaDaPezzi(pezzi, true)).toBe('{commessa}_{campo2:3}{campo3:5}-{rev}[_{parte}]');
  });

  it('un taglio in più divide il gruppo dal disegno e mantiene i nomi scelti', () => {
    const es = '69042_STA50011-A';
    let pezzi = pezziDa(es, tagliAutomatici(es));
    pezzi[2].nome = 'progetto';
    pezzi = pezziDa(es, [...tagliAutomatici(es), 11], pezzi);
    expect(pezzi.map(x => x.testo)).toEqual(['69042', '_', 'STA', '50', '011', '-', 'A']);
    pezzi[3].nome = 'gruppo';
    pezzi[4].nome = 'disegno';
    const schema = schemaDaPezzi(pezzi, true);
    expect(schema).toBe('{commessa}_{progetto:3}{gruppo:2}{disegno:3}-{rev}[_{parte}]');
    expect(parseName('69042_STA50012-C_1.pdf', [{ ...p, schema }])).toMatchObject({ codice: 'STA50012', rev: 'C' });
  });

  it('profilo proposto riconosce l\'esempio da cui nasce', () => {
    const prof = suggestSchemaProfile('69042_STA50011-A.pdf');
    expect(parseWithProfile('69042_STA50011-A.pdf', prof)).toMatchObject({ codice: 'STA50011', rev: 'A' });
  });
});
