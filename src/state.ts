// Ricostruzione dello stato dal journal (funzioni pure, testabili).
import type { CodexEvent, Fase, FaseStato, JournalEntry, Puntualita, Revisione, Spedizione, SpedizioneItem, Storia, Voce, VoceData } from './model';
import { VOCE_VUOTA } from './model';
import { compareRev } from './naming';

export interface State {
  voci: Map<string, Voce>;
  spedizioni: Map<string, Spedizione>;
  /** Abbinamenti manuali consegna → fase: chiave "spedizioneId|voceId", valore id della fase ("" = automatico). */
  abbinamenti: Map<string, string>;
}

/** Ordine canonico: per istante, poi per id del file (uguale su tutti i client). */
export function sortEntries(entries: JournalEntry[]): JournalEntry[] {
  return [...entries].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const ETICHETTE: Record<keyof VoceData, string> = {
  codice: 'Codice', direzione: 'Direzione', titolo: 'Titolo', area: 'Area', pacchetto: 'Pacchetto',
  dataPrevista: 'Data prevista', dataConcordata: 'Data concordata', stato: 'Stato', note: 'Note', tag: 'Tag', campi: 'Campi', fasi: 'Fasi',
};

function fmt(v: unknown): string {
  if (Array.isArray(v)) return v.join(', ') || '—';
  if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}=${x}`).join(', ') || '—';
  const s = String(v ?? '');
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s || '—';
}

/** Fasi in breve, per lo storico: "Preliminary (PRE) 27/10/2026, Final (FIN) 29/12/2026". */
export function fmtFasi(fasi: Fase[]): string {
  return fasi.map(f => [f.nome || f.descrizione || 'fase', fmt(f.dataConcordata || f.dataPrevista)].join(' ')).join(', ') || '—';
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
}

function nuovaVoce(id: string): Voce {
  return {
    ...structuredClone(VOCE_VUOTA), id, revisioni: [], ultimaRev: '', dataReale: '', dataUltimaRev: '',
    scadenza: '', puntualita: '', giorniRitardo: null, esito: '', dataEsito: '', storico: [],
    fasiStato: [], fasiEff: [], fasiDaColonne: false, prossimaConsegna: '', fase: '', previstaCorrente: '', concordataCorrente: '',
  };
}

function revisione(v: Voce, rev: string): Revisione {
  let r = v.revisioni.find(x => x.rev.toUpperCase() === rev.toUpperCase());
  if (!r) { r = { rev, data: '', note: '', files: [], filesCorrenti: [], spedizioni: [], risposte: [] }; v.revisioni.push(r); }
  return r;
}

function addStoria(v: Voce | undefined, e: JournalEntry, testo: string): void {
  if (v) v.storico.push({ at: e.at, user: e.user, testo: e.descrizione ? `${testo} (${e.descrizione})` : testo } as Storia);
}

function apply(s: State, ev: CodexEvent, e: JournalEntry): void {
  switch (ev.type) {
    case 'annulla': return;
    case 'voce': {
      let v = s.voci.get(ev.id);
      const nuova = !v;
      if (!v) { v = nuovaVoce(ev.id); s.voci.set(ev.id, v); }
      const cambi: string[] = [];
      for (const [k, val] of Object.entries(ev.fields) as [keyof VoceData, unknown][]) {
        if (k === 'campi') {
          // campi aggiuntivi: si aggiornano solo le chiavi indicate (valore vuoto = cancellato),
          // così due utenti che modificano colonne diverse non si sovrascrivono
          for (const [ck, cv] of Object.entries((val ?? {}) as Record<string, string>)) {
            const prima = v.campi[ck] ?? '';
            if (prima === cv) continue;
            if (!nuova) cambi.push(`${ck}: ${prima || '—'} → ${cv || '—'}`);
            if (cv) v.campi[ck] = cv; else delete v.campi[ck];
          }
          continue;
        }
        if (val === undefined || same(v[k], val)) continue;
        if (!nuova) cambi.push(k === 'fasi' ? `Fasi: ${fmtFasi(v.fasi)} → ${fmtFasi(val as Fase[])}` : `${ETICHETTE[k] ?? k}: ${fmt(v[k])} → ${fmt(val)}`);
        (v as unknown as Record<string, unknown>)[k] = structuredClone(val);
      }
      if (nuova) addStoria(v, e, 'Voce creata');
      else if (cambi.length) addStoria(v, e, cambi.join('; '));
      return;
    }
    case 'voce-rimossa':
      s.voci.delete(ev.id);
      return;
    case 'spedizione': {
      if (s.spedizioni.has(ev.id)) return;
      s.spedizioni.set(ev.id, {
        ...structuredClone(ev.data), id: ev.id, items: structuredClone(ev.items), allegati: structuredClone(ev.allegati),
        registrataDa: e.user, registrataIl: e.at, entryId: e.id,
      });
      return;
    }
    case 'spedizione-modificata': {
      const sp = s.spedizioni.get(ev.id);
      if (sp) Object.assign(sp, structuredClone(ev.fields));
      return;
    }
    case 'spedizione-rimossa':
      s.spedizioni.delete(ev.id);
      return;
    case 'abbina-fase': {
      s.abbinamenti.set(`${ev.spedizioneId}|${ev.voceId}`, ev.fase);
      const v = s.voci.get(ev.voceId), sp = s.spedizioni.get(ev.spedizioneId);
      const f = v?.fasi.find(x => x.id === ev.fase);
      if (v && sp) addStoria(v, e, `Consegna del ${fmt(sp.data)} abbinata ${f ? 'alla fase ' + (f.nome || f.descrizione || 'senza nome') : 'automaticamente (fase con la scadenza più vicina)'}`);
      return;
    }
    case 'revisione': {
      const v = s.voci.get(ev.voceId);
      if (!v) return;
      const r = revisione(v, ev.rev);
      const cambi: string[] = [];
      if (ev.fields.data !== undefined && ev.fields.data !== r.data) { cambi.push(`data ${fmt(r.data)} → ${fmt(ev.fields.data)}`); r.data = ev.fields.data; }
      if (ev.fields.note !== undefined && ev.fields.note !== r.note) { cambi.push('note aggiornate'); r.note = ev.fields.note; }
      if (cambi.length) addStoria(v, e, `Rev ${ev.rev}: ${cambi.join('; ')}`);
      return;
    }
  }
}

/** Giorni tra due date ISO (b - a). */
export function giorni(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

/** Collega le spedizioni alle revisioni e calcola le grandezze derivate. */
function derive(s: State, oggi: string, colonneFase: ColonnaFase[]): void {
  const sped = [...s.spedizioni.values()].sort((a, b) => a.data.localeCompare(b.data) || a.registrataIl.localeCompare(b.registrataIl));
  /** Consegne (o ricezioni) di ogni voce, in ordine di data: servono per le fasi. */
  const consegne = new Map<string, { sp: Spedizione; it: SpedizioneItem }[]>();
  for (const sp of sped) {
    if (sp.annullata) continue;
    for (const it of sp.items) {
      const v = s.voci.get(it.voceId);
      if (!v) continue;
      const r = revisione(v, it.rev);
      if (!sp.risposta) { const l = consegne.get(v.id) ?? []; l.push({ sp, it }); consegne.set(v.id, l); }
      if (sp.risposta) {
        // commenti del cliente: non cambiano date e file della revisione consegnata
        r.risposte.push({ spedizioneId: sp.id, data: sp.data, esito: it.esito ?? '', controparte: sp.controparte, files: it.files });
        v.storico.push({ at: sp.registrataIl, user: sp.registrataDa, testo: `Rev ${it.rev}: risposta del cliente del ${fmt(sp.data)}${it.esito ? ' – ' + it.esito : ''}${sp.controparte ? ' (' + sp.controparte + ')' : ''}` });
        continue;
      }
      if (!r.data || sp.data < r.data) r.data = sp.data;
      r.spedizioni.push(sp.id);
      const known = new Set(r.files.map(f => f.path.toLowerCase()));
      for (const f of it.files) if (!known.has(f.path.toLowerCase())) r.files.push(f);
      if (it.files.length) r.filesCorrenti = [...it.files];
      v.storico.push({ at: sp.registrataIl, user: sp.registrataDa, testo: `Rev ${it.rev} ${sp.direzione === 'uscita' ? 'consegnata' : 'ricevuta'} il ${fmt(sp.data)}${sp.controparte ? (sp.direzione === 'uscita' ? ' a ' : ' da ') + sp.controparte : ''} – ${sp.oggetto}` });
    }
  }
  for (const v of s.voci.values()) {
    v.revisioni.sort((a, b) => compareRev(a.rev, b.rev));
    const date = v.revisioni.map(r => r.data).filter(Boolean).sort();
    v.dataReale = date[0] ?? '';
    const ultima = v.revisioni[v.revisioni.length - 1];
    v.ultimaRev = ultima?.rev ?? '';
    v.dataUltimaRev = ultima?.data ?? '';
    const risposta = ultima?.risposte[ultima.risposte.length - 1];
    v.esito = risposta?.esito ?? '';
    v.dataEsito = risposta?.data ?? '';
    v.fasiEff = v.fasi.length ? v.fasi : fasiDaColonne(v, colonneFase);
    v.fasiDaColonne = !v.fasi.length && v.fasiEff.length > 0;
    calcolaFasi(v, consegne.get(v.id) ?? [], s.abbinamenti, oggi);
    v.storico.sort((a, b) => a.at.localeCompare(b.at));
  }
}

/** Colonna data che fa da scadenza di una fase di consegna. */
export interface ColonnaFase { chiave: string; nome: string }

/** Colonne di fase dalla configurazione del progetto. */
export function colonneFase(colonne: { chiave: string; nome: string; tipo: string; fase?: boolean }[] = []): ColonnaFase[] {
  return colonne.filter(c => c.tipo === 'data' && c.fase).map(c => ({ chiave: c.chiave, nome: c.nome }));
}

/** Fasi dalle colonne data di fase compilate (id "col:<chiave>", stabile per gli abbinamenti). */
export function fasiDaColonne(v: Pick<VoceData, 'campi'>, colonne: ColonnaFase[]): Fase[] {
  return colonne
    .filter(c => /^\d{4}-\d{2}-\d{2}$/.test(v.campi[c.chiave] ?? ''))
    .map(c => ({ id: 'col:' + c.chiave, nome: c.nome, descrizione: '', dataPrevista: v.campi[c.chiave], dataConcordata: '' }));
}

/** Fasi della voce: quelle indicate, oppure una sola implicita (id "") con le date della voce. */
export function fasiDi(v: Pick<VoceData, 'fasi' | 'dataPrevista' | 'dataConcordata'>): Fase[] {
  return v.fasi.length ? v.fasi : [{ id: '', nome: '', descrizione: '', dataPrevista: v.dataPrevista, dataConcordata: v.dataConcordata }];
}

/**
 * Fase a cui va una consegna senza abbinamento: quella con la scadenza più vicina alla data della consegna
 * (a parità, la prima). Così il nuovo invio di una preliminary dopo i commenti non chiude la final.
 */
export function faseVicina<F extends Pick<Fase, 'dataPrevista' | 'dataConcordata'>>(fasi: F[], data: string): F | undefined {
  let best: F | undefined, dist = Infinity;
  for (const f of fasi) {
    const sc = f.dataConcordata || f.dataPrevista;
    if (!sc) continue;
    const d = Math.abs(giorni(sc, data));
    if (d < dist) { dist = d; best = f; }
  }
  return best ?? fasi[0];
}

function puntualitaFase(f: FaseStato, oggi: string): void {
  if (f.consegna) {
    if (f.scadenza && f.consegna > f.scadenza) { f.puntualita = 'IN RITARDO'; f.giorniRitardo = giorni(f.scadenza, f.consegna); }
    else f.puntualita = 'IN TEMPO';
  } else if (f.scadenza) {
    if (oggi > f.scadenza) { f.puntualita = 'MANCANTE'; f.giorniRitardo = giorni(f.scadenza, oggi); }
    else f.puntualita = 'NON ANCORA DOVUTO';
  }
}

/** Abbina le consegne alle fasi e calcola scadenza, fase corrente e puntualità della voce. */
function calcolaFasi(v: Voce, cons: { sp: Spedizione; it: SpedizioneItem }[], abbinamenti: Map<string, string>, oggi: string): void {
  const fs: FaseStato[] = (v.fasiEff.length ? v.fasiEff : fasiDi(v)).map(f => ({ ...f, scadenza: f.dataConcordata || f.dataPrevista, consegna: '', rev: '', spedizioneId: '', puntualita: '', giorniRitardo: null }));
  const segna = (f: FaseStato | undefined, data: string, rev: string, spId: string) => {
    if (f && data && (!f.consegna || data < f.consegna)) { f.consegna = data; f.rev = rev; f.spedizioneId = spId; }
  };
  if (!v.fasiEff.length) {
    // una sola scadenza: vale la prima consegna (anche una revisione con data inserita a mano)
    segna(fs[0], v.dataReale, v.revisioni.find(r => r.data === v.dataReale)?.rev ?? '', v.revisioni.find(r => r.data === v.dataReale)?.spedizioni[0] ?? '');
  } else {
    for (const { sp, it } of cons) {
      const scelta = abbinamenti.get(`${sp.id}|${v.id}`) ?? it.fase;
      segna(fs.find(f => scelta && f.id === scelta) ?? faseVicina(fs, sp.data), sp.data, it.rev, sp.id);
    }
    // revisioni registrate a mano, senza spedizione
    for (const r of v.revisioni) if (r.data && !r.spedizioni.length) segna(faseVicina(fs, r.data), r.data, r.rev, '');
  }
  const na = v.stato.toUpperCase() === 'N/A';
  if (!na) for (const f of fs) puntualitaFase(f, oggi);
  fs.sort((a, b) => (a.scadenza || '9999').localeCompare(b.scadenza || '9999'));
  v.fasiStato = fs;
  const aperta = fs.find(f => !f.consegna && f.scadenza);
  const ultima = [...fs].reverse().find(f => f.scadenza) ?? fs[fs.length - 1];
  const corrente = aperta ?? ultima;
  v.scadenza = corrente?.scadenza ?? '';
  v.fase = v.fasiEff.length ? (corrente?.nome || corrente?.descrizione || '') : '';
  v.prossimaConsegna = na ? '' : aperta?.scadenza ?? '';
  v.previstaCorrente = corrente?.dataPrevista ?? '';
  v.concordataCorrente = corrente?.dataConcordata ?? '';
  let p: Puntualita = '';
  let gg: number | null = null;
  if (na) p = '';
  else if (aperta) { p = aperta.puntualita; gg = aperta.giorniRitardo; }
  else if (fs.some(f => f.consegna)) {
    const tardi = fs.filter(f => f.puntualita === 'IN RITARDO');
    p = tardi.length ? 'IN RITARDO' : 'IN TEMPO';
    gg = tardi.length ? Math.max(...tardi.map(f => f.giorniRitardo ?? 0)) : null;
  }
  v.puntualita = p;
  v.giorniRitardo = gg;
}

/** Fase proposta per una nuova consegna della voce alla data indicata. */
export function faseProposta(v: Voce, data: string): Fase | undefined {
  return v.fasiEff.length ? faseVicina(v.fasiEff, data) : undefined;
}

export function todayIso(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Voci citate da un evento (create, modificate, consegnate…). */
function vociDi(ev: CodexEvent): string[] {
  switch (ev.type) {
    case 'voce': case 'voce-rimossa': return [ev.id];
    case 'spedizione': return ev.items.map(i => i.voceId);
    case 'revisione': case 'abbina-fase': return [ev.voceId];
    default: return [];
  }
}

/** File del journal annullati: per ognuno vale l'ultimo annulla/ripristina, in ordine canonico. */
export function annullati(entries: JournalEntry[]): Map<string, { da: string; il: string }> {
  const out = new Map<string, { da: string; il: string }>();
  for (const e of sortEntries(entries)) for (const ev of e.events) {
    if (ev.type !== 'annulla') continue;
    if (ev.annullata) out.set(ev.entryId, { da: e.user, il: e.at }); else out.delete(ev.entryId);
  }
  return out;
}

export function buildState(entries: JournalEntry[], oggi = todayIso(), colonne: ColonnaFase[] = []): State {
  const s: State = { voci: new Map(), spedizioni: new Map(), abbinamenti: new Map() };
  const ordinati = sortEntries(entries);
  const annullate = annullati(ordinati);
  // voci ancora usate da registrazioni valide: se le aveva create una registrazione annullata, si tengono
  // (solo i dati con cui erano state create), altrimenti quelle registrazioni resterebbero senza voce
  const usate = new Set<string>();
  for (const e of ordinati) if (!annullate.has(e.id)) for (const ev of e.events) for (const id of vociDi(ev)) usate.add(id);
  for (const e of ordinati) {
    const ann = annullate.get(e.id);
    for (const ev of e.events) {
      if (!ann) { apply(s, ev, e); continue; }
      if (ev.type === 'voce' && !s.voci.has(ev.id) && usate.has(ev.id)) apply(s, ev, e);
      // la spedizione annullata resta in elenco, segnata, per poterla ripristinare
      if (ev.type === 'spedizione' && !s.spedizioni.has(ev.id)) {
        apply(s, ev, e);
        s.spedizioni.get(ev.id)!.annullata = ann;
      }
    }
  }
  // nello storico delle voci coinvolte: chi ha annullato o ripristinato e quando
  const perId = new Map(ordinati.map(e => [e.id, e]));
  for (const e of ordinati) for (const ev of e.events) {
    if (ev.type !== 'annulla') continue;
    const t = perId.get(ev.entryId);
    if (!t) continue;
    const quando = new Date(t.at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
    const testo = `${ev.annullata ? 'Annullata' : 'Ripristinata'} la registrazione del ${quando} di ${t.user}${t.descrizione ? ' – ' + t.descrizione : ''}`;
    for (const id of new Set(t.events.flatMap(vociDi))) {
      const v = s.voci.get(id);
      if (v) v.storico.push({ at: e.at, user: e.user, testo });
    }
  }
  derive(s, oggi, colonne);
  return s;
}

/** Indice codice → voce (per direzione), per abbinare file e righe Excel. */
export function indexByCodice(voci: Iterable<Voce>, direzione?: string): Map<string, Voce> {
  const m = new Map<string, Voce>();
  for (const v of voci) if (!direzione || v.direzione === direzione) m.set(normCodice(v.codice), v);
  return m;
}

export function normCodice(c: string): string {
  return c.trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * Voce attesa entro `gg` giorni da oggi (oggi e il giorno `gg` compresi): non ancora consegnata/ricevuta, non N/A,
 * con scadenza (concordata o prevista) tra oggi e oggi + gg. Le scadute (MANCANTE) sono gestite a parte da `scaduta`.
 */
export function inScadenza(v: Pick<Voce, 'puntualita' | 'scadenza'>, oggi: string, gg: number): boolean {
  return gg > 0 && v.puntualita === 'NON ANCORA DOVUTO' && !!v.scadenza && giorni(oggi, v.scadenza) <= gg;
}

/** Voce ancora da consegnare/ricevere con una scadenza: non ancora dovuta o già scaduta. */
export function daFare(v: Pick<Voce, 'puntualita'>): boolean {
  return v.puntualita === 'NON ANCORA DOVUTO' || v.puntualita === 'MANCANTE';
}

/** Voce scaduta: scadenza (concordata o prevista) passata e non ancora consegnata/ricevuta. */
export function scaduta(v: Pick<Voce, 'puntualita'>): boolean {
  return v.puntualita === 'MANCANTE';
}
