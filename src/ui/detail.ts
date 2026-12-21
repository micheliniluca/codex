// Pannello laterale: scheda di una voce (dati modificabili, revisioni, storico) o di una spedizione, con anteprima PDF.
import type { Project } from '../project';
import type { Fase, FileRef, Spedizione, Voce, VoceData } from '../model';
import { uuid } from '../project';
import { faseVicina } from '../state';
import { getFile } from '../fsroot';
import { clear, conferma, fmtDate, h, toast } from './dom';
import { pillClass } from './tables';
import type { PanelLayout } from './layout';

function fmtSize(n: number): string {
  return n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`;
}

export interface DetailActions {
  saveVoce: (id: string, fields: Partial<VoceData>) => Promise<void>;
  saveRevNote: (voceId: string, rev: string, note: string) => Promise<void>;
  openVoce: (id: string) => void;
  openSpedizione: (id: string) => void;
  annullaRegistrazione: (entryId: string, annullata: boolean) => Promise<void>;
  /** Abbina la consegna di una voce a una fase ("" = automatica). */
  abbinaFase: (spedizioneId: string, voceId: string, fase: string) => Promise<void>;
}

/** Parametri del visualizzatore PDF di Chrome: niente colonna delle miniature, pagina intera. */
const PDF_VIEW = '#navpanes=0&view=Fit';

type Scheda = 'anteprima' | 'info';

/** Nome del file con la cartella che lo contiene, se nell'elenco c'è un altro file con lo stesso nome. */
function conCartella(f: FileRef, tutti: FileRef[]): string {
  if (tutti.filter(x => x.name.toLowerCase() === f.name.toLowerCase()).length < 2) return f.name;
  const parti = f.path.split('\\');
  return parti.length > 1 ? `${parti[parti.length - 2]}\\${f.name}` : f.name;
}

export class DetailPanel {
  private url: string | null = null;
  private token = 0;
  private viewer!: HTMLElement;
  private details!: HTMLElement;
  private fileLabel!: HTMLElement;
  private current: FileRef | null = null;
  /** Voce o spedizione mostrata, per riaprirla con i dati aggiornati. */
  private aperta: { tipo: 'voce' | 'spedizione'; id: string } | null = null;
  private btnPos!: HTMLButtonElement;
  private btnMax!: HTMLButtonElement;
  /** Scheda mostrata: all'avvio l'anteprima; poi resta quella scelta passando da una voce all'altra. */
  private scheda: Scheda = 'anteprima';
  private schede!: Record<Scheda, { tab: HTMLButtonElement; pane: HTMLElement }>;

  constructor(private el: HTMLElement, private project: () => Project, private actions: DetailActions, private panel: PanelLayout) {
    panel.onChange(() => this.syncButtons());
    this.empty();
  }

  empty(): void {
    this.revoke();
    this.current = null;
    this.aperta = null;
    clear(this.el);
    this.el.append(h('div', { class: 'preview-empty' }, 'Seleziona una voce o una spedizione per vedere dettagli, storico e anteprima.'));
  }

  private revoke(): void { if (this.url) URL.revokeObjectURL(this.url); this.url = null; }

  private syncButtons(): void {
    if (!this.btnPos) return;
    this.btnPos.textContent = this.panel.pos === 'right' ? '⬓ Sotto' : '◨ A destra';
    this.btnPos.title = this.panel.pos === 'right' ? 'Sposta il pannello sotto la tabella' : 'Sposta il pannello a destra della tabella';
    this.btnMax.textContent = this.panel.isMax ? '🗗 Riduci' : '⛶ Massimizza';
    this.btnMax.title = this.panel.isMax ? 'Torna alla vista normale (Esc)' : 'Anteprima a tutta finestra';
  }

  private mostra(s: Scheda): void {
    this.scheda = s;
    for (const [k, { tab, pane }] of Object.entries(this.schede) as [Scheda, { tab: HTMLButtonElement; pane: HTMLElement }][]) {
      tab.classList.toggle('active', k === s);
      tab.setAttribute('aria-selected', String(k === s));
      pane.hidden = k !== s;
    }
  }

  /** Pannello a due schede: Anteprima (PDF) e Informazioni (dati, revisioni, storico). `titolo` resta visibile in entrambe. */
  private layout(top: Node, titolo: string): void {
    this.revoke();
    this.token++;
    this.current = null;
    clear(this.el);
    this.viewer = h('div', { class: 'viewer' });
    this.details = h('div', { class: 'details' }, top);
    this.fileLabel = h('span', { class: 'viewer-file' }, '');
    this.btnPos = h('button', { class: 'vbtn', onclick: () => this.panel.togglePos() });
    this.btnMax = h('button', { class: 'vbtn', onclick: () => this.panel.toggleMax() });
    const bar = h('div', { class: 'viewer-bar' },
      this.fileLabel,
      h('button', { class: 'vbtn', title: 'Apri il PDF in una nuova scheda di Chrome', onclick: () => this.openTab() }, '↗ Nuova scheda'),
      h('button', { class: 'vbtn', title: 'Apri con l\'applicazione predefinita di Windows', onclick: () => this.openSystem() }, '⧉ Apri con app'),
      this.btnPos, this.btnMax,
    );
    const tab = (s: Scheda, label: string) => h('button', { class: 'ptab', role: 'tab', onclick: () => this.mostra(s) }, label);
    this.schede = {
      anteprima: { tab: tab('anteprima', 'Anteprima'), pane: h('div', { class: 'viewer-wrap', role: 'tabpanel' }, bar, this.viewer) },
      info: { tab: tab('info', 'Informazioni'), pane: this.details },
    };
    this.details.setAttribute('role', 'tabpanel');
    this.el.append(
      h('div', { class: 'ptabs', role: 'tablist' }, this.schede.anteprima.tab, this.schede.info.tab, h('span', { class: 'ptabs-titolo', title: titolo }, titolo)),
      this.schede.anteprima.pane, this.details,
    );
    this.mostra(this.scheda);
    this.syncButtons();
  }

  /** PDF in una nuova scheda (visualizzatore di Chrome a tutta pagina). */
  private openTab(): void {
    if (!this.url) { toast('Nessun PDF aperto'); return; }
    window.open(this.url, '_blank');
  }

  /**
   * Il browser non può avviare programmi del PC. Si copia il percorso di rete: incollato in Win+R
   * (o nella barra di Esplora risorse) apre il file con l'applicazione predefinita.
   */
  async openSystem(f: FileRef | null = this.current): Promise<void> {
    if (!f) { toast('Nessun file selezionato'); return; }
    const p = this.project();
    if (!p.reteValida()) {
      toast(p.config.percorsoRete
        ? 'Il percorso di rete del progetto non è valido (deve iniziare con \\\\server\\ oppure con una lettera di unità, es. P:\\): correggilo nelle Impostazioni'
        : 'Imposta il percorso di rete del progetto (Impostazioni) per aprire i file con le applicazioni di Windows', 'err', 8000);
      return;
    }
    const full = p.fullPath(f.path);
    try { await navigator.clipboard.writeText(full); } catch { /* mostrato comunque sotto */ }
    toast(`Copiato: ${full} — premi Win+R, poi Ctrl+V e Invio per aprirlo con l'applicazione predefinita.`, 'ok', 10000);
  }

  /* ------------------------------------------------------------ voce */

  showVoce(v: Voce): void {
    const p = this.project();
    this.aperta = { tipo: 'voce', id: v.id };
    const stati = [...new Set([...p.config.stati, v.stato])];
    const inp = (val: string, type = 'text') => h('input', { type, value: val });
    const f = {
      titolo: inp(v.titolo), area: inp(v.area), pacchetto: inp(v.pacchetto),
      dataPrevista: inp(v.dataPrevista, 'date'), dataConcordata: inp(v.dataConcordata, 'date'),
      stato: h('select', {}, ...stati.map(s => h('option', { value: s, selected: s === v.stato }, s || '—'))),
      tag: inp(v.tag.join(', ')),
      note: h('textarea', { rows: 3 }, v.note),
    };
    // colonne aggiunte dagli utenti: per i campi della codifica si mostra il valore scritto a mano (vuoto = dal nome del file)
    const extra = p.config.colonne.map(c => {
      const val = v.campi[c.chiave] ?? '';
      const el = c.tipo === 'data' ? inp(val, 'date')
        : c.tipo === 'elenco' ? h('select', {}, ...[...new Set(['', ...c.valori, val])].map(x => h('option', { value: x, selected: x === val }, x || '—')))
          : inp(val);
      return { c, el, val };
    });
    const salva = h('button', { class: 'primary small', disabled: true }, 'Salva modifiche');
    // fasi di consegna: con più fasi le date si scrivono qui, una riga per fase
    let fasi: Fase[] | null = v.fasi.length ? structuredClone(v.fasi) : null;
    const editor = h('div', { class: 'fasi-editor span2' });
    const lblPrev = h('label', { class: 'field' }, h('span', {}, 'Data prevista'), f.dataPrevista);
    const lblConc = h('label', { class: 'field' }, h('span', {}, 'Data concordata'), f.dataConcordata);
    const segnala = () => form.dispatchEvent(new Event('input'));
    const disegnaFasi = () => {
      clear(editor);
      lblPrev.style.display = lblConc.style.display = fasi ? 'none' : '';
      if (!fasi && v.fasiDaColonne) {
        // fasi dalle colonne data di fase: le date si cambiano nelle colonne, la data prevista non conta
        lblPrev.style.display = lblConc.style.display = 'none';
        editor.append(h('p', { class: 'hint' }, `Scadenze dalle colonne di fase: ${v.fasiEff.map(x => x.nome).join(', ')}. Le date si cambiano nei loro campi qui sotto.`));
        return;
      }
      if (!fasi) {
        editor.append(h('button', {
          class: 'link small', title: 'Per documenti da consegnare più volte (es. preliminary, poi final), ognuna con la sua data',
          onclick: () => {
            fasi = [
              { id: uuid(), nome: stati.find(x => x === v.stato) ?? '', descrizione: '', dataPrevista: f.dataPrevista.value, dataConcordata: f.dataConcordata.value },
              { id: uuid(), nome: '', descrizione: '', dataPrevista: '', dataConcordata: '' },
            ];
            disegnaFasi(); segnala();
          },
        }, '+ Più fasi di consegna'));
        return;
      }
      const lista = fasi;
      editor.append(
        h('div', { class: 'fasi-riga intestazione small muted' }, h('span', {}, 'Fase'), h('span', {}, 'Descrizione'), h('span', {}), h('span', {}, 'Prevista'), h('span', {}, 'Concordata')),
        ...lista.map((x, i) => {
          const nome = h('input', { type: 'text', value: x.nome, list: 'stati-fasi', placeholder: 'es. Final (FIN)' });
          const descr = h('input', { type: 'text', value: x.descrizione, placeholder: 'facoltativa' });
          const pr = h('input', { type: 'date', value: x.dataPrevista });
          const co = h('input', { type: 'date', value: x.dataConcordata });
          nome.addEventListener('input', () => { x.nome = nome.value.trim(); });
          descr.addEventListener('input', () => { x.descrizione = descr.value.trim(); });
          pr.addEventListener('input', () => { x.dataPrevista = pr.value; });
          co.addEventListener('input', () => { x.dataConcordata = co.value; });
          const togli = h('button', { class: 'link small', title: 'Togli questa fase', onclick: () => { lista.splice(i, 1); if (!lista.length) fasi = null; disegnaFasi(); segnala(); } }, '✕');
          return h('div', { class: 'fasi-riga' }, nome, descr, togli, pr, co);
        }),
        h('datalist', { id: 'stati-fasi' }, stati.filter(x => x && x !== 'N/A').map(x => h('option', { value: x }))),
        h('button', { class: 'link small', onclick: () => { lista.push({ id: uuid(), nome: '', descrizione: '', dataPrevista: '', dataConcordata: '' }); disegnaFasi(); segnala(); } }, '+ Aggiungi fase'),
      );
    };
    const form = h('div', { class: 'edit-grid' },
      h('label', { class: 'field span2' }, h('span', {}, 'Titolo'), f.titolo),
      h('label', { class: 'field' }, h('span', {}, 'Area'), f.area),
      h('label', { class: 'field' }, h('span', {}, 'Pacchetto'), f.pacchetto),
      lblPrev, lblConc,
      editor,
      h('label', { class: 'field' }, h('span', {}, 'Stato'), f.stato),
      h('label', { class: 'field' }, h('span', {}, 'Tag'), f.tag),
      ...extra.map(x => h('label', { class: 'field' }, h('span', {}, x.c.nome), x.el)),
      h('label', { class: 'field span2' }, h('span', {}, 'Note'), f.note),
      h('div', { class: 'span2 row end' }, salva),
    );
    const read = (): Partial<VoceData> => ({
      titolo: f.titolo.value.trim(), area: f.area.value.trim(), pacchetto: f.pacchetto.value.trim(),
      dataPrevista: f.dataPrevista.value, dataConcordata: f.dataConcordata.value, stato: f.stato.value,
      tag: f.tag.value.split(',').map(t => t.trim()).filter(Boolean), note: f.note.value.trim(),
    });
    const changed = () => {
      const r = read();
      // con le fasi le date della voce non contano: restano come sono
      if (fasi) { delete r.dataPrevista; delete r.dataConcordata; }
      r.fasi = fasi ?? [];
      const out = Object.fromEntries(Object.entries(r).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(v[k as keyof VoceData]))) as Partial<VoceData>;
      // solo le colonne aggiunte che cambiano: le altre restano come sono (anche se nel frattempo un altro utente le ha modificate)
      const campi = Object.fromEntries(extra.map(x => [x.c.chiave, x.el.value.trim()]).filter(([k, x]) => x !== (v.campi[k] ?? '')));
      if (Object.keys(campi).length) out.campi = campi;
      return out;
    };
    form.addEventListener('input', () => { salva.disabled = !Object.keys(changed()).length; });
    salva.addEventListener('click', async () => { const c = changed(); if (Object.keys(c).length) await this.actions.saveVoce(v.id, c); });
    disegnaFasi();

    const revs = [...v.revisioni].reverse();
    const firstPdf = revs.flatMap(r => r.files).find(x => x.ext === 'pdf');

    this.layout(h('div', {},
      h('div', { class: 'title-row' },
        h('h2', { class: 'mono' }, v.codice),
        h('span', { class: 'pill' }, v.direzione === 'uscita' ? '↗ uscita' : '↘ ingresso'),
        v.ultimaRev ? h('span', { class: 'pill rev' }, 'Rev ' + v.ultimaRev) : null,
        v.puntualita ? h('span', { class: 'pill p-' + pillClass(v.puntualita) }, v.puntualita + (v.giorniRitardo ? ` +${v.giorniRitardo} gg` : '')) : null,
      ),
      h('dl', { class: 'facts' },
        h('dt', {}, 'Scadenza'), h('dd', {}, v.scadenza ? fmtDate(v.scadenza) + (v.concordataCorrente ? ' (concordata)' : '') + (v.fase ? ' · ' + v.fase : '') : '—'),
        h('dt', {}, v.direzione === 'uscita' ? 'Prima consegna' : 'Prima ricezione'), h('dd', {}, v.dataReale ? fmtDate(v.dataReale) : '—'),
        h('dt', {}, 'Stato'), h('dd', {}, v.stato ? h('span', { class: 'pill' }, v.stato) : '—'),
        v.direzione === 'uscita' ? [h('dt', {}, 'Esito del cliente'), h('dd', {}, this.esitoCliente(v))] : null,
      ),
      v.fasiEff.length ? this.sezioneFasi(v) : null,
      h('details', { class: 'block', open: true }, h('summary', {}, 'Dati della voce'), form),
      h('h3', {}, `Revisioni (${v.revisioni.length})`),
      revs.length ? h('div', { class: 'revs-list' }, revs.map(r => {
        const nota = h('input', { type: 'text', value: r.note, placeholder: 'cosa cambia / note di revisione' });
        nota.addEventListener('change', () => this.actions.saveRevNote(v.id, r.rev, nota.value.trim()));
        return h('div', { class: 'rev-block' },
          h('div', { class: 'row' },
            h('span', { class: 'pill rev' }, r.rev),
            h('span', { class: 'small' }, r.data ? fmtDate(r.data) : '—'),
            h('span', { class: 'spacer' }),
            ...r.spedizioni.map(id => { const s = p.state.spedizioni.get(id); return s ? h('button', { class: 'link small', onclick: () => this.actions.openSpedizione(id), title: s.oggetto }, '✉ ' + fmtDate(s.data)) : null; }),
          ),
          nota,
          h('ul', { class: 'files' }, r.filesCorrenti.map(x => this.fileItem(x))),
          // risposte del cliente a questa revisione, dalla più recente
          [...r.risposte].reverse().map((x, k) => h('div', { class: 'risposta' + (k ? ' vecchia' : '') },
            h('div', { class: 'row' },
              h('span', { class: 'small' }, '↩ Commenti del cliente'),
              x.esito ? h('span', { class: 'pill esito' }, x.esito) : h('span', { class: 'small muted' }, 'esito non indicato'),
              h('span', { class: 'spacer' }),
              h('button', { class: 'link small', title: 'Apri la risposta', onclick: () => this.actions.openSpedizione(x.spedizioneId) }, `ricevuti il ${fmtDate(x.data)}`),
            ),
            x.files.length ? h('ul', { class: 'files' }, x.files.map(f => this.fileItem(f, conCartella(f, x.files)))) : null,
          )),
          (() => {
            const cur = new Set(r.filesCorrenti.map(x => x.path.toLowerCase()));
            const old = r.files.filter(x => !cur.has(x.path.toLowerCase()));
            return old.length ? h('details', { class: 'older' }, h('summary', {}, `${old.length} file di invii precedenti della stessa revisione (sostituiti)`),
              h('ul', { class: 'files' }, old.map(x => this.fileItem(x)))) : null;
          })(),
        );
      })) : h('p', { class: 'muted small' }, 'Nessuna revisione registrata.'),
      h('details', { class: 'block' }, h('summary', {}, `Storico modifiche (${v.storico.length})`),
        h('ol', { class: 'history' }, [...v.storico].reverse().map(s => h('li', {},
          h('span', { class: 'muted small' }, `${new Date(s.at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })} · ${s.user}`),
          h('div', {}, s.testo))))),
    ), [v.codice, v.ultimaRev ? 'Rev ' + v.ultimaRev : '', v.titolo].filter(Boolean).join(' · '));
    if (firstPdf) void this.openPdf(firstPdf);
    else this.viewer.append(h('div', { class: 'preview-empty' }, 'Nessun PDF registrato per questa voce.'));
  }

  /** Fasi di consegna con l'esito, e a quale fase va ogni consegna (modificabile). */
  private sezioneFasi(v: Voce): Node {
    const p = this.project();
    const fs = v.fasiStato.filter(f => f.id);
    const nomeF = (f: Fase | undefined) => (f ? f.nome || f.descrizione || 'fase senza nome' : '—');
    const consegne = [...p.state.spedizioni.values()]
      .filter(s => !s.annullata && !s.risposta)
      .flatMap(s => s.items.filter(it => it.voceId === v.id).map(it => ({ s, it })))
      .sort((a, b) => a.s.data.localeCompare(b.s.data));
    return h('div', { class: 'fasi' },
      h('h3', {}, `Fasi di consegna (${fs.length})`),
      h('table', { class: 'grid fasi-tab' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Fase'), h('th', {}, 'Scadenza'), h('th', {}, v.direzione === 'uscita' ? 'Consegnata' : 'Ricevuta'), h('th', {}, ''))),
        h('tbody', {}, fs.map(f => h('tr', { class: f.consegna ? '' : f.puntualita === 'MANCANTE' ? 'riga-scaduta' : '' },
          h('td', { title: f.descrizione }, nomeF(f)),
          h('td', {}, f.scadenza ? fmtDate(f.scadenza) + (f.dataConcordata ? ' (conc.)' : '') : '—'),
          h('td', {}, f.consegna ? `${fmtDate(f.consegna)}${f.rev ? ' · Rev ' + f.rev : ''}` : '—'),
          h('td', {}, f.puntualita ? h('span', { class: 'pill p-' + pillClass(f.puntualita) }, f.puntualita + (f.giorniRitardo ? ` +${f.giorniRitardo}` : '')) : ''),
        )))),
      consegne.length ? h('details', { class: 'block' }, h('summary', {}, `A quale fase va ogni ${v.direzione === 'uscita' ? 'consegna' : 'ricezione'}`),
        h('p', { class: 'hint' }, '«Automatica» = la fase con la scadenza più vicina alla data. Cambiala se, per esempio, un nuovo invio della preliminary è stato preso per la final.'),
        h('div', { class: 'fasi-consegne' }, consegne.map(({ s, it }) => {
          const scelta = p.state.abbinamenti.get(`${s.id}|${v.id}`) ?? it.fase ?? '';
          const sel = h('select', {},
            h('option', { value: '' }, `automatica: ${nomeF(faseVicina(v.fasiEff, s.data))}`),
            v.fasiEff.map(f => h('option', { value: f.id, selected: f.id === scelta }, nomeF(f))));
          sel.addEventListener('change', () => void this.actions.abbinaFase(s.id, v.id, sel.value));
          return h('div', { class: 'row' },
            h('button', { class: 'link small', onclick: () => this.actions.openSpedizione(s.id), title: s.oggetto }, '✉ ' + fmtDate(s.data)),
            h('span', { class: 'pill rev' }, it.rev), h('span', { class: 'spacer' }), sel);
        }))) : null,
    );
  }

  /** Esito dell'ultima risposta del cliente, con la revisione a cui si riferisce e la data di ricezione dei commenti. */
  private esitoCliente(v: Voce): Node | string {
    const ultime = v.revisioni.flatMap(r => r.risposte.map(x => ({ rev: r.rev, ...x })));
    if (!ultime.length) return '—';
    const x = ultime.reduce((a, b) => (b.data >= a.data ? b : a));
    const vecchia = x.rev.toUpperCase() !== v.ultimaRev.toUpperCase();
    return h('span', {},
      x.esito ? h('span', { class: 'pill esito' }, x.esito) : 'commenti senza esito',
      h('span', { class: 'small muted' }, ` Rev ${x.rev}, ricevuto il ${fmtDate(x.data)}`),
      vecchia ? h('span', { class: 'small warn' }, ` · Rev ${v.ultimaRev} non ancora commentata`) : null,
    );
  }

  /* ------------------------------------------------------------ spedizione */

  /** Mostra di nuovo la voce o la spedizione aperta, con i dati aggiornati (es. dopo un annullamento). */
  riapri(): void {
    const st = this.project().state;
    if (this.aperta?.tipo === 'voce') { const v = st.voci.get(this.aperta.id); if (v) this.showVoce(v); else this.empty(); }
    else if (this.aperta?.tipo === 'spedizione') { const s = st.spedizioni.get(this.aperta.id); if (s) this.showSpedizione(s); else this.empty(); }
  }

  showSpedizione(s: Spedizione): void {
    const p = this.project();
    this.aperta = { tipo: 'spedizione', id: s.id };
    // codici delle voci create da questa registrazione: se è annullata, le voci possono non esserci più
    const codici = new Map((p.entry(s.entryId)?.events ?? []).flatMap(e => (e.type === 'voce' && e.fields.codice ? [[e.id, e.fields.codice] as const] : [])));
    const quando = (iso: string) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
    const annullaBtn = h('button', {
      class: 'danger small', title: 'La spedizione non conterà più; i documenti non vengono toccati e si può ripristinare',
      onclick: async () => {
        const ok = await conferma('Annulla registrazione', h('div', {},
          h('p', {}, `La ${s.risposta ? 'risposta del cliente' : 'spedizione'} del ${fmtDate(s.data)} («${s.oggetto}») non conterà più: date di consegna, revisioni ed esiti tornano come prima della registrazione.`),
          h('p', {}, 'Le voci create con questa registrazione e non usate altrove vengono nascoste. I documenti nelle cartelle non vengono toccati.'),
          h('p', { class: 'muted' }, 'La registrazione resta nel registro, barrata: si può ripristinare in qualunque momento.')), 'Annulla registrazione');
        if (ok) await this.actions.annullaRegistrazione(s.entryId, true);
      },
    }, 'Annulla registrazione');
    const firstPdf = s.items.flatMap(i => i.files).find(x => x.ext === 'pdf');
    this.layout(h('div', {},
      h('div', { class: 'title-row' },
        h('h2', {}, fmtDate(s.data)),
        h('span', { class: 'pill' }, s.risposta ? '↩ risposta del cliente' : s.direzione === 'uscita' ? '↗ consegna' : '↘ ricezione'),
        s.controparte ? h('span', { class: 'pill tag' }, s.controparte) : null,
      ),
      h('p', { class: 'doc-title' }, s.oggetto),
      s.annullata ? h('div', { class: 'callout warn annullata' },
        h('span', {}, `Registrazione annullata il ${quando(s.annullata.il)} da ${s.annullata.da}: non conta per date, revisioni ed esiti.`),
        h('button', { class: 'secondary small', onclick: () => void this.actions.annullaRegistrazione(s.entryId, false) }, 'Ripristina')) : null,
      h('dl', { class: 'facts' },
        h('dt', {}, 'Cartella'), h('dd', {}, h('button', { class: 'link small', onclick: () => this.copy(p.fullPath(s.cartella)) }, s.cartella)),
        h('dt', {}, 'Registrata'), h('dd', {}, h('span', {}, `${quando(s.registrataIl)} · ${s.registrataDa} `), s.annullata ? null : annullaBtn),
      ),
      h('h3', {}, `Documenti (${s.items.length})`),
      h('div', { class: 'revs-list' }, s.items.map(it => {
        const v = p.state.voci.get(it.voceId);
        return h('div', { class: 'rev-block' },
          h('div', { class: 'row' },
            h('button', { class: 'link mono', onclick: () => this.actions.openVoce(it.voceId) }, v?.codice ?? codici.get(it.voceId) ?? '(voce rimossa)'),
            h('span', { class: 'pill rev' }, it.rev),
            it.esito ? h('span', { class: 'pill esito' }, it.esito) : null,
            h('span', { class: 'small muted ellipsis' }, v?.titolo ?? ''),
          ),
          h('ul', { class: 'files' }, it.files.map(x => this.fileItem(x))),
        );
      })),
      s.allegati.length ? [h('h3', {}, `Allegati (${s.allegati.length})`), h('ul', { class: 'files' }, s.allegati.map(x => this.fileItem(x)))] : null,
    ), [fmtDate(s.data), s.controparte, s.oggetto].filter(Boolean).join(' · '));
    if (firstPdf) void this.openPdf(firstPdf);
    else this.viewer.append(h('div', { class: 'preview-empty' }, 'Nessun PDF in questa spedizione.'));
  }

  /* ------------------------------------------------------------ file */

  /** `nome`: testo mostrato al posto del nome del file (es. con la cartella, se due file si chiamano uguale). */
  private fileItem(f: FileRef, nome = f.name): HTMLElement {
    const full = this.project().fullPath(f.path);
    return h('li', {},
      h('span', { class: 'badge ext-' + f.ext }, (f.ext || '?').toUpperCase()),
      h('span', { class: 'fname', title: full }, nome),
      h('span', { class: 'muted small' }, fmtSize(f.size)),
      h('span', { class: 'actions' },
        f.ext === 'pdf' ? h('button', { class: 'link', onclick: () => { this.mostra('anteprima'); void this.openPdf(f); } }, 'Anteprima') : null,
        h('button', { class: 'link', title: 'Apri con l\'applicazione predefinita di Windows', onclick: () => this.openSystem(f) }, 'Apri'),
        h('button', { class: 'link', title: full, onclick: () => this.copy(full) }, 'Percorso'),
        h('button', { class: 'link', onclick: () => this.download(f) }, 'Scarica'),
      ),
    );
  }

  private async read(f: FileRef): Promise<File | null> {
    try { return await getFile(this.project().folder, f.path); }
    catch (e) {
      toast((e as DOMException).name === 'NotFoundError' ? `File non trovato: ${f.path}` : `Errore di lettura: ${(e as Error).message}`, 'err');
      return null;
    }
  }

  private async openPdf(f: FileRef): Promise<void> {
    const t = ++this.token;
    this.current = f;
    this.fileLabel.textContent = f.name;
    this.fileLabel.title = this.project().fullPath(f.path);
    clear(this.viewer);
    this.viewer.append(h('div', { class: 'preview-empty' }, 'Caricamento…'));
    const file = await this.read(f);
    if (t !== this.token) return;
    clear(this.viewer);
    if (!file) { this.viewer.append(h('div', { class: 'preview-empty err' }, 'File non trovato nel percorso registrato:', h('br'), h('span', { class: 'mono small' }, f.path))); return; }
    this.revoke();
    this.url = URL.createObjectURL(new Blob([file], { type: 'application/pdf' }));
    this.viewer.append(h('iframe', { src: this.url + PDF_VIEW, title: 'Anteprima ' + f.name }));
  }

  private async copy(text: string): Promise<void> {
    try { await navigator.clipboard.writeText(text); toast('Percorso copiato', 'ok'); } catch { toast(text); }
  }

  private async download(f: FileRef): Promise<void> {
    const file = await this.read(f);
    if (!file) return;
    const url = URL.createObjectURL(file);
    const a = h('a', { href: url, download: f.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}
