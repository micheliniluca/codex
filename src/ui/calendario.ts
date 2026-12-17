// Calendario delle consegne: riquadro che si apre sotto un pulsante e mostra, mese per mese,
// quante voci da fare scadono in ogni giorno. Cliccando un giorno lo si sceglie come filtro.
import { h, clear } from './dom';

export interface OpzioniCalendario {
  /** Voci da fare per giorno di scadenza (aaaa-mm-gg → numero). */
  conteggi: Map<string, number>;
  oggi: string;
  /** Ultimo giorno della finestra delle prossime consegne ('' = slider spento). */
  limite: string;
  /** Giorno già scelto ('' = nessuno). */
  scelto: string;
  /** Giorno cliccato; '' se si è cliccato di nuovo quello già scelto. */
  onScegli: (giorno: string) => void;
}

const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const iso = (a: number, m: number, g: number) => `${a}-${String(m + 1).padStart(2, '0')}-${String(g).padStart(2, '0')}`;

let aperto: { el: HTMLElement; chiudi: () => void } | null = null;

export function calendarioAperto(): boolean { return !!aperto; }

export function chiudiCalendario(): void { aperto?.chiudi(); }

/** Apre il calendario sotto `ancora` (o lo chiude se è già aperto). */
export function apriCalendario(ancora: HTMLElement, o: OpzioniCalendario): void {
  if (aperto) { aperto.chiudi(); return; }
  const base = (o.scelto || o.oggi).split('-').map(Number);
  let anno = base[0], mese = base[1] - 1;

  const titolo = h('span', { class: 'cal-titolo' });
  const griglia = h('div', { class: 'cal-griglia' });
  const totale = h('div', { class: 'cal-totale muted small' });
  const nav = (d: number) => h('button', {
    class: 'cal-nav', 'aria-label': d < 0 ? 'Mese precedente' : 'Mese successivo',
    onclick: () => { mese += d; if (mese < 0) { mese = 11; anno--; } if (mese > 11) { mese = 0; anno++; } disegna(); },
  }, d < 0 ? '‹' : '›');

  const disegna = () => {
    titolo.textContent = `${MESI[mese]} ${anno}`;
    clear(griglia);
    for (const g of ['lu', 'ma', 'me', 'gi', 've', 'sa', 'do']) griglia.append(h('div', { class: 'cal-gs' }, g));
    const primo = (new Date(anno, mese, 1).getDay() + 6) % 7; // lunedì = 0
    for (let i = 0; i < primo; i++) griglia.append(h('div', {}));
    const nGiorni = new Date(anno, mese + 1, 0).getDate();
    let tot = 0;
    for (let g = 1; g <= nGiorni; g++) {
      const d = iso(anno, mese, g);
      const n = o.conteggi.get(d) ?? 0;
      tot += n;
      const tipo = !n ? '' : d < o.oggi ? 'scaduti' : o.limite && d <= o.limite ? 'prossimi' : 'avanti';
      const b = h('button', {
        class: `cal-g${d === o.oggi ? ' oggi' : ''}${d === o.scelto ? ' scelto' : ''}${n ? '' : ' vuoto'}`,
        title: n ? `${n} ${n === 1 ? 'documento' : 'documenti'} con scadenza ${g} ${MESI[mese]}${d < o.oggi ? ' (scaduti)' : ''}` : '',
        onclick: () => { if (!n && d !== o.scelto) return; o.onScegli(d === o.scelto ? '' : d); chiudi(); },
      }, h('span', {}, String(g)), h('span', { class: `cal-n ${tipo}` }, n ? String(n) : ''));
      griglia.append(b);
    }
    const primoDelMese = iso(anno, mese, 1);
    let prima = 0;
    for (const [d, n] of o.conteggi) if (d < primoDelMese && d < o.oggi) prima += n;
    totale.textContent = (tot ? `${tot} ${tot === 1 ? 'documento' : 'documenti'} da fare in questo mese` : 'Nessun documento da fare in questo mese')
      + (prima ? ` · ${prima} ${prima === 1 ? 'scaduto' : 'scaduti'} nei mesi precedenti` : '');
  };

  const el = h('div', { class: 'calendario', role: 'dialog', 'aria-label': 'Calendario delle consegne' },
    h('div', { class: 'cal-testa' }, nav(-1), titolo, nav(1)),
    griglia,
    totale,
    h('div', { class: 'cal-legenda small' },
      h('span', {}, h('span', { class: 'cal-n scaduti' }, 'n'), ' scaduti'),
      o.limite ? h('span', {}, h('span', { class: 'cal-n prossimi' }, 'n'), ' prossimi') : '',
      h('span', {}, h('span', { class: 'cal-n avanti' }, 'n'), ' più avanti'),
      h('button', { class: 'link', onclick: () => { const t = o.oggi.split('-').map(Number); anno = t[0]; mese = t[1] - 1; disegna(); } }, 'Oggi'),
    ),
  );
  disegna();
  document.body.append(el);
  const r = ancora.getBoundingClientRect();
  el.style.top = `${r.bottom + window.scrollY + 6}px`;
  el.style.left = `${Math.max(8, Math.min(r.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8))}px`;

  const fuori = (e: MouseEvent) => { if (!el.contains(e.target as Node) && !ancora.contains(e.target as Node)) chiudi(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') chiudi(); };
  function chiudi() {
    el.remove();
    document.removeEventListener('mousedown', fuori, true);
    document.removeEventListener('keydown', esc, true);
    aperto = null;
  }
  document.addEventListener('mousedown', fuori, true);
  document.addEventListener('keydown', esc, true);
  aperto = { el, chiudi };
}
