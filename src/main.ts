// Codex – avvio e guscio dell'applicazione.
import './style.css';
import { Project, sottocartelle, trovaRegistro } from './project';
import { ensurePermission, forgetProject, pickFolder, recentProjects, rememberProject, type RecentProject } from './fsroot';
import type { CodexEvent, ColonnaPersonalizzata, Direzione, Voce } from './model';
import { chiaveDa, nuovaColonna } from './colonne';
import { exportWorkbook } from './excel';
import { todayIso } from './state';
import { campiCodifica, campiVoce } from './naming';
import { alertBox, clear, conferma, h, modal, prompt, toast } from './ui/dom';
import { SpedizioniTable, VociTable } from './ui/tables';
import { DetailPanel } from './ui/detail';
import { importExcel } from './ui/import-excel';
import { registerShipment } from './ui/register-shipment';
import { editProjectSettings } from './ui/settings';
import { bulkEdit } from './ui/bulk';
import { exportSelected } from './ui/export-dialog';
import { PanelLayout } from './ui/layout';
import { apriCalendario, chiudiCalendario } from './ui/calendario';

const app = document.getElementById('app')!;
const DEV = import.meta.env.DEV && new URLSearchParams(location.search).has('dev');
/** Origini condivise tra più siti (es. tutte le GitHub Pages di un account): sconsigliate per dati reali. */
const SHARED_ORIGIN = /\.(github\.io|gitlab\.io|netlify\.app|pages\.dev|vercel\.app)$/i.test(location.hostname);
const LS = { user: 'codex.user', tab: 'codex.tab', aperte: 'codex.soloAperte', prossime: 'codex.prossime' };
function lsGet(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k: string, v: string): void { try { localStorage.setItem(k, v); } catch { /* ignorato */ } }

let project: Project | null = null;
let user = lsGet(LS.user) ?? (DEV ? 'sviluppo' : '');
type Tab = 'uscita' | 'ingresso' | 'spedizioni';
let tab: Tab = (lsGet(LS.tab) as Tab) || 'uscita';

/* ================================================================ avvio */

async function startScreen(msg = ''): Promise<void> {
  project = null;
  shellBuilt = false;
  const recenti = await recentProjects().catch(() => [] as RecentProject[]);
  clear(app);
  app.append(h('div', { class: 'start' },
    h('div', { class: 'start-card' },
      h('div', { class: 'brand big' }, 'Codex'),
      h('p', { class: 'muted' }, 'Registro dei documenti di progetto: LOD, revisioni e spedizioni'),
      msg ? h('div', { class: 'callout warn' }, msg) : null,
      SHARED_ORIGIN ? h('div', { class: 'callout warn' },
        h('b', {}, 'Indirizzo condiviso. '),
        `Codex è aperto da ${location.hostname}, un indirizzo che può ospitare anche altri siti dello stesso account: quei siti potrebbero accedere alle cartelle autorizzate qui. Usalo solo per prove; per i progetti reali pubblica Codex su un indirizzo dedicato (dominio aziendale o intranet).`) : null,
      recenti.length ? h('div', { class: 'recent' },
        h('h3', {}, 'Progetti recenti'),
        ...recenti.map(r => h('div', { class: 'recent-item' },
          h('button', { class: 'recent-open', onclick: () => openFolder(r.handle) },
            h('b', {}, r.nome), h('span', { class: 'muted small' }, r.percorso || r.handle.name)),
          h('button', { class: 'icon', title: 'Togli dall\'elenco', onclick: async () => { await forgetProject(r.id); void startScreen(); } }, '✕'),
        ))) : null,
      h('button', { class: 'primary', onclick: chooseFolder }, 'Apri la cartella di un progetto…'),
      h('p', { class: 'hint' }, 'Scegli la cartella del progetto sul server (es. \\\\server\\Progetti\\CLI\\CLI-001). Codex vede solo quella cartella: tiene il registro in una cartella _Codex (in cima o in una sottocartella, es. «00 Project Management») e legge i documenti senza modificarli.'),
    )));
}

async function chooseFolder(): Promise<void> {
  try { await openFolder(await pickFolder()); }
  catch (e) { if ((e as DOMException).name !== 'AbortError') toast('Impossibile aprire la cartella: ' + (e as Error).message, 'err'); }
}

