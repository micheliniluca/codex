// Registrazione di una cartella di consegna/ricezione come spedizione.
import type { CodexEvent, Direzione, FileRef } from '../model';
import type { Project } from '../project';
import { uuid } from '../project';
import { relPath } from '../fsroot';
import { listFiles, proposeShipment, shipmentEvents, type ShipmentProposal } from '../shipment';
import { indexByCodice, normCodice } from '../state';
import { add, alertBox, clear, h, modal } from './dom';

export async function registerShipment(project: Project, dir: FileSystemDirectoryHandle, direzioneDefault: Direzione): Promise<{ events: CodexEvent[]; descrizione: string } | null> {
  const rel = await relPath(project.folder, dir);
  if (rel === null) {
    await alertBox('Registra spedizione', `La cartella «${dir.name}» non è dentro la cartella del progetto: Codex può registrare solo documenti del progetto aperto.`);
    return null;
  }
  const gia = [...project.state.spedizioni.values()].find(s => s.cartella.toLowerCase() === rel.toLowerCase());
  const files = await listFiles(dir, rel);
  if (!files.length) { await alertBox('Registra spedizione', 'La cartella è vuota.'); return null; }

  let direzione = direzioneDefault;
  let prop: ShipmentProposal = proposeShipment(rel, files, project.config.profili, project.state.voci.values(), direzione, project.config.controparte);

  const data = h('input', { type: 'date', value: prop.data.data });
  const controparte = h('input', { type: 'text', value: prop.data.controparte });
  const oggetto = h('input', { type: 'text', value: prop.data.oggetto });
  const selDir = h('select', {}, h('option', { value: 'uscita', selected: direzione === 'uscita' }, '↗ Consegna (uscita)'), h('option', { value: 'ingresso', selected: direzione === 'ingresso' }, '↘ Ricezione (ingresso)'));
  const crea = h('input', { type: 'checkbox', checked: true });
  const note = h('input', { type: 'text', placeholder: 'facoltative' });
  const box = h('div', {});
  /** Abbinamenti manuali dei file non riconosciuti: path → {codice, rev}. */
  const manual = new Map<string, { codice: HTMLInputElement; rev: HTMLInputElement }>();

  function render() {
    clear(box);
    manual.clear();
    const nuovi = prop.items.filter(i => !i.voce).length;
    add(box,
      h('h3', {}, `Documenti riconosciuti (${prop.items.length})`),
      prop.items.length ? h('div', { class: 'scroll' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Codice'), h('th', {}, 'Rev'), h('th', {}, 'Voce LOD'), h('th', {}, 'File'))),
        h('tbody', {}, prop.items.map(i => h('tr', { class: i.voce ? '' : 'warnrow' },
          h('td', { class: 'mono' }, i.codice), h('td', { class: 'mono' }, i.rev),
          h('td', { class: 'small' }, i.voce ? (i.voce.titolo || '✔') : h('span', { class: 'warn' }, 'non in LOD')),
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
    direzione = selDir.value as Direzione;
    prop = proposeShipment(rel, files, project.config.profili, project.state.voci.values(), direzione, controparte.value);
    render();
  });
  render();

  const body = h('div', {},
    gia ? h('div', { class: 'callout warn' }, `Questa cartella è già registrata come spedizione del ${gia.data} («${gia.oggetto}»). Registrandola di nuovo verrà aggiunta una seconda spedizione.`) : null,
    h('p', { class: 'hint' }, `Cartella: ${rel} — ${files.length} file. I documenti vengono solo letti, non modificati.`),
    h('div', { class: 'row wrap' },
      h('label', { class: 'field' }, h('span', {}, 'Tipo'), selDir),
      h('label', { class: 'field' }, h('span', {}, 'Data'), data),
      h('label', { class: 'field' }, h('span', {}, direzione === 'uscita' ? 'Destinatario' : 'Mittente'), controparte),
      h('label', { class: 'field grow' }, h('span', {}, 'Oggetto'), oggetto),
    ),
    h('label', { class: 'field' }, h('span', {}, 'Note'), note),
    box,
  );

  const ok = await modal({
    title: 'Registra spedizione', body, wide: true, cancelValue: false,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Registra', value: true, primary: true }],
    onBeforeClose: () => {
      if (!data.value) { void alertBox('Registra spedizione', 'Indica la data della spedizione.'); return false; }
      return true;
    },
  });
  if (!ok) return null;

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
  const final: ShipmentProposal = {
    ...prop, altri: restanti,
    data: { ...prop.data, direzione, data: data.value, controparte: controparte.value.trim(), oggetto: oggetto.value.trim(), note: note.value.trim() },
  };
  return { events: shipmentEvents(final, uuid, crea.checked), descrizione: `Spedizione ${data.value} ${oggetto.value.trim()}` };
}
