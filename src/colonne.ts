// Colonne personalizzate del progetto: definite nella configurazione condivisa, valori in voce.campi.
import type { ColonnaPersonalizzata } from './model';

/** Chiave interna da un nome: "Responsabile tecnico" → "responsabiletecnico". */
export function chiaveDa(nome: string, esistenti: string[] = []): string {
  let k = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40) || 'colonna';
  if (!/^[a-z]/.test(k)) k = 'c' + k;
  const radice = k;
  for (let i = 2; esistenti.includes(k); i++) k = radice + i;
  return k;
}

const TIPI = ['testo', 'data', 'elenco'] as const;

/** La configurazione è un file condiviso: si tengono solo colonne ben formate, senza duplicati. */
export function colonneValide(x: unknown): ColonnaPersonalizzata[] {
  if (!Array.isArray(x)) return [];
  const out: ColonnaPersonalizzata[] = [];
  for (const c of x.slice(0, 50)) {
    if (!c || typeof c !== 'object') continue;
    const o = c as Record<string, unknown>;
    const nome = typeof o.nome === 'string' ? o.nome.trim().slice(0, 60) : '';
    const chiave = typeof o.chiave === 'string' && /^[a-z][a-z0-9]{0,39}$/.test(o.chiave) ? o.chiave : '';
    if (!nome || !chiave || out.some(y => y.chiave === chiave)) continue;
    const tipo = TIPI.includes(o.tipo as typeof TIPI[number]) ? o.tipo as ColonnaPersonalizzata['tipo'] : 'testo';
    const valori = Array.isArray(o.valori) ? [...new Set(o.valori.filter((v): v is string => typeof v === 'string').map(v => v.trim().slice(0, 100)).filter(Boolean))].slice(0, 200) : [];
    out.push({ chiave, nome, tipo, valori, ...(tipo === 'data' && o.fase === true ? { fase: true } : {}) });
  }
  return out;
}

/** Nuova colonna da nome e tipo; la chiave non si ripete. */
export function nuovaColonna(nome: string, tipo: ColonnaPersonalizzata['tipo'], valori: string[], esistenti: ColonnaPersonalizzata[]): ColonnaPersonalizzata {
  return { chiave: chiaveDa(nome, esistenti.map(c => c.chiave)), nome: nome.trim(), tipo, valori: tipo === 'elenco' ? valori : [] };
}