async function openFolder(folder: FileSystemDirectoryHandle): Promise<void> {
  try {
    if (!(await ensurePermission(folder))) { await startScreen('Permesso non concesso: premi di nuovo e scegli «Consenti».'); return; }
    while (!user) user = (await prompt('Chi sei?', 'Nome con cui firmare registrazioni e modifiche (es. Mario Rossi):')) ?? '';
    lsSet(LS.user, user);
    let p: Project;
    // dove stava il registro l'ultima volta, per non cercarlo di nuovo nelle sottocartelle
    const chiave = 'codex.registro.' + folder.name;
    const reg = await trovaRegistro(folder, lsGet(chiave) ?? undefined);
    if (reg) p = await Project.open(folder, reg);
    else {
      const cartelle = await sottocartelle(folder);
      const dove = h('select', {},
        h('option', { value: '' }, `In cima alla cartella del progetto (${folder.name}\\_Codex)`),
        ...cartelle.map(c => h('option', { value: c, selected: /project management|gestione/i.test(c) }, `${c}\\_Codex`)));
      const ok = await modal({
        title: 'Nuovo registro', cancelValue: false,
        body: h('div', {},
          h('p', {}, `Nella cartella «${folder.name}» non c'è ancora un registro Codex. Crearlo? Verrà aggiunta solo la cartella _Codex; i documenti non vengono toccati.`),
          h('label', { class: 'field' }, h('span', {}, 'Dove creare il registro'), dove),
          h('p', { class: 'hint' }, 'In una sottocartella (es. «00 Project Management») Codex chiede di poter scrivere solo lì: il resto del progetto resta in sola lettura. I documenti si leggono comunque da tutta la cartella del progetto.')),
        buttons: [{ label: 'Annulla', value: false }, { label: 'Crea registro', value: true, primary: true }],
      });
      if (!ok) { await startScreen(); return; }
      const nome = (await prompt('Nuovo registro', 'Nome del progetto:', folder.name)) || folder.name;
      const rete = (await prompt('Percorso di rete', `Percorso completo della cartella del progetto «${folder.name}» (serve per copiare i percorsi dei file):`, '\\\\')) ?? '';
      p = await Project.create(folder, nome, rete === '\\\\' ? '' : rete, dove.value);
    }
    lsSet(chiave, p.posizione);
    project = p;
    if (!DEV) await rememberProject(folder, p.config.nome, p.config.percorsoRete).catch(() => undefined);
    buildShell();
    await refreshView();
    if (p.errori.length) toast(`${p.errori.length} file del registro illeggibili: ${p.errori.join(', ')}`, 'err');
    if (p.anomalie.length) {
      console.warn('Codex – file del registro anomali:', p.anomalie);
      await alertBox('Registro: file da verificare', h('div', {},
        h('p', {}, `${p.anomalie.length} file del registro hanno un contenuto incoerente (possibile modifica manuale sullo share). Le modifiche non valide sono state ignorate; le altre sono applicate.`),
        h('ul', { class: 'plain small' }, p.anomalie.slice(0, 20).map(a => h('li', {}, a)))));
    }
  } catch (e) {
    toast('Errore: ' + (e as Error).message, 'err');
    console.error(e);
  }
}

/* ================================================================ guscio */

let shellBuilt = false;
let voci: VociTable;
let sped: SpedizioniTable;
let detail: DetailPanel;
let countEl: HTMLElement, selEl: HTMLElement, titleEl: HTMLElement, bulkEl: HTMLElement;
const tabBtn: Partial<Record<Tab, HTMLButtonElement>> = {};
let vociHost: HTMLElement, spedHost: HTMLElement, aperteLbl: HTMLElement, colonneBtn: HTMLElement;
/** Indicatore "prossime consegne": slider dei giorni, conteggio e filtro "solo queste". */
let prossimeEl: HTMLElement, prossimeTitolo: HTMLElement, prossimeGiorni: HTMLElement, prossimeScadute: HTMLButtonElement, prossimeCal: HTMLButtonElement, prossimeGiorno: HTMLButtonElement, prossimeBtn: HTMLButtonElement, prossimeRange: HTMLInputElement;
let soloProssime = false;
let soloScadute = false;
/** Giorno scelto nel calendario delle consegne (aaaa-mm-gg, '' = nessuno). */
let giornoScelto = '';
/** Registrazioni fatte da questo utente in questa sessione, dalla più vecchia: Ctrl+Z annulla l'ultima. */
const fatte: string[] = [];

