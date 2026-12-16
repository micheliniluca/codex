// Risposta del cliente a documenti consegnati: un pacchetto (cartella) con, per ogni documento commentato,
// il PDF timbrato/commentato ed eventuali allegati, più un report con revisione ed esito di approvazione.
// La cartella viene solo letta: Codex non modifica né sposta i documenti.
import JSZip from 'jszip';
import type { CodexEvent, FileRef, NamingProfile, SpedizioneData, SpedizioneItem, Voce } from './model';
import { parseName } from './naming';
import { parseShipmentFolderName, sortFiles } from './shipment';
import { normCodice } from './state';

/** Riga del report di risposta: revisione ed esito per codice. */
export interface RigaReport { rev: string; esito: string }

export interface RispostaItem {
  voce: Voce;
  rev: string;
  esito: string;
  files: FileRef[];
  /** Da dove viene la revisione: report, nome del file o ultima revisione consegnata. */
  origineRev: 'report' | 'nome' | 'ultima';
}

export interface RispostaProposal {
  data: SpedizioneData;
  items: RispostaItem[];
  /** File non abbinati a un documento consegnato (report, e-mail, trasmissione…): allegati della spedizione. */
  allegati: FileRef[];
  /** Report trovato nel pacchetto (nome del file), se c'è. */
  report: string;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const COL_CODICE = /^(name|code|codice|document|document (no|number|code)|doc\.? ?(no|n)\.?|n\.? ?documento|numero documento|elaborato)$/;
const COL_REV = /^(rev|rev\.|revision|revisione|rev\. ?no\.?)$/;
const COL_ESITO = /(approval|approvazione|esito|review (status|code)|status code)/;

/**
 * Righe del report → revisione ed esito per codice. Cerca la riga d'intestazione con una colonna del codice
 * (Name, Document no., Codice…), una della revisione e una dell'esito (Approval Status, Esito…).
 */
export function righeReport(tabelle: string[][][]): Map<string, RigaReport> {
  const out = new Map<string, RigaReport>();
  for (const righe of tabelle) {
    for (let r = 0; r < Math.min(righe.length, 20); r++) {
      const hdr = righe[r].map(c => norm(String(c ?? '')));
      const ic = hdr.findIndex(c => COL_CODICE.test(c));
      const ie = hdr.findIndex(c => COL_ESITO.test(c));
      if (ic < 0 || ie < 0) continue;
      const ir = hdr.findIndex(c => COL_REV.test(c));
      for (const riga of righe.slice(r + 1)) {
        const codice = String(riga[ic] ?? '').trim();
        if (!codice) continue;
        out.set(normCodice(codice), { rev: ir >= 0 ? String(riga[ir] ?? '').trim() : '', esito: String(riga[ie] ?? '').trim() });
      }
      break;
    }
  }
  return out;
}

/** Tabelle di un documento Word (.docx): celle come testo, righe come elenchi. */
export async function tabelleDocx(data: ArrayBuffer): Promise<string[][][]> {
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const testo = (el: Element) => [...el.getElementsByTagNameNS(W, 'p')].map(p => [...p.getElementsByTagNameNS(W, 't')].map(t => t.textContent ?? '').join('')).join(' ').trim();
  return [...doc.getElementsByTagNameNS(W, 'tbl')].map(tbl =>
    [...tbl.getElementsByTagNameNS(W, 'tr')].map(tr => [...tr.getElementsByTagNameNS(W, 'tc')].map(testo)));
}

/** Il codice (di una voce in uscita) che compare all'inizio di un nome: "ABC10002", "ABC10002_20261210_…", "ABC10002.pdf.pdf". */
function codiceIn(nome: string, codici: string[]): string | null {
  const n = normCodice(nome);
  // il più lungo per primo: "ABC10" non deve vincere su "ABC1001"
  for (const c of codici) if (n === c || (n.startsWith(c) && !/[A-Z0-9]/.test(n[c.length]))) return c;
  return null;
}

/** PDF timbrato/commentato per primo (di solito in una sottocartella con data e ora), poi gli altri PDF e i nativi. */
function ordinaRisposta(a: FileRef, b: FileRef): number {
  const t = (f: FileRef) => (f.ext === 'pdf' && /[_-]\d{8}[_-]\d{6,}/.test(f.path) ? 0 : 1);
  return t(a) - t(b) || sortFiles(a, b);
}

/**
 * Proposta di registrazione di un pacchetto di risposta. I file vengono abbinati alle voci in uscita dal codice
 * nel nome di una cartella o del file; revisione ed esito vengono dal report, se c'è, poi dal nome del file,
 * altrimenti si propone l'ultima revisione consegnata. Le copie identiche (stesso nome e dimensione) contano una volta sola.
 */
export function proposeRisposta(
  cartella: string, files: FileRef[], voci: Iterable<Voce>, profili: NamingProfile[], report: Map<string, RigaReport>, nomeReport = '', controparte = '',
): RispostaProposal {
  const info = parseShipmentFolderName(cartella.split('\\').pop() ?? cartella);
  const perCodice = new Map<string, Voce>();
  for (const v of voci) if (v.direzione === 'uscita' && v.codice.trim()) perCodice.set(normCodice(v.codice), v);
  const codici = [...perCodice.keys()].sort((a, b) => b.length - a.length);
  const gruppi = new Map<string, { voce: Voce; files: FileRef[]; revNome: string }>();
  const allegati: FileRef[] = [];
  const base = cartella.split('\\').length;
  for (const f of files) {
    const parti = f.path.split('\\').slice(base);
    let codice: string | null = null;
    for (const p of parti) { codice = codiceIn(p, codici); if (codice) break; }
    if (!codice) { allegati.push(f); continue; }
    let g = gruppi.get(codice);
    if (!g) { g = { voce: perCodice.get(codice)!, files: [], revNome: '' }; gruppi.set(codice, g); }
    const pn = parseName(f.name, profili);
    if (pn.profilo && pn.rev && !g.revNome) g.revNome = pn.rev;
    // stessa copia del file in un'altra sottocartella (es. il pacchetto ripetuto dentro la trasmissione): una sola volta
    const doppio = g.files.findIndex(x => x.name.toLowerCase() === f.name.toLowerCase() && x.size === f.size);
    if (doppio < 0) g.files.push(f);
    else if (f.path.length < g.files[doppio].path.length) g.files[doppio] = f;
  }
  const items: RispostaItem[] = [...gruppi.entries()].map(([codice, g]) => {
    const r = report.get(codice);
    const rev = r?.rev || g.revNome || g.voce.ultimaRev;
    const origineRev: RispostaItem['origineRev'] = r?.rev ? 'report' : g.revNome ? 'nome' : 'ultima';
    return { voce: g.voce, rev, esito: r?.esito ?? '', files: g.files.sort(ordinaRisposta), origineRev };
  }).sort((a, b) => a.voce.codice.localeCompare(b.voce.codice, 'it'));
  // allegati: anche qui le copie identiche nella cartella della trasmissione contano una volta sola
  const unici = new Map<string, FileRef>();
  for (const f of allegati) {
    const k = `${f.name.toLowerCase()}|${f.size}`;
    const x = unici.get(k);
    if (!x || f.path.length < x.path.length) unici.set(k, f);
  }
  return {
    data: { data: info.data, direzione: 'ingresso', controparte: info.controparte || controparte, oggetto: info.oggetto, cartella, note: '', risposta: true },
    items, allegati: [...unici.values()].sort(sortFiles), report: nomeReport,
  };
}

/** Eventi del journal per una risposta: una spedizione in ingresso con gli item sulle voci in uscita. */
export function rispostaEvents(p: RispostaProposal, newId: () => string, aggiornaStato: boolean): CodexEvent[] {
  const events: CodexEvent[] = [];
  const items: SpedizioneItem[] = p.items.filter(i => i.rev).map(i => ({ voceId: i.voce.id, rev: i.rev, files: i.files, ...(i.esito ? { esito: i.esito } : {}) }));
  events.push({ type: 'spedizione', id: newId(), data: { ...p.data, direzione: 'ingresso', risposta: true }, items, allegati: p.allegati });
  // lo stato della voce segue l'esito, se la risposta riguarda la sua ultima revisione (resta modificabile a mano)
  if (aggiornaStato) {
    for (const i of p.items) {
      if (i.esito && i.rev && i.rev.toUpperCase() === i.voce.ultimaRev.toUpperCase() && i.esito !== i.voce.stato) {
        events.push({ type: 'voce', id: i.voce.id, fields: { stato: i.esito } });
      }
    }
  }
  return events;
}
