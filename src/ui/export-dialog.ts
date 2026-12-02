// Finestra di export delle voci selezionate: zip dell'ultima revisione o binder PDF.
import type { Voce } from '../model';
import type { Project } from '../project';
import { getFile } from '../fsroot';
import { buildBinder, buildZip, planExport, type TipiFile } from '../export';
import { todayIso } from '../state';
import { alertBox, clear, h, modal, toast } from './dom';

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim();

export async function exportSelected(project: Project, voci: Voce[]): Promise<void> {
  if (!voci.length) { await alertBox('Esporta', 'Seleziona almeno una voce.'); return; }
  const tipoZip = h('input', { type: 'radio', name: 'tipo', value: 'zip', checked: true });
  const tipoBinder = h('input', { type: 'radio', name: 'tipo', value: 'binder' });
  const soloPdf = h('input', { type: 'checkbox' });
  const cartelle = h('input', { type: 'checkbox' });
  const indice = h('input', { type: 'checkbox', checked: true });
  const segnalibri = h('input', { type: 'checkbox', checked: true });
  const titolo = h('input', { type: 'text', value: `${project.config.nome} – documenti in ultima revisione` });
  const opzZip = h('div', { class: 'opts' }, h('label', { class: 'toggle' }, soloPdf, 'Solo PDF (senza formati nativi)'), h('label', { class: 'toggle' }, cartelle, 'Una cartella per documento'));
  const opzBinder = h('div', { class: 'opts' }, h('label', { class: 'toggle' }, indice, 'Indice iniziale con numeri di pagina'), h('label', { class: 'toggle' }, segnalibri, 'Segnalibri per documento'));
  const riepilogo = h('div', {});

  const render = () => {
    const binder = tipoBinder.checked;
    opzZip.style.display = binder ? 'none' : '';
    opzBinder.style.display = binder ? '' : 'none';
    const tipi: TipiFile = binder || soloPdf.checked ? 'pdf' : 'tutti';
    const plan = planExport(voci, tipi);
    const nFile = plan.righe.reduce((n, r) => n + r.files.length, 0);
    const mb = plan.righe.reduce((n, r) => n + r.files.reduce((m, f) => m + f.size, 0), 0) / 1048576;
    const multi = plan.righe.filter(r => r.files.filter(f => f.ext === 'pdf').length > 1);
    clear(riepilogo);
    riepilogo.append(
      h('p', {}, h('b', {}, `${plan.righe.length} documenti`), `, ${nFile} file (${mb.toFixed(1)} MB) in ultima revisione.`),
      multi.length ? h('p', { class: 'hint' }, `Documenti in più file (es. ${multi.slice(0, 3).map(r => r.voce.codice).join(', ')}): vengono inclusi tutti, in ordine di nome (_1, _2…), sotto un unico segnalibro.`) : h('span'),
      plan.senzaFile.length ? h('div', { class: 'callout warn' }, `${plan.senzaFile.length} voci senza ${tipi === 'pdf' ? 'PDF' : 'file'} registrati nell'ultima revisione, escluse: `,
        h('span', { class: 'mono small' }, plan.senzaFile.slice(0, 12).map(v => v.codice).join(', ') + (plan.senzaFile.length > 12 ? '…' : ''))) : h('span'),
    );
  };
  [tipoZip, tipoBinder, soloPdf].forEach(x => x.addEventListener('change', render));
  render();

  const body = h('div', { class: 'export' },
    h('div', { class: 'row' }, h('label', { class: 'radio' }, tipoZip, h('b', {}, 'Archivio zip')), h('label', { class: 'radio' }, tipoBinder, h('b', {}, 'Binder PDF'))),
    opzZip, opzBinder,
    h('label', { class: 'field' }, h('span', {}, 'Titolo'), titolo),
    riepilogo,
    h('p', { class: 'hint' }, 'L\'ordine è quello della tabella. Per ogni documento si usano i file dell\'ultimo invio della sua ultima revisione. I file sul server vengono solo letti.'),
  );
  const ok = await modal({ title: `Esporta ${voci.length} voci`, body, cancelValue: false, buttons: [{ label: 'Annulla', value: false }, { label: 'Esporta', value: true, primary: true }] });
  if (!ok) return;

  const binder = tipoBinder.checked;
  const plan = planExport(voci, binder || soloPdf.checked ? 'pdf' : 'tutti');
  if (!plan.righe.length) { await alertBox('Esporta', 'Nessun file da esportare.'); return; }
  const read = async (f: { path: string }) => (await getFile(project.folder, f.path)).arrayBuffer();

  const bar = h('progress', { max: 1, value: 0 });
  const label = h('div', { class: 'small muted' }, 'Preparazione…');
  const dlg = h('dialog', { class: 'modal' }, h('div', { class: 'modal-body' }, h('p', {}, binder ? 'Creazione del binder…' : 'Creazione dello zip…'), bar, label));
  document.body.append(dlg);
  dlg.showModal();
  const progress = (n: number, t: number, nome: string) => { bar.max = t || 1; bar.value = n; label.textContent = `${n} / ${t} · ${nome}`; };
  const base = `${safe(project.config.nome)}_${todayIso()}`;
  try {
    let errori: string[];
    if (binder) {
      const r = await buildBinder(plan, read, {
        titolo: titolo.value.trim() || project.config.nome,
        sottotitolo: `${plan.righe.length} documenti · generato da Codex il ${new Date().toLocaleDateString('it-IT')}`,
        indice: indice.checked, segnalibri: segnalibri.checked,
      }, progress);
      errori = r.errori;
      download(new Blob([r.bytes as BlobPart], { type: 'application/pdf' }), `${base}_binder.pdf`);
      toast(`Binder creato: ${r.pagine} pagine`, 'ok');
    } else {
      const r = await buildZip(plan, read, { titolo: titolo.value.trim(), cartellePerDocumento: cartelle.checked }, progress);
      errori = r.errori;
      download(r.blob, `${base}_documenti.zip`);
      toast('Zip creato', 'ok');
    }
    dlg.close(); dlg.remove();
    if (errori.length) await alertBox('Alcuni file non sono stati inclusi', h('ul', { class: 'plain small' }, errori.map(e => h('li', {}, e))));
  } catch (e) {
    dlg.close(); dlg.remove();
    await alertBox('Export non riuscito', String((e as Error).message ?? e));
  }
}