function aggiornaProssime(): void {
  if (!prossimeEl) return;
  const gg = Number(prossimeRange.value);
  const uscita = tab !== 'ingresso';
  prossimeTitolo.textContent = uscita ? 'Prossime consegne' : 'Prossime ricezioni';
  prossimeGiorni.textContent = gg ? `entro ${gg} ${gg === 1 ? 'giorno' : 'giorni'}` : 'spento';
  if (!gg) soloProssime = false;
  voci.setProssime(gg, soloProssime, soloScadute, giornoScelto);
  const { prossime, scadute } = voci.contaProssime();
  const n = gg ? prossime : 0;
  prossimeBtn.textContent = `${n} ${n === 1 ? 'documento' : 'documenti'}`;
  prossimeBtn.disabled = !gg;
  prossimeBtn.classList.toggle('attivo', soloProssime);
  prossimeBtn.title = soloProssime ? 'Mostra di nuovo tutte le voci' : `Mostra solo i documenti ${uscita ? 'da consegnare' : 'da ricevere'} entro ${gg} giorni (evidenziati nella tabella) e quelli già scaduti (in rosso)`;
  if (!scadute) soloScadute = false;
  prossimeScadute.textContent = `${scadute} ${scadute === 1 ? 'scaduto' : 'scaduti'}`;
  prossimeScadute.classList.toggle('attivo', soloScadute);
  prossimeScadute.title = soloScadute ? 'Mostra di nuovo tutte le voci'
    : `Mostra solo i documenti ${uscita ? 'non ancora consegnati' : 'non ancora ricevuti'} con la data (concordata o prevista) già passata (in rosso nella tabella)`;
  prossimeScadute.style.display = scadute ? '' : 'none';
  prossimeCal.title = `Calendario: quanti documenti ${uscita ? 'da consegnare' : 'da ricevere'} ci sono in ogni giorno; cliccando un giorno si vedono solo quelli`;
  prossimeGiorno.style.display = giornoScelto ? '' : 'none';
  if (giornoScelto) {
    const [a, m, g] = giornoScelto.split('-').map(Number);
    prossimeGiorno.textContent = `${new Date(a, m - 1, g).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })} ✕`;
    prossimeGiorno.title = `Mostra solo i documenti ${uscita ? 'da consegnare' : 'da ricevere'} con scadenza ${new Date(a, m - 1, g).toLocaleDateString('it-IT')}: clicca per togliere il filtro`;
  }
  prossimeEl.style.display = tab === 'spedizioni' ? 'none' : '';
}

/** Data a `gg` giorni da oggi (aaaa-mm-gg). */
function traGiorni(gg: number): string {
  const d = new Date();
  d.setDate(d.getDate() + gg);
  return todayIso(d);
}

function apriCalendarioConsegne(): void {
  const gg = Number(prossimeRange.value);
  apriCalendario(prossimeCal, {
    conteggi: voci.perGiorno(), oggi: todayIso(), limite: gg ? traGiorni(gg) : '', scelto: giornoScelto,
    onScegli: d => { giornoScelto = d; if (d) { soloProssime = false; soloScadute = false; } aggiornaProssime(); },
  });
}

