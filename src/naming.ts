// Interpretazione dei nomi file secondo i profili di codifica del progetto.
import type { NamingProfile } from './model';

export interface ParsedName {
  /** Profilo che ha riconosciuto il nome, null se nessuno. */
  profilo: string | null;
  codice: string;
  rev: string;
  campi: Record<string, string>;
}

/** Nome senza estensione: "A_R01.pdf" → "A_R01". */
export function baseName(fileName: string): string {
  const i = fileName.lastIndexOf('.');
  return i > 0 ? fileName.slice(0, i) : fileName;
}

export function extension(fileName: string): string {
  const i = fileName.lastIndexOf('.');
  return i > 0 ? fileName.slice(i + 1).toLowerCase() : '';
}

function escapeClass(chars: string): string {
  return chars.replace(/[\\\]\[^-]/g, '\\$&');
}

/** Spezza il nome nei segmenti, mantenendo i separatori originali. */
export function splitSegments(name: string, separatori: string): { parts: string[]; seps: string[] } {
  if (!separatori) return { parts: [name], seps: [] };
  const re = new RegExp(`[${escapeClass(separatori)}]`);
  const parts: string[] = [];
  const seps: string[] = [];
  let cur = '';
  for (const ch of name) {
    if (re.test(ch)) { parts.push(cur); seps.push(ch); cur = ''; }
    else cur += ch;
  }
  parts.push(cur);
  return { parts, seps };
}

/* ------------------------------------------------------------------ schema */

export type SchemaPart =
  | { tipo: 'testo'; testo: string }
  | { tipo: 'campo'; nome: string; lunghezza?: number }
  | { tipo: 'opzionale'; parti: SchemaPart[] };

export interface Schema { parti: SchemaPart[]; campi: string[] }

/** Campi che non fanno mai parte del codice del documento. */
const SEMPRE_FUORI = ['rev', 'parte'];

/**
 * Legge uno schema di codifica:
 *   {nome}     campo di lunghezza variabile
 *   {nome:3}   campo di esattamente 3 caratteri
 *   [ … ]      parte facoltativa, es. [_{parte}]
 *   altro      testo fisso (separatori, prefissi)
 * Il campo {rev} è obbligatorio.
 */
export function parseSchema(s: string): Schema | { errore: string } {
  if (!s.trim()) return { errore: 'Schema vuoto.' };
  if (s.length > 200) return { errore: 'Schema troppo lungo (massimo 200 caratteri).' };
  const top: SchemaPart[] = [];
  let cur = top;
  let opt: SchemaPart[] | null = null;
  const campi: string[] = [];
  const testo = (c: string) => {
    const last = cur[cur.length - 1];
    if (last?.tipo === 'testo') last.testo += c; else cur.push({ tipo: 'testo', testo: c });
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{') {
      const j = s.indexOf('}', i);
      if (j < 0) return { errore: 'Manca una "}".' };
      const m = /^\s*([A-Za-z][A-Za-z0-9]*)\s*(?::\s*(\d+)\s*)?$/.exec(s.slice(i + 1, j));
      if (!m) return { errore: `Campo non valido: "{${s.slice(i + 1, j)}}". Usa {nome} oppure {nome:3}.` };
      const nome = m[1].toLowerCase();
      const lunghezza = m[2] ? Number(m[2]) : undefined;
      if (lunghezza !== undefined && (lunghezza < 1 || lunghezza > 50)) return { errore: `Lunghezza di {${nome}} non valida (da 1 a 50).` };
      if (campi.includes(nome)) return { errore: `Il campo {${nome}} compare due volte.` };
      campi.push(nome);
      cur.push({ tipo: 'campo', nome, lunghezza });
      i = j;
    } else if (c === '[') {
      if (opt) return { errore: 'Le parti facoltative [ ] non si possono annidare.' };
      opt = [];
      cur = opt;
    } else if (c === ']') {
      if (!opt) return { errore: 'C\'è una "]" senza "[".' };
      if (!opt.length) return { errore: 'Parte facoltativa [ ] vuota.' };
      top.push({ tipo: 'opzionale', parti: opt });
      opt = null;
      cur = top;
    } else if (c === '}') {
      return { errore: 'C\'è una "}" senza "{".' };
    } else testo(c);
  }
  if (opt) return { errore: 'Manca una "]".' };
  if (!campi.includes('rev')) return { errore: 'Manca il campo {rev} (la revisione).' };
  return { parti: top, campi };
}

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');

