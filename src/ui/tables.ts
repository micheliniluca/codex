// Tabelle: voci della LOD e spedizioni.
import { TabulatorFull as Tabulator, type ColumnDefinition, type RowComponent } from 'tabulator-tables';
import 'tabulator-tables/dist/css/tabulator_simple.min.css';
import type { ColonnaPersonalizzata, Spedizione, Voce } from '../model';
import { compareRev } from '../naming';
import { fmtDate } from './dom';
import { mappaColori, valoreCampo, type ModoColori } from '../colori';
import { daFare, inScadenza, scaduta, todayIso } from '../state';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const pillClass = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Tabulator inserisce come HTML le etichette dei filtri a tendina e i tooltip: i valori arrivano da Excel
 * o dal registro condiviso, quindi vanno sempre resi come testo (mai come HTML).
 */
const textEl = (v: unknown): HTMLElement => { const s = document.createElement('span'); s.textContent = String(v ?? ''); return s; };
// i tipi dichiarano string, ma Tabulator accetta anche un elemento (lo aggiunge con appendChild)
const textItem = ((label: unknown) => textEl(label)) as unknown as (label: string) => string;
const textTooltip = (_e: MouseEvent, cell: { getValue(): unknown }) => { const d = document.createElement('div'); d.className = 'tabulator-tooltip'; d.textContent = String(cell.getValue() ?? ''); return d; };

const text = (title: string, field: string, extra: Partial<ColumnDefinition> = {}): ColumnDefinition =>
  ({ title, field, headerFilter: 'input', headerFilterPlaceholder: 'filtra…', ...extra });
const date = (title: string, field: string): ColumnDefinition =>
  text(title, field, { formatter: c => esc(fmtDate(String(c.getValue() ?? ''))), headerFilterPlaceholder: 'aaaa-mm', width: 108 });
const list = (title: string, field: string, extra: Partial<ColumnDefinition> = {}): ColumnDefinition =>
  text(title, field, { headerFilter: 'list', headerFilterParams: { valuesLookup: 'active', clearable: true, sort: 'asc', itemFormatter: textItem }, ...extra });

interface Opts<T> {
  onActivate: (x: T) => void;
  onSelectionChange?: (xs: T[]) => void;
  onFiltered?: () => void;
}

abstract class BaseTable<T extends { id: string }> {
  protected table: Tabulator;
  protected ready: Promise<void>;
  private ricerca = '';
  protected extraFilter: (x: T) => boolean = () => true;

  constructor(el: HTMLElement, columns: ColumnDefinition[], initialSort: [string, 'asc' | 'desc'], opts: Opts<T>, placeholder: string) {
    this.table = new Tabulator(el, {
      height: '100%', layout: 'fitDataStretch', index: 'id', placeholder,
      selectableRows: true, selectableRowsRangeMode: 'click', movableColumns: true,
      columns, initialSort: [{ column: initialSort[0], dir: initialSort[1] }],
      rowFormatter: row => this.formattaRiga(row),
    });
    this.ready = new Promise(res => this.table.on('tableBuilt', () => res()));
    // Come in Esplora risorse: clic = solo questa riga; Ctrl/Maiusc o casella = selezione multipla.
    this.table.on('rowClick', (e, row: RowComponent) => {
      const ev = e as MouseEvent;
      const onCheckbox = (ev.target as HTMLElement).closest?.('.tabulator-cell')?.querySelector('input[type=checkbox]');
      if (!ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !onCheckbox) { this.table.deselectRow(); row.select(); }
      opts.onActivate(row.getData() as T);
    });
    if (opts.onSelectionChange) this.table.on('rowSelectionChanged', (d: T[]) => opts.onSelectionChange!(d));
    if (opts.onFiltered) this.table.on('dataFiltered', () => setTimeout(opts.onFiltered!, 0));
  }

  protected abstract haystack(x: T): string;

  async setData(rows: T[]): Promise<void> {
    await this.ready;
    const sel = new Set(this.table.getSelectedData().map((r: T) => r.id));
    // copie: Tabulator può aggiungere proprietà ai dati e non deve toccare lo stato
    this.dopoDati(rows);
    await this.table.replaceData(rows.map(r => structuredClone(r)));
    if (sel.size) this.table.selectRow([...sel].filter(id => this.table.getRow(id)));
    this.applyFilters();
  }