/** Elenco delle colonne da spuntare; le modifiche si applicano subito e restano per questo progetto. */
async function openColonne(): Promise<void> {
  const lista = h('div', { class: 'colonne-lista' });
  const render = () => {
    clear(lista);
    for (const c of voci.colonne()) {
      const cb = h('input', { type: 'checkbox', checked: c.visibile });
      cb.addEventListener('change', () => voci.mostraColonna(c.field, cb.checked));
      lista.append(h('label', { class: 'check' }, cb, c.title, c.tipo !== 'base' ? h('span', { class: 'muted small' }, c.tipo === 'codifica' ? ' · codifica' : ' · aggiunta') : ''));
    }
  };
  render();

  // nuova colonna al volo: vale per tutto il progetto (configurazione condivisa)
  const nome = h('input', { type: 'text', placeholder: 'es. Responsabile' });
  const tipo = h('select', {}, h('option', { value: 'testo' }, 'Testo'), h('option', { value: 'data' }, 'Data'), h('option', { value: 'elenco' }, 'Elenco di valori'));
  const valori = h('input', { type: 'text', placeholder: 'valori separati da virgola' });
  const valoriLbl = h('label', { class: 'field grow' }, h('span', {}, 'Valori'), valori);
  valoriLbl.style.display = 'none';
  tipo.addEventListener('change', () => { valoriLbl.style.display = tipo.value === 'elenco' ? '' : 'none'; });
  const aggiungi = h('button', { class: 'primary small' }, '+ Aggiungi colonna');
  aggiungi.addEventListener('click', async () => {
    const n = nome.value.trim();
    if (!project || !n) { nome.focus(); return; }
    const tutte = voci.colonne();
    if (tutte.some(c => c.tipo !== 'codifica' && c.title.toLowerCase() === n.toLowerCase())) { toast(`Esiste già una colonna «${n}»`, 'err'); return; }
    aggiungi.disabled = true;
    try {
      await grantWrite();
      const t = tipo.value as ColonnaPersonalizzata['tipo'];
      const vals = valori.value.split(',').map(x => x.trim()).filter(Boolean);
      // un nome uguale a un campo della codifica (es. "Disegno") ne permette la correzione a mano
      const campiCod = campiCodifica(project.config.profili);
      const c = await project.aggiungiColonna(es => {
        const k = chiaveDa(n, []);
        return campiCod.includes(k) && !es.some(x => x.chiave === k) ? { chiave: k, nome: n, tipo: t, valori: t === 'elenco' ? vals : [] } : nuovaColonna(n, t, vals, es);
      });
      await refreshView();
      nome.value = ''; valori.value = '';
      render();
      toast(`Colonna «${c.nome}» aggiunta per tutto il progetto`, 'ok');
    } catch (e) { toast((e as Error).message, 'err'); }
    finally { aggiungi.disabled = false; }
  });
  nome.addEventListener('keydown', e => { if (e.key === 'Enter') aggiungi.click(); });

  const body = h('div', {},
    h('p', { class: 'hint' }, 'Per cambiare l\'ordine trascina l\'intestazione della colonna nella tabella; per la larghezza trascinane il bordo. Le scelte restano su questo PC, per questo progetto.'),
    lista,
    h('button', { class: 'link', onclick: async () => { await voci.ripristina(); render(); } }, 'Ripristina le colonne predefinite'),
    h('div', { class: 'nuova-colonna' },
      h('h4', {}, 'Nuova colonna'),
      h('div', { class: 'row wrap' },
        h('label', { class: 'field grow' }, h('span', {}, 'Nome'), nome),
        h('label', { class: 'field' }, h('span', {}, 'Tipo'), tipo),
        valoriLbl,
        aggiungi,
      ),
      h('p', { class: 'hint' }, 'La colonna si aggiunge per tutti gli utenti del progetto. I valori si inseriscono nella scheda della voce, con Modifica… su più voci o da Excel. Rinomina ed eliminazione in Impostazioni.'),
    ),
  );
  await modal({ title: 'Colonne', body, cancelValue: undefined, buttons: [{ label: 'Chiudi', value: undefined, primary: true }] });
}

