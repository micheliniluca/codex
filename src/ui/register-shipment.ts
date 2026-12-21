// Registrazione di una cartella di consegna/ricezione come spedizione.
import type { CodexEvent, Direzione, FileRef, Voce } from '../model';
import type { Project } from '../project';
import { uuid } from '../project';
import { getFile, relPath } from '../fsroot';
import { listFiles, proposeShipment, shipmentEvents, type ShipmentProposal } from '../shipment';
import { proposeRisposta, righeReport, rispostaEvents, tabelleDocx, type RigaReport, type RispostaProposal } from '../risposta';
import { readWorkbook } from '../excel';
import { faseProposta, indexByCodice, normCodice } from '../state';
import { add, alertBox, clear, fmtDate, h, modal } from './dom';

type Tipo = Direzione | 'risposta';

/** Report di risposta del cliente nella cartella (Word o Excel con una colonna dell'esito di approvazione). */
async function cercaReport(project: Project, files: FileRef[]): Promise<{ nome: string; righe: Map<string, RigaReport> }> {
  for (const f of files.filter(x => ['docx', 'xlsx', 'xlsm', 'xls', 'csv'].includes(x.ext)).sort((a, b) => a.path.length - b.path.length)) {
    if (f.size > 20 * 1048576) continue;
    try {
      const buf = await (await getFile(project.folder, f.path)).arrayBuffer();
      const tabelle = f.ext === 'docx' ? await tabelleDocx(buf) : readWorkbook(buf).map(sh => sh.righe.map(r => r.map(c => (c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? '')))));
      const righe = righeReport(tabelle);
      if (righe.size) return { nome: f.name, righe };
    } catch { /* file non leggibile: si prova il successivo */ }
  }
  return { nome: '', righe: new Map() };
}

