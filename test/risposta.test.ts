import { describe, expect, it } from 'vitest';
import { buildState } from '../src/state';
import { proposeRisposta, righeReport, rispostaEvents } from '../src/risposta';
import type { CodexEvent, FileRef, JournalEntry, NamingProfile } from '../src/model';

const profili: NamingProfile[] = [{ nome: 'p', modo: 'schema', separatori: '', segmenti: [], regex: '', schema: '{codice}-{rev}[_{parte}]' }];
const file = (path: string, size = 100): FileRef => {
  const name = path.split('\\').pop()!;
  return { path, name, ext: name.split('.').pop()!.toLowerCase(), size, mtime: 0 };
};
let n = 0;
const entry = (events: CodexEvent[], at = '2026-12-01T10:00:00Z'): JournalEntry => ({ id: 'e' + ++n, at, user: 'u', events });

/** Due documenti consegnati in Rev A, uno anche in Rev B. */
function progetto(): JournalEntry[] {
  return [entry([
    { type: 'voce', id: 'v1', fields: { codice: 'ABC10001', direzione: 'uscita', stato: '' } },
    { type: 'voce', id: 'v2', fields: { codice: 'ABC10002', direzione: 'uscita', stato: 'Preliminary (PRE)' } },
    { type: 'voce', id: 'v3', fields: { codice: 'ABC10C90', direzione: 'uscita' } },
    { type: 'spedizione', id: 's1', data: { data: '2026-12-01', direzione: 'uscita', controparte: 'CLI', oggetto: 'Prima emissione', cartella: 'Consegne\\20261201_CLI', note: '' },
      items: [{ voceId: 'v1', rev: 'A', files: [file('Consegne\\20261201_CLI\\ABC10001-A.pdf')] }, { voceId: 'v2', rev: 'A', files: [] }, { voceId: 'v3', rev: 'A', files: [] }], allegati: [] },
  ]), entry([
    { type: 'spedizione', id: 's2', data: { data: '2026-12-05', direzione: 'uscita', controparte: 'CLI', oggetto: 'Rev B', cartella: 'Consegne\\20261205_CLI', note: '' },
      items: [{ voceId: 'v1', rev: 'B', files: [file('Consegne\\20261205_CLI\\ABC10001-B.pdf')] }], allegati: [] },
  ], '2026-12-05T10:00:00Z')];
}

const C = 'Ricevuti\\20261211_CLI-COMMENTS';
const pacchetto = [
  file(`${C}\\Transmittal 006.msg`),
  file(`${C}\\Report 006.docx`),
  file(`${C}\\ABC10001\\ABC10001_20261210_151355750\\ABC10001.pdf.pdf`, 900),
  file(`${C}\\ABC10002\\ABC10002.pdf.pdf`, 500),
  file(`${C}\\ABC10002\\ABC10002.zip`, 700),
  file(`${C}\\ABC10002\\ABC10002_20261210_151950437\\ABC10002.pdf.pdf`, 510),
  // lo stesso pacchetto ripetuto dentro la cartella della trasmissione
  file(`${C}\\TRASM_006\\ABC10002\\ABC10002.zip`, 700),
  file(`${C}\\TRASM_006\\ABC10002\\ABC10002_20261210_151950437\\ABC10002.pdf.pdf`, 510),
  file(`${C}\\ABC10C90\\ABC10C90.zip`, 300),
  file(`${C}\\TRASM_006\\Report 006.docx`),
];

describe('report di risposta', () => {
  it('trova codice, revisione ed esito dalle intestazioni', () => {
    const m = righeReport([[
      ['Transmittal 006'],
      ['Name', 'Group', 'Title', 'Revision', 'Status', 'Rev Date', 'Approval Status'],
      ['ABC10001', '10', 'Pianta', 'A', 'PRE', '10-12-2026', 'RVC - Reviewed with Comments'],
      ['abc10002 ', '10', 'Sezioni', 'A', 'PRE', '10-12-2026', 'RV - Reviewed'],
      ['', '', '', '', '', '', ''],
    ]]);
    expect(m.get('ABC10001')).toEqual({ rev: 'A', esito: 'RVC - Reviewed with Comments' });
    expect(m.get('ABC10002')).toEqual({ rev: 'A', esito: 'RV - Reviewed' });
    expect(m.size).toBe(2);
  });

  it('ignora le tabelle senza colonna dell\'esito', () => {
    expect(righeReport([[['Name', 'Revision'], ['ABC10001', 'A']]]).size).toBe(0);
  });
});