  /** Aspetto di una riga (es. colore di sfondo); di base nessuno. */
  protected formattaRiga(_row: RowComponent): void { /* nessuno */ }
  /** Chiamato con i nuovi dati, prima che la tabella li mostri. */
  protected dopoDati(_rows: T[]): void { /* nessuno */ }

  setRicerca(v: string): void { this.ricerca = v.trim().toLowerCase(); this.applyFilters(); }

  protected applyFilters(): void {
    const q = this.ricerca;
    this.table.setFilter((x: T) => this.extraFilter(x) && (!q || q.split(/\s+/).every(w => this.haystack(x).toLowerCase().includes(w))));
  }

  count(): { visibili: number; totali: number } {
    return { visibili: this.table.getDataCount('active'), totali: this.table.getDataCount() };
  }
  visibleData(): T[] { return this.table.getData('active') as T[]; }
  selectedIds(): string[] { return this.table.getSelectedData().map((r: T) => r.id); }
  /** Id selezionati nell'ordine in cui compaiono in tabella (ordinamento e filtri attuali). */
  selectedInOrder(): string[] {
    const sel = new Set(this.selectedIds());
    return (this.table.getData('active') as T[]).map(r => r.id).filter(id => sel.has(id));
  }
  clearHeaderFilters(): void { this.table.clearHeaderFilter(); }
  redraw(): void { void this.ready.then(() => { if ((this.table.element as HTMLElement).offsetParent) this.table.redraw(true); }); }
}

const selCol: ColumnDefinition = {
  title: '', formatter: 'rowSelection', titleFormatter: 'rowSelection', titleFormatterParams: { rowRange: 'active' }, hozAlign: 'center', headerSort: false, width: 34, frozen: true,
  cellClick: (_e, c) => { c.getRow().toggleSelect(); },
};

/** Disposizione delle colonne scelta dall'utente: resta nel browser, non tocca il registro condiviso. */
interface Disposizione { ordine: string[]; nascoste: string[]; larghezze: Record<string, number> }

export interface ColonnaInfo { field: string; title: string; visibile: boolean; tipo: 'base' | 'codifica' | 'personalizzata' }

const PREFISSO_CODIFICA = 'campi.';

/** Colonna che colora le righe: scelta di ciascun utente, ricordata nel browser per progetto. */
interface Colorazione { field: string; modo: ModoColori; seme: number }

const iconaTavolozza = '<svg class="icona-tavolozza" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M8 1.5a6.5 6.5 0 1 0 0 13c.9 0 1.4-.6 1.4-1.3 0-.4-.2-.7-.4-1-.2-.2-.3-.5-.3-.8 0-.7.6-1.3 1.3-1.3h1.6A3.4 3.4 0 0 0 14.5 6.7C14.5 3.8 11.6 1.5 8 1.5Zm-3.6 7a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm1.7-3.2a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm3.8 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm2 2.6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>';

/** Voce di menu con testo (mai HTML: i valori arrivano dai dati) e, se c'è, il campione di colore. */
function voceMenu(testo: string, colore?: string): HTMLElement {
  const el = document.createElement('span');
  el.className = 'menu-colore';
  if (colore !== undefined) {
    const sw = document.createElement('span');
    sw.className = 'campione';
    sw.style.background = colore;
    el.append(sw);
  }
  el.append(document.createTextNode(testo));
  return el;
}
/** Campi delle colonne cambiati nel tempo: vecchio → nuovo (per le disposizioni salvate nel browser). */
const RINOMINATE: Record<string, string> = { dataPrevista: 'previstaCorrente', dataConcordata: 'concordataCorrente' };
const titoloCampo = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);

export class VociTable extends BaseTable<Voce> {
  private direzione: string = 'uscita';
  private soloAperte = false;
  private chiave = '';
  private campi: string[] = [];
  private personalizzate: ColonnaPersonalizzata[] = [];
  private firma = '';
  private colori: Colorazione | null = null;
  private mappa = new Map<string, string>();
  private ultimiDati: Voce[] = [];
  private ascolto = false;
  /** Prossime consegne: giorni dell'indicatore (0 = spento) e filtro "solo queste". */
  private prossimi = 0;
  private soloProssime = false;
  private soloScadute = false;
  /** Giorno scelto nel calendario (aaaa-mm-gg, '' = nessuno): solo le voci da fare con quella scadenza. */
  private giorno = '';

