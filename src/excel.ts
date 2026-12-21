// Import/export della LOD da/verso Excel.
import * as XLSX from 'xlsx';
import type { ColonnaPersonalizzata, Direzione, ExcelMapping, Fase, FaseStato, Spedizione, Voce, VoceData } from './model';
import { normCodice } from './state';

export type CampoExcel = string;

/** Campi importabili, con le intestazioni che li fanno riconoscere automaticamente. */
export const CAMPI_EXCEL: { campo: CampoExcel; etichetta: string; parole: RegExp }[] = [
  { campo: 'id', etichetta: 'ID Codex', parole: /^id( codex)?$/i },
  { campo: 'codice', etichetta: 'Codice *', parole: /^(document|doc(ument)? ?(no|n°|number|code)?|codice|code|elaborato)$/i },
  { campo: 'titolo', etichetta: 'Titolo', parole: /^(title|titolo|description|descrizione)$/i },
  { campo: 'direzione', etichetta: 'Direzione', parole: /^(direzione|direction|in\/out)$/i },
  { campo: 'area', etichetta: 'Area / tipo', parole: /^(area|doctype name|doc ?type|tipo|disciplina|discipline)$/i },
  { campo: 'pacchetto', etichetta: 'Pacchetto', parole: /^(schedule package|package|pacchetto|doc name|milestone)$/i },
  { campo: 'fase', etichetta: 'Fase di consegna', parole: /^(fase|phase|stage|issue stage|issue phase)$/i },
  { campo: 'dataPrevista', etichetta: 'Data prevista', parole: /^(due date|scheduled date|data prevista|planned date|scadenza|schedule)$/i },
  { campo: 'dataConcordata', etichetta: 'Data concordata', parole: /^(agreed date.*|data concordata|forecast date)$/i },
  // solo lo stato del documento: l'esito di revisione del cliente ("Approval status") è un'altra cosa
  { campo: 'stato', etichetta: 'Stato del documento', parole: /^(stato|status|stato documento|document status)$/i },
  { campo: 'note', etichetta: 'Note', parole: /^(notes?.*|note|commenti|comments)$/i },
  { campo: 'tag', etichetta: 'Tag', parole: /^(tag|tags)$/i },
];

export interface Sheet {
  nome: string;
  righe: unknown[][];
}

export function readWorkbook(data: ArrayBuffer): Sheet[] {
  const wb = XLSX.read(data, { type: 'array', cellDates: true });
  return wb.SheetNames.map(nome => ({
    nome,
    righe: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nome], { header: 1, raw: true, defval: null, blankrows: true }),
  }));
}

