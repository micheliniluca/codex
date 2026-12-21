// Modifica multipla: applica gli stessi cambiamenti a tutte le voci selezionate.
import type { CodexEvent, ColonnaPersonalizzata, Voce, VoceData } from '../model';
import { alertBox, h, modal } from './dom';

/** Restituisce gli eventi (una modifica per voce, solo se cambia qualcosa) o null se annullato. */
export async function bulkEdit(voci: Voce[], stati: string[], colonne: ColonnaPersonalizzata[] = []): Promise<CodexEvent[] | null> {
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
  const extra = colonne.map(c => {
    const el = c.tipo === 'data' ? h('input', { type: 'date' })
      : c.tipo === 'elenco' ? h('select', {}, ...['', ...c.valori].map(x => h('option', { value: x }, x || '— (nessuno)')))
        : h('input', { type: 'text' });
    return { c, el, r: row(c.nome, el) };
  });
  const body = h('div', { class: 'bulk-edit' },
    h('p', { class: 'hint' }, `Le modifiche spuntate vengono applicate a tutte le ${voci.length} voci selezionate e registrate nello storico di ognuna. Una data o un valore lasciati vuoti li cancellano.`),
    voci.some(v => v.fasi.length) ? h('p', { class: 'hint' }, 'Per i documenti con più fasi di consegna le date cambiano nella fase che conta ora (quella mostrata in tabella).') : null,
    voci.some(v => v.fasiDaColonne) ? h('p', { class: 'hint' }, 'Per i documenti con le scadenze nelle colonne di fase la data prevista non conta: cambia la colonna della fase.') : null,
    ...Object.values(r).map(x => x.el),
    ...extra.map(x => x.r.el),
  );
  const ok = await modal({
    title: `Modifica ${voci.length} voci`, body, cancelValue: false,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Applica', value: true, primary: true }],
    onBeforeClose: () => {
      if (![...Object.values(r), ...extra.map(x => x.r)].some(x => x.chk.checked)) { void alertBox('Modifica multipla', 'Spunta almeno un campo da modificare.'); return false; }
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
    // documento con più fasi: le date cambiano nella fase che conta ora (quella mostrata in tabella)
    const corrente = v.fasi.length ? (v.fasiStato.find(x => !x.consegna && x.scadenza) ?? [...v.fasiStato].reverse().find(x => x.scadenza) ?? v.fasiStato[v.fasiStato.length - 1]) : undefined;
    if (corrente && (r.prev.chk.checked || r.conc.chk.checked)) {
      f.fasi = v.fasi.map(x => x.id !== corrente.id ? x : {
        ...x, ...(r.prev.chk.checked ? { dataPrevista: prev.value } : {}), ...(r.conc.chk.checked ? { dataConcordata: conc.value } : {}),
      });
    } else {
      if (r.prev.chk.checked) f.dataPrevista = prev.value;
      if (r.conc.chk.checked) f.dataConcordata = conc.value;
    }
    if (r.stato.chk.checked) f.stato = stato.value;
    if (r.note.chk.checked) f.note = noteModo.value === 'replace' || !v.note ? note.value.trim() : `${v.note} ${note.value.trim()}`.trim();
    if (r.tagAdd.chk.checked || r.tagDel.chk.checked) {
      const del = new Set(split(r.tagDel.chk.checked ? tagDel.value : '').map(t => t.toLowerCase()));
      f.tag = [...new Set([...v.tag, ...(r.tagAdd.chk.checked ? split(tagAdd.value) : [])])].filter(t => !del.has(t.toLowerCase()));
    }
    const changed: Partial<VoceData> = Object.fromEntries(Object.entries(f).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(v[k as keyof VoceData])));
    const campi = Object.fromEntries(extra.filter(x => x.r.chk.checked).map(x => [x.c.chiave, x.el.value.trim()]).filter(([k, x]) => x !== (v.campi[k] ?? '')));
    if (Object.keys(campi).length) changed.campi = campi;
    if (Object.keys(changed).length) events.push({ type: 'voce', id: v.id, fields: changed });
  }
  return events;
}