  constructor(el: HTMLElement, opts: Opts<Voce>) {
    super(el, VociTable.colonneBase(), ['codice', 'asc'], opts, 'Nessuna voce. Importa la LOD da Excel o registra una consegna.');
    this.extraFilter = v => v.direzione === this.direzione && (!this.soloAperte || (v.puntualita !== 'IN TEMPO' && v.puntualita !== 'IN RITARDO' && v.stato.toUpperCase() !== 'N/A'))
      && (!this.soloProssime || this.prossima(v) || scaduta(v)) && (!this.soloScadute || scaduta(v)) && (!this.giorno || (daFare(v) && v.fasiStato.some(f => !f.consegna && f.scadenza === this.giorno)));
  }

  private static colonneBase(): ColumnDefinition[] {
    return [
      selCol,
      text('Codice', 'codice', { frozen: true, minWidth: 130, formatter: c => `<span class="mono">${esc(String(c.getValue() ?? ''))}</span>` }),
      text('Titolo', 'titolo', { minWidth: 240, maxWidth: 420 }),
      list('Area', 'area', { width: 120 }),
      list('Pacchetto', 'pacchetto', { width: 150 }),
      // con più fasi di consegna: le date della fase che conta ora (la prima ancora aperta)
      date('Prevista', 'previstaCorrente'),
      date('Concordata', 'concordataCorrente'),
      date('Prossima consegna', 'prossimaConsegna'),
      list('Fase', 'fase', { width: 150, tooltip: textTooltip as unknown as ColumnDefinition['tooltip'] }),
      date('Reale', 'dataReale'),
      text('Rev', 'ultimaRev', { width: 64, sorter: (a: string, b: string) => compareRev(a ?? '', b ?? ''), formatter: c => `<span class="mono">${esc(String(c.getValue() ?? ''))}</span>` }),
      list('Puntualità', 'puntualita', {
        width: 150,
        formatter: c => { const v = String(c.getValue() ?? ''); const gg = (c.getRow().getData() as Voce).giorniRitardo; return v ? `<span class="pill p-${pillClass(v)}">${esc(v)}${gg ? ' +' + gg : ''}</span>` : ''; },
      }),
      list('Stato', 'stato', { width: 130, formatter: c => { const v = String(c.getValue() ?? ''); return v ? `<span class="pill">${esc(v)}</span>` : ''; } }),
      list('Esito', 'esito', { width: 150, formatter: c => { const v = String(c.getValue() ?? ''); return v ? `<span class="pill esito" title="Esito della risposta del cliente sull'ultima revisione">${esc(v)}</span>` : ''; } }),
      date('Data esito', 'dataEsito'),
      text('Note', 'note', { minWidth: 200, maxWidth: 380, formatter: c => `<span class="small">${esc(String(c.getValue() ?? ''))}</span>`, tooltip: textTooltip as unknown as ColumnDefinition['tooltip'] }),
      text('Tag', 'tag', {
        formatter: c => ((c.getValue() as string[]) ?? []).map(t => `<span class="pill tag">${esc(t)}</span>`).join(' '),
        headerFilterFunc: (term: string, value: string[]) => (value ?? []).some(t => t.toLowerCase().includes(term.toLowerCase())),
      }),
    ];
  }