/** Espressione regolare equivalente allo schema (costruita da Codex, quindi sicura). */
export function schemaRegex(schema: Schema, parti: SchemaPart[] = schema.parti): RegExp {
  // un campo variabile non può contenere i separatori usati nello schema: così "-" o "_" delimitano i campi
  const sep = new Set<string>();
  const visit = (ps: SchemaPart[]) => ps.forEach(p => {
    if (p.tipo === 'testo') for (const ch of p.testo) { if (!/[\p{L}\p{N}]/u.test(ch)) sep.add(ch); }
    else if (p.tipo === 'opzionale') visit(p.parti);
  });
  visit(schema.parti);
  // un campo non contiene mai separatori, spazi o parentesi: così " (1)" o "_firmato" non finiscono dentro la revisione
  const car = `[^${escapeClass([...sep].join(''))}\\s()\\[\\]{}]`;
  const campo = (p: Extract<SchemaPart, { tipo: 'campo' }>) => {
    const c = p.nome === 'parte' ? '\\d' : car; // la parte è il numero del file: _1, _2…
    return `(?<${p.nome}>${c}${p.lunghezza ? `{${p.lunghezza}}` : '+?'})`;
  };
  const build = (ps: SchemaPart[]): string => ps.map(p =>
    p.tipo === 'testo' ? reEsc(p.testo) : p.tipo === 'campo' ? campo(p) : `(?:${build(p.parti)})?`).join('');
  return new RegExp(`^${build(parti)}$`, 'id');
}

const nomiCampi = (p: SchemaPart): string[] => p.tipo === 'campo' ? [p.nome] : p.tipo === 'opzionale' ? p.parti.flatMap(nomiCampi) : [];

/**
 * Campi ricavati dal solo codice del documento (es. una voce della LOD non ancora spedita): si usa la parte
 * dello schema che va dal primo all'ultimo campo del codice. Non applicabile se in mezzo c'è la revisione.
 */
function campiDaCodice(codice: string, p: NamingProfile): Record<string, string> | null {
  const schema = parseSchema(p.schema ?? '');
  if ('errore' in schema) return null;
  const nel = new Set(campiCodice(p, schema));
  const idx = schema.parti.map((x, i) => (nomiCampi(x).some(n => nel.has(n)) ? i : -1)).filter(i => i >= 0);
  if (!idx.length) return null;
  const parti = schema.parti.slice(idx[0], idx[idx.length - 1] + 1);
  if (parti.flatMap(nomiCampi).some(n => SEMPRE_FUORI.includes(n))) return null;
  const m = schemaRegex(schema, parti).exec(codice);
  if (!m?.groups) return null;
  return Object.fromEntries(Object.entries(m.groups).filter((e): e is [string, string] => e[1] !== undefined));
}

