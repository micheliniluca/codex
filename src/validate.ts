// Validazione dei file del registro (_Codex\journal\*.json).
// Il registro sta su uno share scrivibile da più persone: ogni file viene trattato come dato non fidato.
// Si tengono solo i campi previsti, con il tipo previsto; tutto il resto viene scartato.
import type { CodexEvent, Direzione, Fase, FileRef, JournalEntry, SpedizioneData, SpedizioneItem, VoceData } from './model';

/** Rende un testo utilizzabile come nome di file. */
export function safeName(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'x';
}

const MAX = 5000;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown): string | undefined => (typeof x === 'string' ? x.slice(0, MAX) : undefined);
const date = (x: unknown): string | undefined => (typeof x === 'string' && (x === '' || /^\d{4}-\d{2}-\d{2}$/.test(x)) ? x : undefined);
const dir = (x: unknown): Direzione | undefined => (x === 'uscita' || x === 'ingresso' ? x : undefined);
const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
const VIETATE = new Set(['__proto__', 'constructor', 'prototype']);

/** Percorso relativo sicuro: niente "..", niente unità o percorsi assoluti. */
export function safeRelPath(p: unknown): string | undefined {
  if (typeof p !== 'string' || !p || p.length > 1000) return undefined;
  const parts = p.split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.some(x => x === '.' || x === '..' || x.includes(':'))) return undefined;
  return parts.join('\\');
}

function fileRef(x: unknown): FileRef | undefined {
  if (!isObj(x)) return undefined;
  const path = safeRelPath(x.path);
  if (!path) return undefined;
  const name = path.split('\\').pop()!;
  return { path, name, ext: (str(x.ext) ?? '').toLowerCase().slice(0, 12), size: num(x.size), mtime: num(x.mtime) };
}

const files = (x: unknown): FileRef[] => (Array.isArray(x) ? x.map(fileRef).filter((f): f is FileRef => !!f) : []);

function record(x: unknown): Record<string, string> | undefined {
  if (!isObj(x)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(x)) if (!VIETATE.has(k) && typeof v === 'string') out[k.slice(0, 100)] = v.slice(0, MAX);
  return out;
}

/** Solo i campi di una voce, ognuno col suo tipo. */
export function voceFields(x: unknown): Partial<VoceData> {
  const f: Partial<VoceData> = {};
  if (!isObj(x)) return f;
  for (const k of ['codice', 'titolo', 'area', 'pacchetto', 'stato', 'note'] as const) { const v = str(x[k]); if (v !== undefined) f[k] = v; }
  for (const k of ['dataPrevista', 'dataConcordata'] as const) { const v = date(x[k]); if (v !== undefined) f[k] = v; }
  const d = dir(x.direzione); if (d) f.direzione = d;
  if (Array.isArray(x.tag)) f.tag = x.tag.filter((t): t is string => typeof t === 'string').map(t => t.slice(0, 100));
  const c = record(x.campi); if (c) f.campi = c;
  if (Array.isArray(x.fasi)) f.fasi = x.fasi.slice(0, 50).map(fase).filter((y): y is Fase => !!y);
  return f;
}

function fase(x: unknown): Fase | undefined {
  if (!isObj(x)) return undefined;
  const id = str(x.id)?.slice(0, 60);
  if (!id) return undefined;
  return {
    id, nome: (str(x.nome) ?? '').slice(0, 100), descrizione: str(x.descrizione) ?? '',
    dataPrevista: date(x.dataPrevista) ?? '', dataConcordata: date(x.dataConcordata) ?? '',
  };
}

function spedizioneData(x: unknown, parziale: boolean): Partial<SpedizioneData> | undefined {
  if (!isObj(x)) return undefined;
  const out: Partial<SpedizioneData> = {};
  const d = date(x.data); if (d !== undefined) out.data = d;
  const di = dir(x.direzione); if (di) out.direzione = di;
  for (const k of ['controparte', 'oggetto', 'note'] as const) { const v = str(x[k]); if (v !== undefined) out[k] = v; }
  if (x.cartella !== undefined) { const c = safeRelPath(x.cartella); if (c) out.cartella = c; }
  if (x.risposta === true) out.risposta = true;
  if (!parziale && (out.data === undefined || !out.direzione)) return undefined;
  return out;
}