  /**
   * Imposta le colonne per il progetto: quelle fisse più una per ogni campo della codifica (dopo il titolo),
   * nell'ordine, larghezza e visibilità ricordati per questo progetto.
   */
  async configura(chiave: string, campi: string[], personalizzate: ColonnaPersonalizzata[] = []): Promise<void> {
    const firma = JSON.stringify([chiave, campi, personalizzate]);
    if (firma === this.firma) return;
    this.firma = firma;
    this.chiave = chiave;
    this.campi = campi;
    this.personalizzate = personalizzate;
    await this.ready;
    const base = VociTable.colonneBase();
    const iTitolo = base.findIndex(c => c.field === 'titolo');
    const pers = new Map(personalizzate.map(c => [c.chiave, c]));
    // un campo della codifica con lo stesso nome di una colonna personalizzata resta al suo posto, col nome scelto
    const codifica = campi.map(c => list(pers.get(c)?.nome ?? titoloCampo(c), PREFISSO_CODIFICA + c, { minWidth: 80, formatter: x => `<span class="mono">${esc(String(x.getValue() ?? ''))}</span>` }));
    const extra = personalizzate.filter(c => !campi.includes(c.chiave)).map(c => {
      const field = PREFISSO_CODIFICA + c.chiave;
      return c.tipo === 'data' ? date(c.nome, field) : c.tipo === 'elenco' ? list(c.nome, field, { minWidth: 90 }) : text(c.nome, field, { minWidth: 100, maxWidth: 380 });
    });
    let defs = [...base.slice(0, iTitolo + 1), ...codifica, ...base.slice(iTitolo + 1), ...extra];
    const d = this.leggi();
    if (d) {
      // le colonne fisse a sinistra (selezione, codice) restano dove sono; quelle nuove vanno dopo la colonna
      // che le precede nell'ordine predefinito (es. «Prossima consegna» dopo «Concordata»), altrimenti in fondo
      const [fisse, mobili] = [defs.filter(c => c.frozen || !c.field), defs.filter(c => !c.frozen && c.field)];
      const pos = (c: ColumnDefinition): number => {
        const i = d.ordine.indexOf(c.field ?? '');
        if (i >= 0) return i;
        const k = mobili.indexOf(c);
        return k > 0 && d.ordine.includes(mobili[k - 1].field ?? '') ? pos(mobili[k - 1]) + 0.5 : Infinity;
      };
      defs = [...fisse, ...mobili.map((c, i) => ({ c, i })).sort((a, b) => pos(a.c) - pos(b.c) || a.i - b.i).map(x => x.c)];
      for (const c of defs) {
        if (!c.field) continue;
        if (d.nascoste.includes(c.field)) c.visible = false;
        const w = d.larghezze[c.field];
        if (w) { c.width = w; delete c.minWidth; delete c.maxWidth; }
      }
    }
    // tavolozza nell'intestazione di ogni colonna: colora le righe in base ai suoi valori
    for (const c of defs) if (c.field) { c.headerMenu = (_e: unknown, col: { getField(): string; getDefinition(): ColumnDefinition }) => this.menuColori(col.getField(), String(col.getDefinition().title ?? '')); c.headerMenuIcon = iconaTavolozza; }
    this.colori = this.leggiColori();
    const ordinamento = this.table.getSorters().map(s => ({ column: s.field, dir: s.dir }));
    this.table.setColumns(defs);
    this.table.setSort(ordinamento.length ? ordinamento : [{ column: 'codice', dir: 'asc' }]);
    this.aggiornaColori();
    if (!this.ascolto) {
      this.ascolto = true;
      for (const ev of ['columnMoved', 'columnResized', 'columnVisibilityChanged'] as const) this.table.on(ev, () => this.salva());
    }
  }

  /* ---------------------------------------------------- colori delle righe */

  private leggiColori(): Colorazione | null {
    try {
      const c = JSON.parse(localStorage.getItem('codex.colori.' + this.chiave) ?? 'null') as Colorazione | null;
      if (c && RINOMINATE[c.field]) c.field = RINOMINATE[c.field];
      return c && typeof c.field === 'string' && (c.modo === 'casuale' || c.modo === 'ordine') && typeof c.seme === 'number' ? c : null;
    } catch { return null; }
  }

  /** Colora le righe in base ai valori di una colonna (null = nessun colore). */
  colora(c: Colorazione | null): void {
    this.colori = c;
    try {
      if (c) localStorage.setItem('codex.colori.' + this.chiave, JSON.stringify(c));
      else localStorage.removeItem('codex.colori.' + this.chiave);
    } catch { /* ignorato */ }
    this.aggiornaColori();
  }

  protected dopoDati(rows: Voce[]): void {
    this.ultimiDati = rows;
    this.calcolaMappa();
  }

  /** Un colore per ogni valore della colonna scelta, su tutte le voci (non solo quelle filtrate): così non cambia filtrando. */
  private calcolaMappa(): void {
    const c = this.colori;
    this.mappa = c ? mappaColori(this.ultimiDati.map(v => valoreCampo(v, c.field)), c.modo, c.seme) : new Map();
  }

