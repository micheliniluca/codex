import { describe, expect, it } from 'vitest';
import { isSafeNetworkPath, safeRelPath, validateEntry } from '../src/validate';
import { regexSicura, parseWithProfile } from '../src/naming';
import { zipSafe } from '../src/export';
import { buildState } from '../src/state';

describe('file del registro non fidati', () => {
  const id = '20261202T100000Z_Mario-Rossi_abc123';
  const base = { at: '2026-12-02T10:00:00.000Z', user: 'Mario Rossi' };

  it('tiene solo i campi previsti con il tipo previsto', () => {
    const raw = JSON.parse(`{"at":"${base.at}","user":"${base.user}","events":[{"type":"voce","id":"v1","fields":{
      "codice":"A1","titolo":"ok","dataPrevista":"<b>x</b>","id":"altro","storico":[],"__proto__":{"inquinato":true},
      "tag":["t",1],"campi":{"x":"1","__proto__":"y","n":2},"direzione":"boh"}}]}`);
    const { entry, anomalie } = validateEntry(raw, id);
    expect(anomalie).toEqual([]);
    const ev = entry!.events[0];
    expect(ev).toEqual({ type: 'voce', id: 'v1', fields: { codice: 'A1', titolo: 'ok', tag: ['t'], campi: { x: '1' } } });
    expect(({} as Record<string, unknown>).inquinato).toBeUndefined();
    const v = buildState([entry!]).voci.get('v1')!;
    expect(v.id).toBe('v1');
    expect(Object.getPrototypeOf(v)).toBe(Object.prototype);
  });

  it('scarta eventi sconosciuti e percorsi che escono dalla cartella', () => {
    const raw = { ...base, events: [
      { type: 'cancella-tutto' },
      { type: 'spedizione', id: 's', data: { data: '2026-12-01', direzione: 'uscita', cartella: '..\\..\\Windows' }, items: [
        { voceId: 'v', rev: 'A', files: [{ path: 'C:\\Windows\\x.pdf' }, { path: 'a\\..\\..\\b.pdf' }, { path: 'Consegne\\x.pdf', ext: 'PDF', size: 3 }] },
      ], allegati: [] },
    ] };
    const { entry, anomalie } = validateEntry(raw, id);
    expect(anomalie).toEqual(['1 modifiche non valide ignorate']);
    const sp = entry!.events[0] as Extract<typeof entry extends null ? never : NonNullable<typeof entry>['events'][number], { type: 'spedizione' }>;
    expect(sp.data.cartella).toBe('');
    expect(sp.items[0].files.map(f => [f.path, f.ext])).toEqual([['Consegne\\x.pdf', 'pdf']]);
  });

  it('segnala data o utente diversi dal nome del file', () => {
    expect(validateEntry({ ...base, events: [] }, id).anomalie).toEqual([]);
    expect(validateEntry({ ...base, user: 'Altro', events: [] }, id).anomalie).toContain('l\'utente dichiarato non corrisponde al nome del file');
    expect(validateEntry({ at: '2020-01-01T00:00:00Z', user: base.user, events: [] }, id).anomalie).toContain('la data dichiarata non corrisponde al nome del file');
    expect(validateEntry({ user: 'x', events: [] }, id).entry).toBeNull();
  });

  it('percorsi relativi sicuri', () => {
    expect(safeRelPath('a/b\\c.pdf')).toBe('a\\b\\c.pdf');
    for (const p of ['..\\x', 'a\\..\\x', 'C:\\x', '', 5]) expect(safeRelPath(p)).toBeUndefined();
  });
});

describe('percorso di rete per «Apri con app»', () => {
  it('accetta UNC e lettere di unità', () => {
    for (const p of ['\\\\server\\Progetti', '\\\\srv-01.azienda.local\\Progetti\\CLI-001\\', 'P:\\', 'P:\\Progetti\\CLI 001', 'P:']) expect(isSafeNetworkPath(p), p).toBe(true);
  });
  it('rifiuta comandi, URL e percorsi ambigui', () => {
    for (const p of ['cmd /c calc', 'calc.exe', 'https://x.com/a', 'file://server/x', '\\\\server', '\\\\server\\a\\..\\b', 'P:\\a|b', '\\\\-x\\a', 'C:\\a:b', 'powershell -c "x"'])
      expect(isSafeNetworkPath(p), p).toBe(false);
  });
});

describe('espressioni regolari della codifica', () => {
  it('rifiuta quantificatori annidati e regole troppo lunghe', () => {
    expect(regexSicura(String.raw`(?:\d+_)?(?<codice>[A-Z]{3}\d[0-9A-Z.]*)-(?<rev>[A-Z0-9]{1,2})(?:_(?<parte>\d+))?`)).toBe(true);
    expect(regexSicura('(a+)+$')).toBe(false);
    expect(regexSicura(String.raw`(\w*)*`)).toBe(false);
    expect(regexSicura('(x{1,9}){2,}')).toBe(false);
    expect(regexSicura('a'.repeat(301))).toBe(false);
    expect(parseWithProfile('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!', { nome: 'x', modo: 'regex', separatori: '', segmenti: [], regex: '(?<rev>(a+)+)' })).toBeNull();
  });
});

describe('nomi nello zip', () => {
  it('niente cartelle, risalite o caratteri vietati', () => {
    for (const x of ['../../evil', '..\\..\\evil', '.hidden']) {
      const z = zipSafe(x);
      expect(z.includes('/') || z.includes('\\') || z.includes('..') || z.startsWith('.'), z).toBe(false);
    }
    expect(zipSafe('a\\b/c:d*e')).toBe('a_b_c_d_e');
    expect(zipSafe('DOC1_A')).toBe('DOC1_A');
    expect(zipSafe('Tav. 1.pdf')).toBe('Tav. 1.pdf');
  });
});