describe('proposta di risposta', () => {
  const s = buildState(progetto());
  const report = new Map([['ABC10001', { rev: 'A', esito: 'RVC - Reviewed with Comments' }], ['ABC10002', { rev: 'A', esito: 'RV - Reviewed' }]]);

  it('abbina i file ai documenti consegnati dal nome della cartella o del file, senza doppioni', () => {
    const p = proposeRisposta(C, pacchetto, s.voci.values(), profili, report, 'Report 006.docx');
    expect(p.data).toMatchObject({ data: '2026-12-11', direzione: 'ingresso', risposta: true });
    const per = new Map(p.items.map(i => [i.voce.codice, [i.rev, i.esito, i.origineRev]]));
    expect(Object.fromEntries(per)).toEqual({
      ABC10001: ['A', 'RVC - Reviewed with Comments', 'report'],
      ABC10002: ['A', 'RV - Reviewed', 'report'],
      ABC10C90: ['A', '', 'ultima'],
    });
    const f2 = p.items.find(i => i.voce.codice === 'ABC10002')!.files.map(f => f.path);
    expect(f2).toHaveLength(3);
    // prima il PDF timbrato (sottocartella con data e ora), le copie nella trasmissione non contano
    expect(f2[0]).toBe(`${C}\\ABC10002\\ABC10002_20261210_151950437\\ABC10002.pdf.pdf`);
    expect(f2.some(x => x.includes('TRASM_006'))).toBe(false);
    expect(p.allegati.map(f => f.path)).toEqual([`${C}\\Report 006.docx`, `${C}\\Transmittal 006.msg`]);
    expect(p.items.map(i => i.voce.codice)).toEqual(['ABC10001', 'ABC10002', 'ABC10C90']);
  });

  it('senza report propone l\'ultima revisione consegnata', () => {
    const p = proposeRisposta(C, pacchetto, s.voci.values(), profili, new Map());
    expect(p.items.find(i => i.voce.codice === 'ABC10001')).toMatchObject({ rev: 'B', esito: '', origineRev: 'ultima' });
  });

  it('l\'esito resta sulla revisione commentata, con la data di ricezione dei commenti', () => {
    const p = proposeRisposta(C, pacchetto, s.voci.values(), profili, report, '', 'CLI');
    const ev = rispostaEvents(p, (() => { let i = 0; return () => 'r' + ++i; })());
    // solo la spedizione di risposta: nessun cambio allo stato delle voci
    expect(ev.map(e => e.type)).toEqual(['spedizione']);
    const s2 = buildState([...progetto(), entry(ev, '2026-12-11T09:00:00Z')]);
    const v1 = s2.voci.get('v1')!, v2 = s2.voci.get('v2')!;
    // Rev A di v1 commentata, Rev B (ultima) non ancora: la voce non ha esito e lo stato non cambia
    expect(v1.revisioni.find(r => r.rev === 'A')!.risposte).toMatchObject([{ data: '2026-12-11', esito: 'RVC - Reviewed with Comments', controparte: 'CLI' }]);
    expect(v1.revisioni.find(r => r.rev === 'B')!.risposte).toEqual([]);
    expect([v1.esito, v1.dataEsito, v1.stato]).toEqual(['', '', '']);
    // le date di consegna non cambiano
    expect(v1.dataReale).toBe('2026-12-01');
    expect(v1.revisioni.map(r => r.rev)).toEqual(['A', 'B']);
    // v2: ultima revisione commentata → esito e data; lo stato del documento (nostro) resta distinto
    expect([v2.esito, v2.dataEsito, v2.stato]).toEqual(['RV - Reviewed', '2026-12-11', 'Preliminary (PRE)']);
    expect(v2.revisioni[0].filesCorrenti).toEqual([]);
    expect(v2.revisioni[0].risposte[0].files).toHaveLength(3);
    // una nuova risposta sulla stessa revisione diventa quella valida
    const nuova = entry([{ type: 'spedizione', id: 'r9', data: { data: '2026-12-20', direzione: 'ingresso', controparte: 'CLI', oggetto: 'Riesame', cartella: 'Ricevuti\\x', note: '', risposta: true },
      items: [{ voceId: 'v2', rev: 'A', files: [], esito: 'RVC - Reviewed with Comments' }], allegati: [] }], '2026-12-20T09:00:00Z');
    const s3 = buildState([...progetto(), entry(ev, '2026-12-11T09:00:00Z'), nuova]);
    expect([s3.voci.get('v2')!.esito, s3.voci.get('v2')!.dataEsito]).toEqual(['RVC - Reviewed with Comments', '2026-12-20']);
  });
});
