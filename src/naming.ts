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

/** Applica un singolo profilo; null se il nome non corrisponde. */
export function parseWithProfile(name: string, p: NamingProfile): ParsedName | null {
  const base = baseName(name);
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