function buildShell(): void {
  shellBuilt = true;
  clear(app);
  const search = h('input', { type: 'search', placeholder: 'Cerca codice, titolo, note, tag…', class: 'search' });
  search.addEventListener('input', () => { voci.setRicerca(search.value); sped.setRicerca(search.value); });
  const aperte = h('input', { type: 'checkbox', checked: lsGet(LS.aperte) === '1' });
  aperte.addEventListener('change', () => { voci.setSoloAperte(aperte.checked); lsSet(LS.aperte, aperte.checked ? '1' : '0'); });
  aperteLbl = h('label', { class: 'toggle', title: 'Nasconde le voci già consegnate/ricevute e quelle N/A' }, aperte, 'Solo da fare');
  prossimeRange = h('input', { type: 'range', min: '0', max: '90', step: '1', value: lsGet(LS.prossime) ?? '14', 'aria-label': 'Giorni da oggi' }) as HTMLInputElement;
  prossimeRange.addEventListener('input', () => { lsSet(LS.prossime, prossimeRange.value); aggiornaProssime(); });
  prossimeBtn = h('button', { class: 'chip prossime-n', onclick: () => { soloProssime = !soloProssime; if (soloProssime) { soloScadute = false; giornoScelto = ''; } aggiornaProssime(); } }) as HTMLButtonElement;
  prossimeScadute = h('button', { class: 'chip prossime-scadute', onclick: () => { soloScadute = !soloScadute; if (soloScadute) { soloProssime = false; giornoScelto = ''; } aggiornaProssime(); } }) as HTMLButtonElement;
  prossimeCal = h('button', { class: 'chip prossime-cal', 'aria-label': 'Calendario delle consegne', onclick: apriCalendarioConsegne }, '📅') as HTMLButtonElement;
  prossimeGiorno = h('button', { class: 'chip prossime-giorno attivo', onclick: () => { giornoScelto = ''; aggiornaProssime(); } }) as HTMLButtonElement;
  prossimeEl = h('div', { class: 'prossime', title: 'Documenti con scadenza (concordata o, se manca, prevista) da oggi al numero di giorni scelto, non ancora consegnati/ricevuti: evidenziati nella tabella' },
    prossimeTitolo = h('span', { class: 'prossime-titolo' }), prossimeRange, prossimeGiorni = h('span', { class: 'prossime-gg' }), prossimeBtn, prossimeScadute, prossimeCal, prossimeGiorno);
  countEl = h('span', { class: 'muted small count', title: 'Voci mostrate con i filtri attuali, su tutte quelle della scheda' });
  selEl = h('span', { class: 'small sel-count' });
  bulkEl = h('span', { class: 'bulk' },
    h('button', { class: 'secondary small', onclick: doBulkEdit }, 'Modifica…'),
    h('button', { class: 'secondary small', onclick: doExportSelected, title: 'Zip dei file in ultima revisione o binder PDF' }, 'Esporta zip / binder…'),
  );
  titleEl = h('button', { class: 'project-name', title: 'Cambia progetto', onclick: () => startScreen() });
  const userBtn = h('button', { class: 'chip', title: 'Cambia nome utente' }, '👤 ' + user);
  userBtn.addEventListener('click', async () => {
    const n = await prompt('Nome utente', 'Nome con cui firmare registrazioni e modifiche:', user);
    if (n) { user = n; lsSet(LS.user, n); userBtn.textContent = '👤 ' + n; }
  });
  for (const [t, label] of [['uscita', '↗ In uscita'], ['ingresso', '↘ In ingresso'], ['spedizioni', '✉ Spedizioni']] as [Tab, string][]) {
    tabBtn[t] = h('button', { class: 'tab', onclick: () => setTab(t) }, label);
  }
  vociHost = h('div', { class: 'table-host' });
  spedHost = h('div', { class: 'table-host' });
  const detailEl = h('aside', { class: 'preview' });
  const split = h('div', { class: 'hsplit' });
  const content = h('main', { class: 'content' }, h('div', { class: 'tables' }, vociHost, spedHost), split, detailEl);
  const panel = new PanelLayout(content, split, detailEl);
  panel.onChange(() => { voci?.redraw(); sped?.redraw(); });

  app.append(
    h('header', { class: 'topbar' },
      h('div', { class: 'brand' }, 'Codex'),
      titleEl,
      h('button', { class: 'secondary small', onclick: openSettings }, 'Impostazioni'),
      h('div', { class: 'tabs' }, tabBtn.uscita!, tabBtn.ingresso!, tabBtn.spedizioni!),
      h('span', { class: 'spacer' }),
      userBtn,
    ),
    h('div', { class: 'toolbar' },
      h('button', { class: 'primary', onclick: chooseShipment, title: 'Scegli la cartella di una consegna o ricezione' }, 'Registra spedizione…'),
      h('button', { class: 'secondary', onclick: chooseExcel }, 'Importa Excel…'),
      h('button', { class: 'secondary', onclick: doExport }, 'Esporta Excel'),
      h('button', { class: 'secondary', onclick: doRefresh, title: 'Rilegge il registro, comprese le modifiche degli altri utenti' }, 'Aggiorna'),
      search,
      countEl,
      aperteLbl,
      h('button', { class: 'link', onclick: () => { voci.clearHeaderFilters(); sped.clearHeaderFilters(); search.value = ''; voci.setRicerca(''); sped.setRicerca(''); } }, 'Azzera filtri'),
      colonneBtn = h('button', { class: 'secondary small', onclick: openColonne, title: 'Scegli le colonne da mostrare; per spostarle trascina l\'intestazione' }, 'Colonne…'),
      prossimeEl,
      h('span', { class: 'spacer' }),
      bulkEl, selEl,
    ),
    content,
    h('div', { class: 'drop-overlay' }, h('div', {}, 'Rilascia una cartella di spedizione o un file Excel')),
  );

  voci = new VociTable(vociHost, {
    onActivate: v => { const x = project?.state.voci.get(v.id); if (x) detail.showVoce(x); },
    onSelectionChange: rs => updateSel(rs.length),
    onFiltered: updateCount,
  });
  voci.setSoloAperte(aperte.checked);
  sped = new SpedizioniTable(spedHost, {
    onActivate: s => { const x = project?.state.spedizioni.get(s.id); if (x) detail.showSpedizione(x); },
    onFiltered: updateCount,
  });
  detail = new DetailPanel(detailEl, () => project!, {
    saveVoce: async (id, fields) => { fatto('Voce salvata', await write([{ type: 'voce', id, fields }], 'Modifica dal sito')); reopenVoce(id); },
    saveRevNote: async (voceId, rev, note) => { await write([{ type: 'revisione', voceId, rev, fields: { note } }], 'Modifica dal sito'); },
    openVoce: id => { const v = project?.state.voci.get(id); if (v) { setTab(v.direzione); detail.showVoce(v); } },
    openSpedizione: id => { const s = project?.state.spedizioni.get(id); if (s) { setTab('spedizioni', false); detail.showSpedizione(s); } },
    annullaRegistrazione: (entryId, annullata) => annulla(entryId, annullata),
    abbinaFase: async (spedizioneId, voceId, fase) => {
      fatto('Fase della consegna aggiornata', await write([{ type: 'abbina-fase', spedizioneId, voceId, fase }], 'Modifica dal sito'));
      reopenVoce(voceId);
    },
  }, panel);
  installDrop();
  // Ctrl+Z fuori dai campi di testo (lì resta l'annulla del browser) e senza finestre aperte
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    void ctrlZ();
  });
  setTab(tab, false);
}