export async function registerShipment(project: Project, dir: FileSystemDirectoryHandle, direzioneDefault: Direzione): Promise<{ events: CodexEvent[]; descrizione: string } | null> {
  const rel = await relPath(project.folder, dir);
  if (rel === null) {
    await alertBox('Registra spedizione', `La cartella «${dir.name}» non è dentro la cartella del progetto: Codex può registrare solo documenti del progetto aperto.`);
    return null;
  }
  const gia = [...project.state.spedizioni.values()].find(s => !s.annullata && s.cartella.toLowerCase() === rel.toLowerCase());
  const files = await listFiles(dir, rel);
  if (!files.length) { await alertBox('Registra spedizione', 'La cartella è vuota.'); return null; }

  let direzione = direzioneDefault;
  let prop: ShipmentProposal = proposeShipment(rel, files, project.config.profili, project.state.voci.values(), direzione, project.config.controparte);
  // risposta del cliente: proposta se nella cartella c'è un report con l'esito di approvazione
  const report = await cercaReport(project, files);
  const risp: RispostaProposal = proposeRisposta(rel, files, project.state.voci.values(), project.config.profili, report.righe, report.nome, project.config.controparte);
  let tipo: Tipo = report.righe.size && risp.items.length ? 'risposta' : direzione;
  if (tipo === 'risposta') prop.data.controparte = risp.data.controparte;

  const data = h('input', { type: 'date', value: prop.data.data });
  const controparte = h('input', { type: 'text', value: prop.data.controparte });
  const oggetto = h('input', { type: 'text', value: prop.data.oggetto });
  const selDir = h('select', {},
    h('option', { value: 'uscita', selected: tipo === 'uscita' }, '↗ Consegna (uscita)'),
    h('option', { value: 'ingresso', selected: tipo === 'ingresso' }, '↘ Ricezione (ingresso)'),
    h('option', { value: 'risposta', selected: tipo === 'risposta' }, '↩ Risposta del cliente (commenti, approvazione)'));
  const lblData = h('span', {}, '');
  const lblControparte = h('span', {}, '');

  const crea = h('input', { type: 'checkbox', checked: true });
  const note = h('input', { type: 'text', placeholder: 'facoltative' });
  const box = h('div', {});
  /** Abbinamenti manuali dei file non riconosciuti: path → {codice, rev}. */
  const manual = new Map<string, { codice: HTMLInputElement; rev: HTMLInputElement }>();
  /** Fase scelta a mano per i documenti con più fasi: "codice|rev" → id della fase (assente = automatica). */
  const fasiScelte = new Map<string, string>();
  const chiaveItem = (i: { codice: string; rev: string }) => `${normCodice(i.codice)}|${i.rev.toUpperCase()}`;
  /** Prima opzione ("auto: …") di ogni selettore di fase: si aggiorna se cambia la data. */
  const opzioniAuto: { opt: HTMLOptionElement; voce: Voce }[] = [];
  const testoAuto = (v: Voce) => { const a = faseProposta(v, data.value); return `auto: ${a ? a.nome || a.descrizione : '—'}`; };
  data.addEventListener('change', () => { for (const x of opzioniAuto) x.opt.textContent = testoAuto(x.voce); });
  /** Selettore della fase: "automatica" propone la fase con la scadenza più vicina alla data della spedizione. */
  const selFase = (i: { codice: string; rev: string; voce: Voce | null }) => {
    const v = i.voce;
    if (!v || v.fasiEff.length < 2) return '';
    const fs = v.fasiStato.filter(f => f.id);
    const auto = h('option', { value: '' }, testoAuto(v));
    opzioniAuto.push({ opt: auto, voce: v });
    const sel = h('select', { title: 'Fase di consegna che questo invio chiude («auto»: la fase con la scadenza più vicina alla data)' },
      auto,
      fs.map(f => h('option', { value: f.id, selected: fasiScelte.get(chiaveItem(i)) === f.id },
        `${f.nome || f.descrizione || 'fase'}${f.scadenza ? ' – ' + fmtDate(f.scadenza) : ''}${f.consegna ? ' (già consegnata)' : ''}`)));
    sel.addEventListener('change', () => { if (sel.value) fasiScelte.set(chiaveItem(i), sel.value); else fasiScelte.delete(chiaveItem(i)); });
    return sel;
  };

  /** Esiti proposti: quelli del cliente nelle Impostazioni e quelli trovati nel report. */
  const esiti = [...new Set([...project.config.esiti, ...[...report.righe.values()].map(r => r.esito)].filter(Boolean))];

  function renderRisposta() {
    const selTutti = h('select', {}, h('option', { value: '' }, '— esito per tutti —'), esiti.map(e => h('option', { value: e }, e)));
    selTutti.addEventListener('change', () => { if (selTutti.value) { risp.items.forEach(i => { i.esito = selTutti.value; }); renderRisposta(); } });
    clear(box);
    add(box,
      h('p', { class: 'hint' }, report.nome
        ? `Revisione ed esito letti dal report «${report.nome}». Controlla e correggi dove serve: i commenti vengono collegati alla revisione consegnata, la data è quella di ricezione dei commenti.`
        : 'Nessun report con l\'esito trovato nella cartella: indica revisione ed esito per ogni documento. È proposta l\'ultima revisione consegnata.'),
      h('div', { class: 'row wrap' }, h('h3', { class: 'grow' }, `Documenti commentati (${risp.items.length})`), esiti.length ? selTutti : null),
      risp.items.length ? h('div', { class: 'scroll' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Codice'), h('th', {}, 'Titolo'), h('th', {}, 'Rev commentata'), h('th', {}, 'Esito'), h('th', {}, 'File ricevuti'))),
        h('tbody', {}, risp.items.map(i => {
          const revs = [...new Set([...i.voce.revisioni.map(r => r.rev), i.rev].filter(Boolean))];
          const selRev = h('select', { class: 'mono' }, revs.map(r => {
            const rv = i.voce.revisioni.find(x => x.rev === r);
            return h('option', { value: r, selected: r === i.rev }, rv?.data ? `${r} – ${fmtDate(rv.data)}` : r);
          }));
          selRev.addEventListener('change', () => { i.rev = selRev.value; });
          const selEsito = h('select', {}, h('option', { value: '' }, '—'), [...new Set([...esiti, i.esito].filter(Boolean))].map(e => h('option', { value: e, selected: e === i.esito }, e)));
          selEsito.addEventListener('change', () => { i.esito = selEsito.value; });
          return h('tr', { class: i.rev ? '' : 'warnrow' },
            h('td', { class: 'mono' }, i.voce.codice),
            h('td', { class: 'small ellipsis' }, i.voce.titolo),
            h('td', {}, selRev, i.origineRev === 'ultima' ? h('span', { class: 'small muted' }, ' ultima consegnata') : null),
            h('td', {}, selEsito),
            h('td', {}, i.files.map(f => h('span', { class: 'badge ext-' + f.ext, title: f.path }, f.ext.toUpperCase()))),
          );
        })))) : h('p', { class: 'muted' }, 'Nessun file della cartella corrisponde a un documento in uscita: le cartelle o i file devono iniziare con il codice del documento.'),
      risp.allegati.length ? [h('h3', {}, `Allegati della risposta (${risp.allegati.length})`), h('ul', { class: 'plain small' }, risp.allegati.map(f => h('li', {}, f.name)))] : null,
    );
  }

  function render() {
    lblData.textContent = tipo === 'risposta' ? 'Data ricezione commenti' : 'Data';
    lblControparte.textContent = tipo === 'uscita' ? 'Destinatario' : 'Mittente';
    if (tipo === 'risposta') { renderRisposta(); return; }
    clear(box);
    manual.clear();
    opzioniAuto.length = 0;
    const nuovi = prop.items.filter(i => !i.voce).length;
    const conFasi = prop.items.some(i => (i.voce?.fasiEff.length ?? 0) > 1);
    add(box,
      h('h3', {}, `Documenti riconosciuti (${prop.items.length})`),
      prop.items.length ? h('div', { class: 'scroll' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Codice'), h('th', {}, 'Rev'), h('th', {}, 'Voce LOD'), conFasi ? h('th', {}, 'Fase') : null, h('th', {}, 'File'))),
        h('tbody', {}, prop.items.map(i => h('tr', { class: i.voce ? '' : 'warnrow' },
          h('td', { class: 'mono' }, i.codice), h('td', { class: 'mono' }, i.rev),
          h('td', { class: 'small' }, i.voce ? (i.voce.titolo || '✔') : h('span', { class: 'warn' }, 'non in LOD')),
          conFasi ? h('td', {}, selFase(i)) : null,
          h('td', {}, i.files.map(f => h('span', { class: 'badge ext-' + f.ext, title: f.path }, f.ext.toUpperCase()))),
        ))))) : h('p', { class: 'muted' }, 'Nessun file riconosciuto dalla codifica del progetto (Impostazioni → codifica).'),
      nuovi ? h('label', { class: 'toggle' }, crea, `Crea ${nuovi} voci nuove per i codici non presenti nella LOD`) : null,
      prop.altri.length ? [
        h('h3', {}, `File non riconosciuti (${prop.altri.length})`),
        h('p', { class: 'hint' }, 'Indica codice e revisione per abbinarli a un documento (es. il modello IFC alla sua voce); lasciati vuoti restano allegati della spedizione.'),
        h('div', { class: 'scroll' }, h('table', { class: 'grid' }, h('tbody', {}, prop.altri.map(f => {
          const codice = h('input', { type: 'text', class: 'mono', placeholder: 'codice', list: 'codici-lod' });
          const rev = h('input', { type: 'text', class: 'mono narrow', placeholder: 'rev' });
          manual.set(f.path, { codice, rev });
          return h('tr', {}, h('td', {}, h('span', { class: 'badge ext-' + f.ext }, f.ext.toUpperCase()), ' ', f.name), h('td', {}, codice), h('td', {}, rev));
        })))),
        h('datalist', { id: 'codici-lod' }, [...project.state.voci.values()].filter(v => v.direzione === direzione).map(v => h('option', { value: v.codice }, v.titolo))),
      ] : null,
      prop.allegati.length ? [h('h3', {}, `Allegati (${prop.allegati.length})`), h('ul', { class: 'plain small' }, prop.allegati.map(f => h('li', {}, f.name)))] : null,
    );
  }
  selDir.addEventListener('change', () => {
    tipo = selDir.value as Tipo;
    if (tipo !== 'risposta') {
      direzione = tipo;
      prop = proposeShipment(rel, files, project.config.profili, project.state.voci.values(), direzione, controparte.value);
    }
    render();
  });
  render();

  const body = h('div', {},
    gia ? h('div', { class: 'callout warn' }, `Questa cartella è già registrata come spedizione del ${gia.data} («${gia.oggetto}»). Registrandola di nuovo verrà aggiunta una seconda spedizione.`) : null,
    h('p', { class: 'hint' }, `Cartella: ${rel} — ${files.length} file. I documenti vengono solo letti, non modificati.`),
    h('div', { class: 'row wrap' },
      h('label', { class: 'field' }, h('span', {}, 'Tipo'), selDir),
      h('label', { class: 'field' }, lblData, data),
      h('label', { class: 'field' }, lblControparte, controparte),
      h('label', { class: 'field grow' }, h('span', {}, 'Oggetto'), oggetto),
    ),
    h('label', { class: 'field' }, h('span', {}, 'Note'), note),
    box,
  );

  const ok = await modal({
    title: 'Registra spedizione', body, wide: true, cancelValue: false,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Registra', value: true, primary: true }],
    onBeforeClose: () => {
      if (!data.value) { void alertBox('Registra spedizione', tipo === 'risposta' ? 'Indica la data di ricezione dei commenti.' : 'Indica la data della spedizione.'); return false; }
      if (tipo === 'risposta' && !risp.items.length) { void alertBox('Registra spedizione', 'Nessun documento in uscita da collegare a questa risposta.'); return false; }
      return true;
    },
  });
  if (!ok) return null;

  if (tipo === 'risposta') {
    const final: RispostaProposal = {
      ...risp,
      data: { ...risp.data, data: data.value, controparte: controparte.value.trim(), oggetto: oggetto.value.trim(), note: note.value.trim() },
    };
    return { events: rispostaEvents(final, uuid), descrizione: `Risposta del cliente ${data.value} ${oggetto.value.trim()}` };
  }

  // abbinamenti manuali → aggiunti agli item (o nuovi item)
  const byCode = indexByCodice(project.state.voci.values(), direzione);
  const restanti: FileRef[] = [];
  for (const f of prop.altri) {
    const m = manual.get(f.path);
    const c = m?.codice.value.trim() ?? '', r = m?.rev.value.trim() ?? '';
    if (!c || !r) { restanti.push(f); continue; }
    let it = prop.items.find(i => normCodice(i.codice) === normCodice(c) && i.rev.toUpperCase() === r.toUpperCase());
    if (!it) { it = { codice: c, rev: r, files: [], voce: byCode.get(normCodice(c)) ?? null }; prop.items.push(it); }
    it.files.push(f);
  }
  // fase di consegna: quella scelta, altrimenti la più vicina alla data della spedizione
  for (const it of prop.items) {
    if (!it.voce?.fasiEff.length) continue;
    it.fase = fasiScelte.get(chiaveItem(it)) ?? faseProposta(it.voce, data.value)?.id;
  }
  const final: ShipmentProposal = {
    ...prop, altri: restanti,
    data: { ...prop.data, direzione, data: data.value, controparte: controparte.value.trim(), oggetto: oggetto.value.trim(), note: note.value.trim() },
  };
  return { events: shipmentEvents(final, uuid, crea.checked), descrizione: `Spedizione ${data.value} ${oggetto.value.trim()}` };
}
