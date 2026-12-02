// Modifica multipla: applica gli stessi cambiamenti a tutte le voci selezionate.
import type { CodexEvent, Voce, VoceData } from '../model';
import { alertBox, h, modal } from './dom';

/** Restituisce gli eventi (una modifica per voce, solo se cambia qualcosa) o null se annullato. */
export async function bulkEdit(voci: Voce[], stati: string[]): Promise<CodexEvent[] | null> {
  const row = (label: string, input: HTMLElement, extra?: HTMLElement) => {
    const chk = h('input', { type: 'checkbox' });
    input.addEventListener('input', () => { chk.checked = true; });
    input.addEventListener('change', () => { chk.checked = true; });
    return { chk, el: h('div', { class: 'bulk-row' }, h('label', { class: 'toggle' }, chk, label), input, extra ?? h('span')) };
  };
  const area = h('input', { type: 'text' });
  const pacchetto = h('input', { type: 'text' });
  const prev = h('input', { type: 'date' });
  const conc = h('input', { type: 'date' });
  const stato = h('select', {}, ...stati.map(s => h('option', { value: s }, s || '— (nessuno)')));
  const note = h('input', { type: 'text' });
  const noteModo = h('select', {}, h('option', { value: 'append' }, 'aggiungi in coda'), h('option', { value: 'replace' }, 'sostituisci'));
  const tagAdd = h('input', { type: 'text', placeholder: 'separati da virgola' });
  const tagDel = h('input', { type: 'text', placeholder: 'separati da virgola' });
  const r = {
    area: row('Area', area), pacchetto: row('Pacchetto', pacchetto),
    prev: row('Data prevista', prev), conc: row('Data concordata', conc),
    stato: row('Stato', stato), note: row('Note', note, noteModo),
    tagAdd: row('Aggiungi tag', tagAdd), tagDel: row('Togli tag', tagDel),
  };
  const body = h('div', { class: 'bulk-edit' },
    h('p', { class: 'hint' }, `Le modifiche spuntate vengono applicate a tutte le ${voci.length} voci selezionate e registrate nello storico di ognuna. Una data lasciata vuota la cancella.`),
    ...Object.values(r).map(x => x.el),
  );
  const ok = await modal({
    title: `Modifica ${voci.length} voci`, body, cancelValue: false,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Applica', value: true, primary: true }],
    onBeforeClose: () => {
      if (!Object.values(r).some(x => x.chk.checked)) { void alertBox('Modifica multipla', 'Spunta almeno un campo da modificare.'); return false; }
      return true;
    },
  });
  if (!ok) return null;

  const split = (s: string) => s.split(',').map(t => t.trim()).filter(Boolean);
  const events: CodexEvent[] = [];
  for (const v of voci) {
    const f: Partial<VoceData> = {};
    if (r.area.chk.checked) f.area = area.value.trim();
    if (r.pacchetto.chk.checked) f.pacchetto = pacchetto.value.trim();
    if (r.prev.chk.checked) f.dataPrevista = prev.value;
    if (r.conc.chk.checked) f.dataConcordata = conc.value;
    if (r.stato.chk.checked) f.stato = stato.value;
    if (r.note.chk.checked) f.note = noteModo.value === 'replace' || !v.note ? note.value.trim() : `${v.note} ${note.value.trim()}`.trim();
    if (r.tagAdd.chk.checked || r.tagDel.chk.checked) {
      const del = new Set(split(r.tagDel.chk.checked ? tagDel.value : '').map(t => t.toLowerCase()));
      f.tag = [...new Set([...v.tag, ...(r.tagAdd.chk.checked ? split(tagAdd.value) : [])])].filter(t => !del.has(t.toLowerCase()));
    }
    const changed = Object.fromEntries(Object.entries(f).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(v[k as keyof VoceData])));
    if (Object.keys(changed).length) events.push({ type: 'voce', id: v.id, fields: changed });
  }
  return events;
}