function reopenVoce(id: string): void {
  const v = project?.state.voci.get(id);
  if (v) detail.showVoce(v);
}

function setTab(t: Tab, resetDetail = true): void {
  if (t !== tab) { giornoScelto = ''; chiudiCalendario(); }
  tab = t;
  lsSet(LS.tab, t);
  for (const [k, b] of Object.entries(tabBtn)) b!.classList.toggle('active', k === t);
  const isSped = t === 'spedizioni';
  vociHost.style.display = isSped ? 'none' : '';
  spedHost.style.display = isSped ? '' : 'none';
  aperteLbl.style.display = isSped ? 'none' : '';
  colonneBtn.style.display = isSped ? 'none' : '';
  if (!isSped) voci.setDirezione(t);
  aggiornaProssime();
  (isSped ? sped : voci).redraw();
  if (resetDetail) detail.empty();
  updateSel(isSped ? 0 : voci.selectedIds().length);
  updateCount();
}

function updateSel(n: number): void {
  selEl.textContent = n ? `${n} selezionate` : '';
  bulkEl.style.display = n && tab !== 'spedizioni' ? '' : 'none';
}

function updateCount(): void {
  if (!project) return;
  const { visibili, totali } = tab === 'spedizioni' ? sped.count() : voci.count();
  const tot = tab === 'spedizioni' ? project.state.spedizioni.size : [...project.state.voci.values()].filter(v => v.direzione === tab).length;
  countEl.textContent = visibili === tot ? `${tot} ${tab === 'spedizioni' ? 'spedizioni' : 'voci'}` : `${visibili} di ${tot}`;
  void totali;
}

async function refreshView(): Promise<void> {
  if (!project || !shellBuilt) return;
  titleEl.textContent = project.config.nome + ' ▾';
  const vs = [...project.state.voci.values()];
  const ritardi = (d: Direzione) => vs.filter(v => v.direzione === d && v.puntualita === 'MANCANTE').length;
  tabBtn.uscita!.textContent = `↗ In uscita (${vs.filter(v => v.direzione === 'uscita').length})`;
  tabBtn.ingresso!.textContent = `↘ In ingresso (${vs.filter(v => v.direzione === 'ingresso').length})`;
  tabBtn.spedizioni!.textContent = `✉ Spedizioni (${[...project.state.spedizioni.values()].filter(s => !s.annullata).length})`;
  for (const d of ['uscita', 'ingresso'] as Direzione[]) if (ritardi(d)) tabBtn[d]!.append(h('span', { class: 'pill p-mancante', title: 'Scadute e non ancora consegnate/ricevute' }, String(ritardi(d))));
  // campi della codifica (progetto, gruppo, disegno…) ricavati dai nomi dei file o dal codice: una colonna ciascuno
  const profili = project.config.profili;
  await voci.configura(project.folder.name, campiCodifica(profili), project.config.colonne);
  await voci.setData(vs.map(v => ({
    ...v,
    campi: { ...campiVoce(v.codice, v.revisioni.flatMap(r => [...r.filesCorrenti, ...r.files]).map(f => f.name), profili), ...v.campi },
  })));
  await sped.setData([...project.state.spedizioni.values()].sort((a, b) => b.data.localeCompare(a.data)));
  aggiornaProssime();
  updateCount();
}

/** Scrive eventi nel registro, rileggendo prima le modifiche degli altri. Restituisce l'id del file scritto. */
async function write(events: CodexEvent[], descrizione: string): Promise<string> {
  if (!project || !events.length) return '';
  try {
    await grantWrite();
    const id = await project.append(user, events, descrizione);
    if (id && !events.some(e => e.type === 'annulla')) fatte.push(id);
    await project.refresh();
    await refreshView();
    return id;
  } catch (e) {
    toast('Salvataggio non riuscito: ' + (e as Error).message, 'err');
    throw e;
  }
}