/** Campi della codifica da mostrare come colonne (senza revisione e numero del file), nell'ordine dei profili. */
export function campiCodifica(profili: NamingProfile[]): string[] {
  const out: string[] = [];
  for (const p of profili) {
    let campi: string[] = [];
    if (p.modo === 'schema') { const s = parseSchema(p.schema ?? ''); if (!('errore' in s)) campi = s.campi; }
    else if (p.modo === 'separatori') campi = p.segmenti.map(s => s.campo.trim());
    else campi = [...(p.regex ?? '').matchAll(/\(\?<([A-Za-z][A-Za-z0-9]*)>/g)].map(m => m[1]);
    for (const c of campi) if (c && !['rev', 'parte', 'codice'].includes(c) && /^[A-Za-z][A-Za-z0-9]*$/.test(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

/** Campi della codifica di una voce: dai suoi file riconosciuti (vale il primo valore trovato) e, per i mancanti, dal codice. */
export function campiVoce(codice: string, nomiFile: string[], profili: NamingProfile[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of new Set(nomiFile)) {
    const r = parseName(n, profili);
    if (r.profilo) for (const [k, v] of Object.entries(r.campi)) if (!(k in out)) out[k] = v;
  }
  for (const p of profili) {
    if (p.modo !== 'schema') continue;
    const c = campiDaCodice(codice, p);
    if (c) { for (const [k, v] of Object.entries(c)) if (!(k in out)) out[k] = v; break; }
  }
  delete out.parte;
  return out;
}

/** Campi dello schema che compongono il codice del documento. */
export function campiCodice(p: NamingProfile, schema: Schema): string[] {
  // la configurazione è un file condiviso: si accettano solo nomi di campo testuali
  const fuori = new Set([...SEMPRE_FUORI, ...(Array.isArray(p.fuoriCodice) ? p.fuoriCodice.filter(x => typeof x === 'string') : [])]);
  return schema.campi.filter(c => !fuori.has(c));
}

function parseSchemaName(base: string, p: NamingProfile): ParsedName | null {
  const schema = parseSchema(p.schema ?? '');
  if ('errore' in schema) return null;
  const m = schemaRegex(schema).exec(base);
  if (!m?.groups) return null;
  const rev = m.groups.rev ?? '';
  if (!rev) return null;
  const campi: Record<string, string> = {};
  for (const c of schema.campi) if (c !== 'rev' && m.groups[c] !== undefined) campi[c] = m.groups[c];
  // codice: i campi del codice nell'ordine del nome, ognuno con il separatore che lo precede nel nome
  const nelCodice = new Set(campiCodice(p, schema));
  let codice = '';
  let fine = -1;
  for (const c of schema.campi) {
    const span = m.indices?.groups?.[c];
    if (!span) continue;
    if (nelCodice.has(c)) codice += (codice && fine >= 0 ? base.slice(fine, span[0]) : '') + base.slice(span[0], span[1]);
    fine = span[1];
  }
  return { profilo: p.nome, codice: codice || base, rev, campi };
}

/** Applica un singolo profilo; null se il nome non corrisponde. */
export function parseWithProfile(name: string, p: NamingProfile): ParsedName | null {
  const base = baseName(name);
  if (p.modo === 'schema') return parseSchemaName(base, p);
  if (p.modo === 'regex') {
    if (!regexSicura(p.regex)) return null;
    let re: RegExp;
    try { re = new RegExp(`^(?:${p.regex})$`, 'i'); } catch { return null; }
    const m = re.exec(base);
    if (!m) return null;
    const g = m.groups ?? {};
    const rev = g.rev ?? '';
    let codice = g.codice ?? '';
    if (!codice) {
      codice = base;
      if (rev) {
        // rimuove la revisione (e il separatore che la precede) dalla coda o dalla testa del nome
        const idx = base.lastIndexOf(rev);
        if (idx >= 0) codice = (base.slice(0, idx).replace(/[-_. ]+$/, '') + base.slice(idx + rev.length)).replace(/^[-_. ]+/, '');
      }
    }
    const campi: Record<string, string> = {};
    for (const [k, v] of Object.entries(g)) if (k !== 'rev' && k !== 'codice' && v !== undefined) campi[k] = v;
    return { profilo: p.nome, codice, rev, campi };
  }
  const { parts, seps } = splitSegments(base, p.separatori);
  if (parts.length !== p.segmenti.length || parts.some(x => x === '')) return null;
  const campi: Record<string, string> = {};
  let rev = '';
  let codice = '';
  parts.forEach((part, i) => {
    const campo = p.segmenti[i].campo.trim();
    if (campo === 'rev') { rev = part; return; }
    if (campo) campi[campo] = part;
    // il codice è il nome senza il segmento di revisione, separatori originali compresi
    codice += (codice ? seps[i - 1] ?? '' : '') + part;
  });
  if (!rev) return null;
  return { profilo: p.nome, codice, rev, campi };
}

/** Prova i profili in ordine; il primo che corrisponde vince. */
export function parseName(name: string, profili: NamingProfile[]): ParsedName {
  for (const p of profili) {
    const r = parseWithProfile(name, p);
    if (r) return r;
  }
  return { profilo: null, codice: '', rev: '', campi: {} };
}

/* ------------------------------------------------------- costruttore schema */

/** Un pezzo dell'esempio tagliato a mano: separatore (testo fisso) o campo. */
export interface Pezzo { da: number; testo: string; tipo: 'separatore' | 'campo'; nome: string; fissa: boolean }

const alnum = (c: string) => /[\p{L}\p{N}]/u.test(c);
const classe = (c: string) => (!alnum(c) ? 's' : /\p{N}/u.test(c) ? 'n' : 'l');

/** Tagli proposti: attorno ai separatori e dove si passa da lettere a cifre ("STA50011" → "STA" | "50011"). */
export function tagliAutomatici(esempio: string): number[] {
  const t: number[] = [];
  for (let i = 1; i < esempio.length; i++) if (classe(esempio[i - 1]) !== classe(esempio[i])) t.push(i);
  return t;
}

/** Pezzi dell'esempio secondo i tagli; nomi e opzioni già scelti restano se il pezzo non è cambiato. */
export function pezziDa(esempio: string, tagli: number[], precedenti: Pezzo[] = []): Pezzo[] {
  const pos = [0, ...[...new Set(tagli)].filter(x => x > 0 && x < esempio.length).sort((a, b) => a - b), esempio.length];
  const out: Pezzo[] = [];
  const nuovi = new Set<Pezzo>();
  for (let i = 0; i < pos.length - 1; i++) {
    const testo = esempio.slice(pos[i], pos[i + 1]);
    const prima = precedenti.find(x => x.da === pos[i] && x.testo === testo);
    if (prima) { out.push({ ...prima }); continue; }
    const p: Pezzo = { da: pos[i], testo, tipo: [...testo].some(alnum) ? 'campo' : 'separatore', nome: '', fissa: false };
    out.push(p);
    nuovi.add(p);
  }
  const campi = out.filter(x => x.tipo === 'campo');
  campi.forEach((c, i) => {
    if (!nuovi.has(c)) return;
    const k = out.indexOf(c);
    const ultimo = i === campi.length - 1;
    // tra due campi senza separatore serve la lunghezza fissa, altrimenti non si sa dove tagliare
    c.fissa = !ultimo && (out[k - 1]?.tipo === 'campo' || out[k + 1]?.tipo === 'campo');
    c.nome = ultimo ? 'rev' : i === 0 && /^\d+$/.test(c.testo) && campi.length > 2 ? 'commessa' : `campo${i + 1}`;
  });
  const usati = new Set<string>();
  for (const c of campi) {
    let n = c.nome.toLowerCase().replace(/[^a-z0-9]/g, '') || 'campo';
    if (!/^[a-z]/.test(n)) n = 'c' + n;
    const radice = n;
    for (let k = 2; usati.has(n); k++) n = radice + k;
    usati.add(n);
    c.nome = n;
  }
  return out;
}

/** Schema corrispondente ai pezzi, es. "{commessa}_{progetto:3}{gruppo:2}{disegno:3}-{rev}[_{parte}]". */
export function schemaDaPezzi(pezzi: Pezzo[], conParte: boolean): string {
  const s = pezzi.map(p => p.tipo === 'separatore' ? p.testo.replace(/[{}[\]]/g, '') : `{${p.nome}${p.fissa ? ':' + p.testo.length : ''}}`).join('');
  return s + (conParte && !pezzi.some(p => p.tipo === 'campo' && p.nome === 'parte') ? '[_{parte}]' : '');
}

/** Propone un profilo a schema da un nome di esempio. */
export function suggestSchemaProfile(sample: string, nome = 'Codifica 1'): NamingProfile {
  const pezzi = pezziDa(baseName(sample), tagliAutomatici(baseName(sample)));
  return {
    nome, modo: 'schema', separatori: '', segmenti: [], regex: '',
    schema: schemaDaPezzi(pezzi, true),
    fuoriCodice: pezzi.some(p => p.nome === 'commessa') ? ['commessa'] : [],
  };
}

/** Propone un profilo a separatori a partire da un nome di esempio (ultimo segmento = revisione). */
export function suggestProfile(sample: string, separatori = '-_'): NamingProfile {
  const { parts } = splitSegments(baseName(sample), separatori);
  const nomi = ['commessa', 'disciplina', 'tipo', 'progressivo'];
  const segmenti = parts.map((_, i) => ({ campo: i === parts.length - 1 ? 'rev' : nomi[i] ?? `campo${i + 1}` }));
  return { nome: 'Codifica 1', modo: 'separatori', separatori, segmenti, regex: '' };
}

/** Confronto "naturale" tra revisioni: R2 < R10, A < B, 01 < 02. */
export function compareRev(a: string, b: string): number {
  return a.localeCompare(b, 'it', { numeric: true, sensitivity: 'base' });
}

/**
 * La codifica con espressione regolare arriva dal file di configurazione condiviso: si rifiutano
 * espressioni lunghe e quelle con quantificatori annidati, es. (a+)+ o (\w*)*, che possono bloccare il browser.
 */
export function regexSicura(re: string): boolean {
  if (re.length > 300) return false;
  return !/\([^()]*[+*}][^()]*\)\s*[+*{]/.test(re);
}
