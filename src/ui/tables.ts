// Tabelle: voci della LOD e spedizioni.
import { TabulatorFull as Tabulator, type ColumnDefinition, type RowComponent } from 'tabulator-tables';
import 'tabulator-tables/dist/css/tabulator_simple.min.css';
import type { Spedizione, Voce } from '../model';
import { compareRev } from '../naming';
import { fmtDate } from './dom';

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
      selectableRows: true, selectableRowsRangeMode: 'click',
      columns, initialSort: [{ column: initialSort[0], dir: initialSort[1] }],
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
    await this.table.replaceData(rows.map(r => structuredClone(r)));
    if (sel.size) this.table.selectRow([...sel].filter(id => this.table.getRow(id)));
    this.applyFilters();
  }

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

export class VociTable extends BaseTable<Voce> {
  private direzione: string = 'uscita';
  private soloAperte = false;

  constructor(el: HTMLElement, opts: Opts<Voce>) {
    super(el, [
      selCol,
      text('Codice', 'codice', { frozen: true, minWidth: 130, formatter: c => `<span class="mono">${esc(String(c.getValue() ?? ''))}</span>` }),
      text('Titolo', 'titolo', { minWidth: 240, maxWidth: 420 }),
      list('Area', 'area', { width: 120 }),
      list('Pacchetto', 'pacchetto', { width: 150 }),
      date('Prevista', 'dataPrevista'),
      date('Concordata', 'dataConcordata'),
      date('Reale', 'dataReale'),
      text('Rev', 'ultimaRev', { width: 64, sorter: (a: string, b: string) => compareRev(a ?? '', b ?? ''), formatter: c => `<span class="mono">${esc(String(c.getValue() ?? ''))}</span>` }),
      list('Puntualità', 'puntualita', {
        width: 150,
        formatter: c => { const v = String(c.getValue() ?? ''); const gg = (c.getRow().getData() as Voce).giorniRitardo; return v ? `<span class="pill p-${pillClass(v)}">${esc(v)}${gg ? ' +' + gg : ''}</span>` : ''; },
      }),
      list('Stato', 'stato', { width: 130, formatter: c => { const v = String(c.getValue() ?? ''); return v ? `<span class="pill">${esc(v)}</span>` : ''; } }),
      text('Note', 'note', { minWidth: 200, maxWidth: 380, formatter: c => `<span class="small">${esc(String(c.getValue() ?? ''))}</span>`, tooltip: textTooltip as unknown as ColumnDefinition['tooltip'] }),
      text('Tag', 'tag', {
        formatter: c => ((c.getValue() as string[]) ?? []).map(t => `<span class="pill tag">${esc(t)}</span>`).join(' '),
        headerFilterFunc: (term: string, value: string[]) => (value ?? []).some(t => t.toLowerCase().includes(term.toLowerCase())),
      }),
    ], ['codice', 'asc'], opts, 'Nessuna voce. Importa la LOD da Excel o registra una consegna.');
    this.extraFilter = v => v.direzione === this.direzione && (!this.soloAperte || (v.puntualita !== 'IN TEMPO' && v.puntualita !== 'IN RITARDO' && v.stato.toUpperCase() !== 'N/A'));
  }

  protected haystack(v: Voce): string {
    return [v.codice, v.titolo, v.area, v.pacchetto, v.stato, v.note, v.puntualita, ...v.tag, ...Object.values(v.campi)].join(' ');
  }

  setDirezione(d: string): void { this.direzione = d; this.applyFilters(); }
  setSoloAperte(v: boolean): void { this.soloAperte = v; this.applyFilters(); }
}

export class SpedizioniTable extends BaseTable<Spedizione> {
  constructor(el: HTMLElement, opts: Opts<Spedizione>) {
    super(el, [
      date('Data', 'data'),
      list('Direzione', 'direzione', { width: 100, formatter: c => (c.getValue() === 'uscita' ? '↗ uscita' : '↘ ingresso') }),
      list('Controparte', 'controparte', { width: 120 }),
      text('Oggetto', 'oggetto', { minWidth: 280 }),
      { title: 'Documenti', field: 'items', width: 100, hozAlign: 'right', sorter: (a: unknown[], b: unknown[]) => a.length - b.length, formatter: c => String((c.getValue() as unknown[]).length) },
      text('Cartella', 'cartella', { minWidth: 260, formatter: c => `<span class="muted small">${esc(String(c.getValue() ?? ''))}</span>` }),
      text('Registrata da', 'registrataDa', { width: 120 }),
    ], ['data', 'desc'], opts, 'Nessuna spedizione registrata.');
  }

  protected haystack(s: Spedizione): string {
    return [s.data, s.controparte, s.oggetto, s.cartella, s.note, ...s.allegati.map(f => f.name)].join(' ');
  }
}