function event(x: unknown): CodexEvent | undefined {
  if (!isObj(x)) return undefined;
  const id = str(x.id);
  switch (x.type) {
    case 'voce': return id ? { type: 'voce', id, fields: voceFields(x.fields) } : undefined;
    case 'voce-rimossa': return id ? { type: 'voce-rimossa', id } : undefined;
    case 'spedizione': {
      const data = spedizioneData(x.data, false);
      if (!id || !data) return undefined;
      const items: SpedizioneItem[] = (Array.isArray(x.items) ? x.items : []).flatMap(it => {
        if (!isObj(it)) return [];
        const voceId = str(it.voceId), rev = str(it.rev);
        const esito = str(it.esito), fa = str(it.fase);
        return voceId && rev !== undefined ? [{ voceId, rev: rev.slice(0, 20), files: files(it.files), ...(esito ? { esito: esito.slice(0, 100) } : {}), ...(fa ? { fase: fa.slice(0, 60) } : {}) }] : [];
      });
      return { type: 'spedizione', id, data: { controparte: '', oggetto: '', cartella: '', note: '', ...data } as SpedizioneData, items, allegati: files(x.allegati) };
    }
    case 'spedizione-modificata': return id ? { type: 'spedizione-modificata', id, fields: spedizioneData(x.fields, true) ?? {} } : undefined;
    case 'spedizione-rimossa': return id ? { type: 'spedizione-rimossa', id } : undefined;
    case 'annulla': {
      const entryId = str(x.entryId);
      return entryId && typeof x.annullata === 'boolean' ? { type: 'annulla', entryId, annullata: x.annullata } : undefined;
    }
    case 'abbina-fase': {
      const spedizioneId = str(x.spedizioneId), voceId = str(x.voceId), fa = str(x.fase);
      return spedizioneId && voceId && fa !== undefined ? { type: 'abbina-fase', spedizioneId, voceId, fase: fa.slice(0, 60) } : undefined;
    }
    case 'revisione': {
      const voceId = str(x.voceId), rev = str(x.rev);
      if (!voceId || rev === undefined || !isObj(x.fields)) return undefined;
      const fields: { data?: string; note?: string } = {};
      const d = date(x.fields.data); if (d !== undefined) fields.data = d;
      const n = str(x.fields.note); if (n !== undefined) fields.note = n;
      return { type: 'revisione', voceId, rev: rev.slice(0, 20), fields };
    }
    default: return undefined;
  }
}

export interface Validated { entry: JournalEntry | null; anomalie: string[] }

/**
 * Valida un file del registro. `id` è il nome del file senza ".json" (AAAAMMGGTHHMMSSZ_utente_xxxxxx):
 * se data o utente dichiarati nel contenuto non corrispondono al nome, la voce viene segnalata.
 */
export function validateEntry(raw: unknown, id: string): Validated {
  const anomalie: string[] = [];
  if (!isObj(raw) || !Array.isArray(raw.events)) return { entry: null, anomalie: ['struttura non valida'] };
  const at = typeof raw.at === 'string' && !isNaN(Date.parse(raw.at)) ? raw.at : '';
  const user = (str(raw.user) ?? '').slice(0, 100);
  if (!at) return { entry: null, anomalie: ['data mancante'] };
  const events = raw.events.map(event).filter((e): e is CodexEvent => !!e);
  if (events.length !== raw.events.length) anomalie.push(`${raw.events.length - events.length} modifiche non valide ignorate`);
  const m = /^(\d{8}T\d{6}Z)_([^_]*)_/.exec(id);
  if (m) {
    const stamp = at.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    if (stamp !== m[1]) anomalie.push('la data dichiarata non corrisponde al nome del file');
    if (safeName(user).slice(0, 20) !== m[2]) anomalie.push('l\'utente dichiarato non corrisponde al nome del file');
  } else anomalie.push('nome del file non standard');
  const descrizione = str(raw.descrizione);
  return { entry: { id, at, user, ...(descrizione ? { descrizione: descrizione.slice(0, 300) } : {}), events }, anomalie };
}

/**
 * Percorso di rete accettato per «Apri con app»: solo UNC (\server\cartella\…) o unità (P:\…).
 * Il percorso viene incollato in Win+R, quindi non deve poter diventare un comando.
 */
export function isSafeNetworkPath(p: string): boolean {
  if (!p || p.length > 400 || /[<>"|?*/\r\n]/.test(p)) return false;
  const parts = p.split('\\');
  // segmenti normali; l'ultimo può essere vuoto (barra finale)
  const ok = (segs: string[]) => segs.every((s, i) => (s === '' ? i === segs.length - 1 : s !== '..' && !s.includes(':')));
  if (p.startsWith('\\\\')) {
    const [, , server, share, ...rest] = parts;
    return /^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(server ?? '') && !!share && ok([share, ...rest]);
  }
  if (/^[A-Za-z]:(\\|$)/.test(p)) return ok(parts.slice(1));
  return false;
}
