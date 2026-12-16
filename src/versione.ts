// Versione di Codex, scritta nella pagina al momento della compilazione (vedi vite.config.ts).

declare const __CODEX_VERSIONE__: { numero: string; data: string; commit: string; modifiche: boolean } | undefined;

const v = typeof __CODEX_VERSIONE__ === 'undefined' ? undefined : __CODEX_VERSIONE__;

/** Es. "n. 14 del 16/12/2026 (75eaeba)"; "+ modifiche locali" se compilata con file non ancora committati. */
export function versioneCodex(): string {
  if (!v?.commit) return 'non disponibile';
  const data = v.data ? ' del ' + v.data.split('-').reverse().join('/') : '';
  return `n. ${v.numero}${data} (${v.commit})${v.modifiche ? ' + modifiche locali' : ''}`;
}