/** Riga d'intestazione: tra le prime 20, quella che riconosce più campi (a parità, più celle di testo). */
export function detectHeaderRow(righe: unknown[][]): number {
  let best = 0, bestScore = -1;
  righe.slice(0, 20).forEach((r, i) => {
    const testi = r.filter(c => typeof c === 'string' && c.trim()).map(c => String(c).trim());
    const ric = testi.filter(t => CAMPI_EXCEL.some(c => c.parole.test(t))).length;
    const score = ric * 100 + testi.length;
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

export function headers(righe: unknown[][], headerRow: number): string[] {
  return (righe[headerRow] ?? []).map((c, i) => (c === null || c === undefined || String(c).trim() === '' ? `Colonna ${XLSX.utils.encode_col(i)}` : String(c).trim()));
}

/** Proposta di mappatura dalle intestazioni (la mappatura salvata ha la precedenza se le colonne esistono). */
export function guessMapping(hdr: string[], saved: ExcelMapping = {}, colonne: ColonnaPersonalizzata[] = []): ExcelMapping {
  const m: ExcelMapping = {};
  for (const { campo, parole } of campiExcel(colonne)) {
    if (saved[campo] && hdr.includes(saved[campo]!)) { m[campo] = saved[campo]; continue; }
    const h = hdr.find(x => parole.test(x));
    if (h) m[campo] = h;
  }
  return m;
}

/** Valore di cella → data ISO ("" se non è una data). */
export function toIsoDate(v: unknown): string {
  if (v instanceof Date && !isNaN(v.getTime())) {
    // SheetJS crea date a mezzanotte locale: si usano i componenti locali
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
  }
  const s = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}

function text(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return toIsoDate(v);
  return String(v).trim();
}

export interface RecordExcel { riga: number; id?: string; fields: Partial<VoceData>; /** Testo della colonna Fase, se mappata. */ fase?: string }

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Campi importabili: quelli fissi più le colonne aggiunte (riconosciute dal loro nome). */
export function campiExcel(colonne: ColonnaPersonalizzata[] = []): { campo: CampoExcel; etichetta: string; parole: RegExp }[] {
  return [...CAMPI_EXCEL, ...colonne.map(c => ({ campo: 'campi.' + c.chiave, etichetta: c.nome, parole: new RegExp('^' + escRe(c.nome) + '$', 'i') }))];
}

/** Righe del foglio → record con i soli campi mappati. Le righe senza codice e senza id sono scartate. */
export function toRecords(righe: unknown[][], headerRow: number, mapping: ExcelMapping, direzioneDefault: Direzione, colonne: ColonnaPersonalizzata[] = []): RecordExcel[] {
  const hdr = headers(righe, headerRow);
  const col = (c: CampoExcel) => (mapping[c] ? hdr.indexOf(mapping[c]!) : -1);
  const out: RecordExcel[] = [];
  for (let i = headerRow + 1; i < righe.length; i++) {
    const r = righe[i] ?? [];
    const get = (c: CampoExcel) => { const j = col(c); return j >= 0 ? r[j] : undefined; };
    const codice = text(get('codice'));
    const id = text(get('id')) || undefined;
    if (!codice && !id) continue;
    const f: Partial<VoceData> = {};
    if (col('codice') >= 0) f.codice = codice;
    for (const c of ['titolo', 'area', 'pacchetto', 'stato', 'note'] as const) if (col(c) >= 0) f[c] = text(get(c));
    for (const c of ['dataPrevista', 'dataConcordata'] as const) if (col(c) >= 0) f[c] = toIsoDate(get(c));
    const fase = col('fase') >= 0 ? text(get('fase')) : undefined;
    const campi: Record<string, string> = {};
    for (const c of colonne) { const k = 'campi.' + c.chiave; if (col(k) >= 0) campi[c.chiave] = c.tipo === 'data' ? toIsoDate(get(k)) : text(get(k)); }
    if (Object.keys(campi).length) f.campi = campi;
    if (col('tag') >= 0) f.tag = text(get('tag')).split(/[,;]/).map(t => t.trim()).filter(Boolean);
    if (col('direzione') >= 0) {
      const d = text(get('direzione')).toLowerCase();
      f.direzione = /^(in|ingresso|ricevut|received|input)/.test(d) ? 'ingresso' : /^(out|uscita|consegn|deliver|output)/.test(d) ? 'uscita' : direzioneDefault;
    } else f.direzione = direzioneDefault;
    out.push({ riga: i + 1, id, fields: f, ...(fase !== undefined ? { fase } : {}) });
  }
  return out;
}

export interface Differenza {
  riga: number;
  voce: Voce | null;
  /** Campi nuovi o cambiati (solo quelli diversi dal valore attuale). */
  cambi: Partial<VoceData>;
  /** Codice duplicato nel file: la riga viene ignorata. */
  duplicata?: boolean;
  /** Righe del file unite in questa voce (più di una = fasi di consegna). */
  righe?: number[];
}

/** Sigle delle fasi riconosciute nel testo (descrizione o colonna Fase), nell'ordine in cui cercarle. */
const SIGLE_FASE: [RegExp, string][] = [
  [/final\s+except\s+hold|\bFEH\b/i, 'FEH'],
  [/as[\s-]?built|\bASB\b/i, 'ASB'],
  [/prelim|\bPRE\b/i, 'PRE'],
  [/advanc|\bADV\b/i, 'ADV'],
  [/\bfinal|\bFIN\b/i, 'FIN'],
];
const NOMI_FASE: Record<string, string> = { PRE: 'Preliminary (PRE)', ADV: 'Advanced (ADV)', FEH: 'Final except hold (FEH)', FIN: 'Final (FIN)', ASB: 'As Built (ASB)' };

/** Nome della fase da un testo: lo stato corrispondente (es. "Preliminary (PRE)"), altrimenti il testo stesso o "". */
export function nomeFase(testo: string, stati: string[] = []): string {
  const t = testo.trim();
  for (const [re, sigla] of SIGLE_FASE) {
    if (!re.test(t)) continue;
    return stati.find(x => x.toUpperCase().includes(`(${sigla})`)) ?? NOMI_FASE[sigla];
  }
  return '';
}

/** Titolo della voce senza la parola della fase iniziale ("PRELIMINARY FOUNDATION LOAD" → "FOUNDATION LOAD"). */
export function titoloSenzaFase(t: string): string {
  return t.replace(/^\s*(preliminary|advanced|final\s+except\s+hold|final|as[\s-]?built)\b[\s:–-]*/i, '').trim() || t;
}

/**
 * Fasi di una voce dalle sue righe del file. Gli id delle fasi esistenti si conservano (per nome, poi per posizione),
 * così le consegne già abbinate restano al loro posto.
 */
function fasiDaRighe(recs: RecordExcel[], esistenti: Fase[], stati: string[], newId: () => string): Fase[] {
  const out: Fase[] = [];
  const usati = new Set<string>();
  for (const r of recs) {
    const descrizione = r.fields.titolo ?? '';
    const nome = (r.fase !== undefined && r.fase !== '' ? nomeFase(r.fase, stati) || r.fase : nomeFase(descrizione, stati));
    const f = { nome, descrizione, dataPrevista: r.fields.dataPrevista ?? '', dataConcordata: r.fields.dataConcordata ?? '' };
    // righe identiche ripetute per errore: una sola fase
    if (out.some(x => x.nome === f.nome && x.dataPrevista === f.dataPrevista && x.dataConcordata === f.dataConcordata && x.descrizione === f.descrizione)) continue;
    const i = out.length;
    const prima = esistenti.find(x => !usati.has(x.id) && nome && x.nome === nome) ?? (esistenti[i] && !usati.has(esistenti[i].id) ? esistenti[i] : undefined);
    const id = prima?.id ?? newId();
    usati.add(id);
    out.push({ id, ...f });
  }
  return out;
}

/**
 * Confronta i record con le voci esistenti (per id, poi per codice + direzione).
 * Le righe con lo stesso codice diventano le fasi di consegna di una sola voce (es. preliminary e final, ognuna con le sue date).
 */
export function diffRecords(records: RecordExcel[], voci: Iterable<Voce>, stati: string[] = [], newId: () => string = () => crypto.randomUUID()): Differenza[] {
  const all = [...voci];
  const byId = new Map(all.map(v => [v.id, v]));
  const byCode = new Map(all.map(v => [`${v.direzione}|${normCodice(v.codice)}`, v]));
  const gruppi = new Map<string, { voce: Voce | null; recs: RecordExcel[] }>();
  for (const rec of records) {
    const dir = rec.fields.direzione ?? 'uscita';
    const v = (rec.id && byId.get(rec.id)) || (rec.fields.codice ? byCode.get(`${dir}|${normCodice(rec.fields.codice)}`) : undefined) || null;
    const key = v?.id ?? `${dir}|${normCodice(rec.fields.codice ?? '')}`;
    const g = gruppi.get(key);
    if (g) g.recs.push(rec); else gruppi.set(key, { voce: v, recs: [rec] });
  }
  return [...gruppi.values()].map(({ voce: v, recs }) => {
    const rec = recs[0];
    const fields: Partial<VoceData> = { ...rec.fields };
    const conDate = 'dataPrevista' in rec.fields || 'dataConcordata' in rec.fields;
    // più righe (o una voce che ha già le fasi): le date vanno nelle fasi
    if (conDate && (recs.length > 1 || (v && v.fasi.length))) {
      fields.fasi = fasiDaRighe(recs, v?.fasi ?? [], stati, newId);
      delete fields.dataPrevista; delete fields.dataConcordata;
      if (recs.length > 1 && fields.titolo !== undefined) fields.titolo = titoloSenzaFase(fields.titolo);
    }
    const cambi: Partial<VoceData> = {};
    for (const [k, val] of Object.entries(fields) as [keyof VoceData, unknown][]) {
      if (k === 'campi') {
        // colonne aggiunte: solo i valori che cambiano (per una voce nuova, solo quelli non vuoti)
        const c = Object.fromEntries(Object.entries(val as Record<string, string>).filter(([ck, cv]) => (v ? cv !== (v.campi[ck] ?? '') : cv !== '')));
        if (Object.keys(c).length) cambi.campi = c;
        continue;
      }
      const cur = v ? v[k] : undefined;
      if (!v || JSON.stringify(cur ?? '') !== JSON.stringify(val ?? '')) (cambi as Record<string, unknown>)[k] = val;
    }
    // per una voce nuova non serve registrare i campi vuoti
    if (!v) for (const k of Object.keys(cambi) as (keyof VoceData)[]) { const x = cambi[k]; if (x === '' || (Array.isArray(x) && !x.length)) delete cambi[k]; }
    return { riga: rec.riga, voce: v, cambi, ...(recs.length > 1 ? { righe: recs.map(r => r.riga) } : {}) };
  });
}

const fmtD = (s: string) => (s ? new Date(s + 'T00:00:00') : null);

/** Esporta la LOD nel formato Codex (reimportabile: la colonna ID abbina le righe). */
export function exportWorkbook(voci: Voce[], spedizioni: Map<string, Spedizione>, nomeProgetto: string, colonne: ColonnaPersonalizzata[] = []): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const hdr = ['ID', 'Direzione', 'Codice', 'Titolo', 'Area', 'Pacchetto', 'Fase', 'Data prevista', 'Data concordata', 'Stato', 'Note', 'Tag', ...colonne.map(c => c.nome),
    'Ultima rev', 'Data reale', 'Data ultima rev', 'Puntualità', 'Giorni ritardo', 'Esito ultima rev', 'Data esito', 'Revisioni', 'Spedizioni'];
  // una riga per fase di consegna (stesso ID): reimportando il file le fasi restano
  const righe = voci.flatMap((v): { v: Voce; f: FaseStato | null }[] => (v.fasi.length ? v.fasiStato.map(f => ({ v, f })) : [{ v, f: null }]));
  const rows = righe.map(({ v, f }) => [
    v.id, v.direzione, v.codice, f ? f.descrizione || v.titolo : v.titolo, v.area, v.pacchetto, f?.nome ?? '',
    fmtD(f ? f.dataPrevista : v.dataPrevista), fmtD(f ? f.dataConcordata : v.dataConcordata), v.stato, v.note, v.tag.join(', '),
    ...colonne.map(c => (c.tipo === 'data' ? fmtD(v.campi[c.chiave] ?? '') : v.campi[c.chiave] ?? '')),
    f ? f.rev : v.ultimaRev, fmtD(f ? f.consegna : v.dataReale), fmtD(v.dataUltimaRev), f ? f.puntualita : v.puntualita, (f ? f.giorniRitardo : v.giorniRitardo) ?? '', v.esito, fmtD(v.dataEsito),
    v.revisioni.map(r => {
      const it = (d: string) => d.split('-').reverse().join('/');
      const ultima = r.risposte[r.risposte.length - 1];
      return `${r.rev}${r.data ? ' (' + it(r.data) + ')' : ''}${ultima ? ` [${ultima.esito || 'commenti'} ${it(ultima.data)}]` : ''}`;
    }).join(', '),
    [...new Set(v.revisioni.flatMap(r => r.spedizioni))].map(id => spedizioni.get(id)).filter(Boolean).map(s => `${s!.data} ${s!.oggetto}`).join(' | '),
  ]);
  const ws = XLSX.utils.aoa_to_sheet([hdr, ...rows], { cellDates: true, dateNF: 'dd/mm/yyyy' });
  ws['!cols'] = [8, 9, 16, 50, 14, 22, 16, 12, 12, 16, 50, 16, ...colonne.map(() => 18), 8, 12, 12, 14, 8, 22, 12, 30, 60].map(w => ({ wch: w }));
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: hdr.length - 1 } }) };
  XLSX.utils.book_append_sheet(wb, ws, 'LOD');
  const info = XLSX.utils.aoa_to_sheet([
    [`Codex – ${nomeProgetto}`], [`Esportato il ${new Date().toLocaleString('it-IT')}`], [],
    [`Si possono modificare le colonne da Direzione a ${colonne.length ? colonne[colonne.length - 1].nome : 'Tag'} e aggiungere righe (lasciando vuoto l'ID).`],
    ['Le colonne da "Ultima rev" in poi sono calcolate da Codex e vengono ignorate all\'import.'],
    ['Un documento con più fasi di consegna (es. preliminary e final) ha una riga per fase, con lo stesso ID e la sua data: per aggiungere una fase, copia la riga e cambia Fase e date.'],
    ['Per aggiornare: Codex → Importa Excel → scegli questo file. Le differenze vengono mostrate prima di essere applicate.'],
  ]);
  XLSX.utils.book_append_sheet(wb, info, 'Leggimi');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}