/**
 * La scrittura sul registro (_Codex) si chiede solo quando serve. Chrome vuole che la richiesta parta da un clic:
 * se il clic originale è troppo lontano nel tempo, si chiede un clic esplicito.
 */
async function grantWrite(): Promise<void> {
  if (!project || await project.canWrite()) return;
  try { await project.ensureWrite(); return; }
  catch (e) { if ((e as DOMException).name !== 'SecurityError') throw e; }
  const ok = await modal({
    title: 'Permesso di scrittura', cancelValue: false,
    body: h('p', {}, `Per salvare, Codex deve poter scrivere nel registro del progetto, ${project.percorsoRegistro} (solo lì: i documenti restano in sola lettura).`),
    buttons: [{ label: 'Annulla', value: false }, { label: 'Consenti', value: true, primary: true }],
    onBeforeClose: async v => { if (v) await project!.ensureWrite(); return true; },
  });
  if (!ok) throw new Error('Salvataggio annullato: permesso di scrittura non concesso');
}

/** Messaggio di conferma con il pulsante «Annulla» (stesso effetto di Ctrl+Z subito dopo). */
function fatto(testo: string, entryId: string): void {
  if (entryId) toast(testo, 'ok', undefined, { label: 'Annulla', run: () => void annulla(entryId, true) });
}

/** Annulla o ripristina una registrazione: scrive un nuovo file nel registro, quello originale resta. */
async function annulla(entryId: string, annullata: boolean): Promise<void> {
  if (!project) return;
  const e = project.entry(entryId);
  const cosa = e?.descrizione ? `«${e.descrizione}»` : 'la registrazione';
  try {
    await write([{ type: 'annulla', entryId, annullata }], `${annullata ? 'Annullata' : 'Ripristinata'} ${e?.descrizione ?? 'registrazione'}`);
  } catch { return; }
  const i = fatte.lastIndexOf(entryId);
  if (annullata && i >= 0) fatte.splice(i, 1);
  // ripristinata una propria registrazione di questa sessione: Ctrl+Z la può di nuovo annullare
  else if (!annullata && i < 0 && e?.user === user) fatte.push(entryId);
  detail.riapri();
  toast(`${annullata ? 'Annullata' : 'Ripristinata'} ${cosa}`, 'ok', undefined,
    { label: annullata ? 'Ripristina' : 'Annulla', run: () => void annulla(entryId, !annullata) });
}