  private aggiornaColori(): void {
    this.calcolaMappa();
    void this.ready.then(() => {
      for (const col of this.table.getColumns()) col.getElement().classList.toggle('col-colorata', !!this.colori && col.getField() === this.colori.field);
      for (const r of this.table.getRows()) r.reformat();
    });
  }

  protected formattaRiga(row: RowComponent): void {
    const el = row.getElement();
    const colore = this.colori ? this.mappa.get(valoreCampo(row.getData(), this.colori.field)) : undefined;
    el.classList.toggle('riga-colorata', !!colore);
    if (colore) el.style.setProperty('--riga-colore', colore);
    else el.style.removeProperty('--riga-colore');
    const v = row.getData() as Voce;
    const prossima = this.prossima(v), scad = scaduta(v);
    el.classList.toggle('riga-prossima', prossima);
    el.classList.toggle('riga-scaduta', scad);
    // già consegnata/ricevuta (anche in ritardo) e senza altre fasi in scadenza: verde chiaro
    el.classList.toggle('riga-inviata', !!v.dataReale && !prossima && !scad);
  }

  private prossima(v: Voce): boolean { return inScadenza(v, todayIso(), this.prossimi); }

  /** Imposta l'indicatore delle prossime consegne (righe evidenziate) e i filtri "solo prossime" o "solo scadute". */
  setProssime(giorni: number, solo: boolean, soloScadute = false, giorno = ''): void {
    this.prossimi = giorni;
    this.soloProssime = solo && giorni > 0;
    this.soloScadute = soloScadute;
    this.giorno = giorno;
    void this.ready.then(() => {
      this.applyFilters();
      for (const r of this.table.getRows()) r.reformat();
    });
  }

  /** Voci della scheda attiva nell'intervallo e già scadute (su tutti i dati, indipendentemente dai filtri). */
  contaProssime(): { prossime: number; scadute: number } {
    const mie = this.ultimiDati.filter(v => v.direzione === this.direzione);
    return { prossime: mie.filter(v => this.prossima(v)).length, scadute: mie.filter(scaduta).length };
  }

  /** Voci da fare (non consegnate/ricevute, non N/A) della scheda attiva per giorno di scadenza. */
  perGiorno(): Map<string, number> {
    const m = new Map<string, number>();
    // ogni fase ancora aperta conta nel suo giorno: lo stesso documento può comparire in più giorni
    for (const v of this.ultimiDati) {
      if (v.direzione !== this.direzione || !daFare(v)) continue;
      for (const f of v.fasiStato) if (!f.consegna && f.scadenza) m.set(f.scadenza, (m.get(f.scadenza) ?? 0) + 1);
    }
    return m;
  }

  /** Menu della tavolozza: colori casuali, in ordine, togli; con la legenda dei valori se la colonna è quella attiva. */
  private menuColori(field: string, titolo: string): object[] {
    const attiva = this.colori?.field === field ? this.colori : null;
    const voci: object[] = [
      { label: voceMenu(`Colora le righe per «${titolo}»`), disabled: true },
      { label: voceMenu(attiva?.modo === 'casuale' ? '🎲 Rimescola i colori' : '🎲 Colori casuali'), action: () => this.colora({ field, modo: 'casuale', seme: Math.floor(Math.random() * 2 ** 31) }) },
      { label: voceMenu('↕ Colori in ordine (dal primo all\'ultimo valore)'), action: () => this.colora({ field, modo: 'ordine', seme: 1 }) },
    ];
    if (this.colori) voci.push({ label: voceMenu('✕ Togli i colori'), action: () => this.colora(null) });
    if (attiva && this.mappa.size) {
      voci.push({ separator: true });
      const elenco = [...this.mappa];
      for (const [v, col] of elenco.slice(0, 20)) {
        const t = /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : v;
        voci.push({ label: voceMenu(t.length > 50 ? t.slice(0, 50) + '…' : t, col), disabled: true });
      }
      if (elenco.length > 20) voci.push({ label: voceMenu(`… e altri ${elenco.length - 20} valori`), disabled: true });
    }
    return voci;
  }

