// Tabelle: voci della LOD e spedizioni.
import { TabulatorFull as Tabulator, type ColumnDefinition, type RowComponent } from 'tabulator-tables';
import 'tabulator-tables/dist/css/tabulator_simple.min.css';
import type { ColonnaPersonalizzata, Spedizione, Voce } from '../model';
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
      selectableRows: true, selectableRowsRangeMode: 'click', movableColumns: true,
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

/** Disposizione delle colonne scelta dall'utente: resta nel browser, non tocca il registro condiviso. */
interface Disposizione { ordine: string[]; nascoste: string[]; larghezze: Record<string, number> }

export interface ColonnaInfo { field: string; title: string; visibile: boolean; tipo: 'base' | 'codifica' | 'personalizzata' }

const PREFISSO_CODIFICA = 'campi.';
const titoloCampo = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);

export class VociTable extends BaseTable<Voce> {
  private direzione: string = 'uscita';
  private soloAperte = false;
  private chiave = '';
  private campi: string[] = [];
  private personalizzate: ColonnaPersonalizzata[] = [];
  private firma = '';
  private ascolto = false;

  constructor(el: HTMLElement, opts: Opts<Voce>) {
    super(el, VociTable.colonneBase(), ['codice', 'asc'], opts, 'Nessuna voce. Importa la LOD da Excel o registra una consegna.');
    this.extraFilter = v => v.direzione === this.direzione && (!this.soloAperte || (v.puntualita !== 'IN TEMPO' && v.puntualita !== 'IN RITARDO' && v.stato.toUpperCase() !== 'N/A'));
  }

  private static colonneBase(): ColumnDefinition[] {
    return [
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
      const pos = (c: ColumnDefinition) => { const i = d.ordine.indexOf(c.field ?? ''); return i < 0 ? Infinity : i; };
      // le colonne fisse a sinistra (selezione, codice) restano dove sono; le nuove vanno in fondo
      const [fisse, mobili] = [defs.filter(c => c.frozen || !c.field), defs.filter(c => !c.frozen && c.field)];
      defs = [...fisse, ...mobili.map((c, i) => ({ c, i })).sort((a, b) => pos(a.c) - pos(b.c) || a.i - b.i).map(x => x.c)];
      for (const c of defs) {
        if (!c.field) continue;
        if (d.nascoste.includes(c.field)) c.visible = false;
        const w = d.larghezze[c.field];
        if (w) { c.width = w; delete c.minWidth; delete c.maxWidth; }
      }
    }
    const ordinamento = this.table.getSorters().map(s => ({ column: s.field, dir: s.dir }));
    this.table.setColumns(defs);
    this.table.setSort(ordinamento.length ? ordinamento : [{ column: 'codice', dir: 'asc' }]);
    if (!this.ascolto) {
      this.ascolto = true;
      for (const ev of ['columnMoved', 'columnResized', 'columnVisibilityChanged'] as const) this.table.on(ev, () => this.salva());
    }
  }

  private leggi(): Disposizione | null {
    try {
      const d = JSON.parse(localStorage.getItem('codex.colonne.' + this.chiave) ?? 'null') as Disposizione | null;
      return d && Array.isArray(d.ordine) && Array.isArray(d.nascoste) && typeof d.larghezze === 'object' ? d : null;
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