/** Ctrl+Z: annulla l'ultima registrazione fatta da questo utente in questa sessione, dopo conferma. */
async function ctrlZ(): Promise<void> {
  if (!project) return;
  const id = fatte[fatte.length - 1];
  const e = id ? project.entry(id) : undefined;
  if (!id || !e) {
    toast('Niente da annullare: Ctrl+Z annulla le tue registrazioni di questa sessione. Per le altre usa «Annulla registrazione» nella scheda della spedizione.', 'info', 6000);
    return;
  }
  const ora = new Date(e.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  if (!(await conferma('Annulla l\'ultima operazione', `Annullare «${e.descrizione ?? 'registrazione'}» delle ${ora}? Si potrà ripristinare.`, 'Annulla operazione'))) return;
  await annulla(id, true);
}

async function doRefresh(): Promise<void> {
  if (!project) return;
  await project.refresh();
  await refreshView();
  toast('Registro aggiornato', 'ok');
}

async function openSettings(): Promise<void> {
  if (!project) return;
  const cfg = await editProjectSettings(project.config, project.percorsoRegistro);
  if (!cfg) return;
  await grantWrite();
  await project.saveConfig(cfg);
  if (!DEV) await rememberProject(project.folder, cfg.nome, cfg.percorsoRete).catch(() => undefined);
  await refreshView();
  toast('Impostazioni salvate', 'ok');
}

/* ================================================================ azioni */

async function chooseShipment(): Promise<void> {
  if (!project) return;
  try {
    const dir = await window.showDirectoryPicker({ id: 'codex-spedizione', startIn: project.folder, mode: 'read' });
    await doShipment(dir);
  } catch (e) { if ((e as DOMException).name !== 'AbortError') toast((e as Error).message, 'err'); }
}

async function doShipment(dir: FileSystemDirectoryHandle): Promise<void> {
  if (!project) return;
  await project.refresh();
  const r = await registerShipment(project, dir, tab === 'ingresso' ? 'ingresso' : 'uscita');
  if (!r) return;
  const id = await write(r.events, r.descrizione);
  const n = r.events.filter(e => e.type === 'spedizione').reduce((k, e) => k + (e.type === 'spedizione' ? e.items.length : 0), 0);
  const risposta = r.events.some(e => e.type === 'spedizione' && e.data.risposta);
  fatto(risposta ? `Risposta del cliente registrata: ${n} documenti commentati` : `Spedizione registrata: ${n} documenti`, id);
  setTab('spedizioni');
}

async function chooseExcel(): Promise<void> {
  try {
    const [fh] = await window.showOpenFilePicker({ id: 'codex-excel', types: [{ description: 'Excel / CSV', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx', '.xlsm'], 'application/vnd.ms-excel': ['.xls'], 'text/csv': ['.csv'] } }] });
    await doImport(await fh.getFile());
  } catch (e) { if ((e as DOMException).name !== 'AbortError') toast((e as Error).message, 'err'); }
}

async function doImport(file: File): Promise<void> {
  if (!project) return;
  await project.refresh();
  const r = await importExcel(file, project, tab === 'ingresso' ? 'ingresso' : 'uscita');
  if (!r) return;
  await grantWrite();
  await project.saveConfig({ ...project.config, mappaturaExcel: r.mapping });
  fatto(`Import completato: ${r.events.length} voci aggiornate`, await write(r.events, r.descrizione));
}

async function doExport(): Promise<void> {
  if (!project) return;
  const rows = tab === 'spedizioni' ? [...project.state.voci.values()] : voci.visibleData().map(v => project!.state.voci.get(v.id)!).filter(Boolean);
  const buf = exportWorkbook(rows.sort((a, b) => a.direzione.localeCompare(b.direzione) || a.codice.localeCompare(b.codice, 'it', { numeric: true })), project.state.spedizioni, project.config.nome, project.config.colonne);
  const name = `${project.config.nome.replace(/[\\/:*?"<>|]+/g, '-')}_LOD_${todayIso()}.xlsx`;
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(`Esportate ${rows.length} voci in ${name}`, 'ok');
}

function selectedVoci(): Voce[] {
  return voci.selectedInOrder().map(id => project!.state.voci.get(id)).filter((v): v is Voce => !!v);
}

async function doBulkEdit(): Promise<void> {
  if (!project) return;
  const sel = selectedVoci();
  const events = await bulkEdit(sel, project.config.stati, project.config.colonne);
  if (!events) return;
  if (!events.length) { toast('Nessuna voce cambiata: i valori erano già quelli indicati'); return; }
  fatto(`${events.length} voci modificate`, await write(events, 'Modifica multipla dal sito'));
}

async function doExportSelected(): Promise<void> {
  if (project) await exportSelected(project, selectedVoci());
}

function installDrop(): void {
  let depth = 0;
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  const inDialog = (e: Event) => (e.target as HTMLElement).closest?.('dialog');
  window.addEventListener('dragenter', e => { if (!hasFiles(e) || inDialog(e)) return; depth++; document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) document.body.classList.remove('dragging'); });
  window.addEventListener('dragover', e => { if (hasFiles(e) && !inDialog(e)) e.preventDefault(); });
  window.addEventListener('drop', async e => {
    if (inDialog(e)) return;
    e.preventDefault();
    depth = 0;
    document.body.classList.remove('dragging');
    const item = [...(e.dataTransfer?.items ?? [])].find(i => i.kind === 'file');
    const hd = await item?.getAsFileSystemHandle();
    if (!hd) return;
    if (hd.kind === 'directory') await doShipment(hd as FileSystemDirectoryHandle);
    else if (/\.(xlsx|xlsm|xls|csv)$/i.test(hd.name)) await doImport(await (hd as FileSystemFileHandle).getFile());
    else await alertBox('Codex', 'Trascina la cartella di una spedizione oppure un file Excel con la LOD.');
  });
}

/* ================================================================ main */

async function main(): Promise<void> {
  if (DEV) {
    const { devProjectFolder, devSubfolder } = await import('./devfs');
    (window as unknown as Record<string, unknown>).codexDev = {
      spedizione: (rel: string) => doShipment(devSubfolder(rel)),
      importa: async (url: string) => doImport(new File([await (await fetch(url)).blob()], url.split('/').pop()!)),
    };
    await openFolder(devProjectFolder());
    return;
  }
  if (!('showDirectoryPicker' in window)) {
    clear(app);
    app.append(h('div', { class: 'start' }, h('div', { class: 'start-card' },
      h('div', { class: 'brand big' }, 'Codex'),
      h('div', { class: 'callout warn' }, 'Questo browser non consente l\'accesso alle cartelle. Apri Codex con Google Chrome da un indirizzo https.'))));
    return;
  }
  await startScreen();
}

main().catch(e => { console.error(e); void alertBox('Errore', String((e as Error).message ?? e)); });