  private leggi(): Disposizione | null {
    try {
      const d = JSON.parse(localStorage.getItem('codex.colonne.' + this.chiave) ?? 'null') as Disposizione | null;
      if (!(d && Array.isArray(d.ordine) && Array.isArray(d.nascoste) && typeof d.larghezze === 'object')) return null;
      // colonne delle date rinominate con le fasi di consegna: la disposizione salvata resta valida
      const r = (f: string) => RINOMINATE[f] ?? f;
      return { ordine: d.ordine.map(r), nascoste: d.nascoste.map(r), larghezze: Object.fromEntries(Object.entries(d.larghezze).map(([k, w]) => [r(k), w])) };
    } catch { return null; }
  }

  private salva(): void {
    const cols = this.table.getColumns().filter(c => c.getField());
    const prima = this.leggi();
    const d: Disposizione = {
      ordine: cols.map(c => c.getField()),
      nascoste: cols.filter(c => !c.isVisible()).map(c => c.getField()),
      larghezze: Object.fromEntries(cols.map(c => [c.getField(), c.getWidth()])),
    };
    // le colonne della codifica non più presenti restano ricordate, se la codifica torna
    if (prima) for (const f of prima.nascoste) if (!d.ordine.includes(f)) d.nascoste.push(f);
    try { localStorage.setItem('codex.colonne.' + this.chiave, JSON.stringify(d)); } catch { /* ignorato */ }
  }

  colonne(): ColonnaInfo[] {
    const pers = new Set(this.personalizzate.map(c => PREFISSO_CODIFICA + c.chiave));
    const cod = new Set(this.campi.map(c => PREFISSO_CODIFICA + c));
    return this.table.getColumns().filter(c => c.getField()).map(c => ({
      field: c.getField(), title: String(c.getDefinition().title ?? c.getField()), visibile: c.isVisible(),
      tipo: cod.has(c.getField()) ? 'codifica' : pers.has(c.getField()) ? 'personalizzata' : 'base',
    }));
  }

  mostraColonna(field: string, visibile: boolean): void {
    const c = this.table.getColumn(field);
    if (!c) return;
    if (visibile) c.show(); else c.hide();
  }

  /** Torna alla disposizione predefinita. */
  async ripristina(): Promise<void> {
    try { localStorage.removeItem('codex.colonne.' + this.chiave); } catch { /* ignorato */ }
    this.firma = '';
    await this.configura(this.chiave, this.campi, this.personalizzate);
  }

  protected haystack(v: Voce): string {
    return [v.codice, v.titolo, v.area, v.pacchetto, v.stato, v.fase, v.note, v.puntualita, ...v.tag, ...Object.values(v.campi), ...v.fasi.map(f => f.descrizione)].join(' ');
  }

  setDirezione(d: string): void { this.direzione = d; this.applyFilters(); }
  setSoloAperte(v: boolean): void { this.soloAperte = v; this.applyFilters(); }
}

export class SpedizioniTable extends BaseTable<Spedizione> {
  constructor(el: HTMLElement, opts: Opts<Spedizione>) {
    super(el, [
      date('Data', 'data'),
      list('Direzione', 'direzione', {
        width: 120, formatter: c => {
          const s = c.getRow().getData() as Spedizione;
          // registrazione annullata: riga barrata, resta in elenco per poterla ripristinare
          c.getRow().getElement().classList.toggle('annullata', !!s.annullata);
          return s.annullata ? '✕ annullata' : s.risposta ? '↩ risposta' : c.getValue() === 'uscita' ? '↗ uscita' : '↘ ingresso';
        },
      }),
      list('Controparte', 'controparte', { width: 120 }),
      text('Oggetto', 'oggetto', { minWidth: 280 }),
      { title: 'Documenti', field: 'items', width: 100, hozAlign: 'right', sorter: (a: unknown[], b: unknown[]) => a.length - b.length, formatter: c => String((c.getValue() as unknown[]).length) },
      text('Cartella', 'cartella', { minWidth: 260, formatter: c => `<span class="muted small">${esc(String(c.getValue() ?? ''))}</span>` }),
      text('Registrata da', 'registrataDa', { width: 120 }),
    ], ['data', 'desc'], opts, 'Nessuna spedizione registrata.');
  }

  protected haystack(s: Spedizione): string {
    return [s.data, s.controparte, s.oggetto, s.cartella, s.note, s.annullata ? 'annullata' : '', ...s.allegati.map(f => f.name)].join(' ');
  }
}
