// Colorazione delle righe in base ai valori di una colonna: colori casuali (categorie) o in ordine (scala).

export type ModoColori = 'casuale' | 'ordine';

/** Colori chiari, leggibili con testo scuro, ben distinguibili tra loro. */
const TAVOLOZZA = [
  '#cfe3fb', '#fde2c4', '#d4f0d2', '#f8d0d6', '#e3d7f6', '#fff1b8',
  '#cdeef0', '#f3d9c6', '#e2ecc4', '#f6d3ec', '#d9dee8', '#c9e7dd',
];

/** Valore di un campo, anche annidato ("campi.progetto"); liste unite con virgole. */
export function valoreCampo(data: unknown, field: string): string {
  let v: unknown = data;
  for (const k of field.split('.')) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
  if (Array.isArray(v)) return v.map(String).join(', ');
  return v === null || v === undefined ? '' : String(v).trim();
}

/** Generatore pseudo-casuale con seme: gli stessi colori a ogni apertura, finché non si rimescola. */
function casuale(seme: number): () => number {
  let a = seme >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const confronta = (a: string, b: string) => a.localeCompare(b, 'it', { numeric: true, sensitivity: 'base' });

/**
 * Colore per ogni valore distinto (i vuoti restano senza colore).
 * - casuale: colori della tavolozza mescolati col seme; oltre i 12 valori, tinte distanziate dall'angolo aureo;
 * - ordine: valori ordinati (numeri e date compresi) su una scala dal blu al rosso passando per verde e giallo.
 */
export function mappaColori(valori: Iterable<string>, modo: ModoColori, seme = 1): Map<string, string> {
  const distinti = [...new Set([...valori].filter(v => v !== ''))].sort(confronta);
  const out = new Map<string, string>();
  if (modo === 'ordine') {
    const n = distinti.length;
    distinti.forEach((v, i) => {
      const t = n > 1 ? i / (n - 1) : 0;
      out.set(v, `hsl(${Math.round(210 - 210 * t)}, 70%, 86%)`);
    });
    return out;
  }
  const rnd = casuale(seme);
  const tav = [...TAVOLOZZA];
  for (let i = tav.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [tav[i], tav[j]] = [tav[j], tav[i]]; }
  const base = Math.floor(rnd() * 360);
  distinti.forEach((v, i) => out.set(v, i < tav.length ? tav[i] : `hsl(${Math.round(base + (i - tav.length) * 137.508) % 360}, 65%, 86%)`));
  return out;
}
