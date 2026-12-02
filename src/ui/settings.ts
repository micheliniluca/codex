// Impostazioni progetto: nome, stati e codifica dei nomi file con anteprima dal vivo.
import type { NamingProfile, ProjectConfig } from '../model';
import { baseName, parseName, parseWithProfile, regexSicura, splitSegments, suggestProfile } from '../naming';
import { isSafeNetworkPath } from '../validate';
import { alertBox, clear, h, modal } from './dom';

const CAMPI_SUGGERITI = ['commessa', 'fase', 'edificio', 'disciplina', 'tipo', 'livello', 'progressivo', 'rev'];

/** Apre l'editor; restituisce la nuova configurazione o null se annullato. */
export async function editProjectSettings(cfg: ProjectConfig): Promise<ProjectConfig | null> {
  const work: ProjectConfig = structuredClone(cfg);
  let sel = 0; // profilo selezionato

  const nome = h('input', { type: 'text', value: work.nome });
  const stati = h('textarea', { rows: 5 }, work.stati.filter(Boolean).join('\n'));
  const controparte = h('input', { type: 'text', value: work.controparte, placeholder: 'es. CLI' });
  const percorso = h('input', { type: 'text', value: work.percorsoRete, placeholder: '\\\\server\\Projects\\…' });

  const esempi = h('textarea', { rows: 6, placeholder: 'Incolla qui alcuni nomi file, uno per riga\n(oppure trascina qui i file)' }, work.esempi.join('\n'));
  esempi.addEventListener('dragover', e => e.preventDefault());
  esempi.addEventListener('drop', e => {
    e.preventDefault();
    const names = [...(e.dataTransfer?.files ?? [])].map(f => f.name);
    esempi.value = [esempi.value.trim(), ...names].filter(Boolean).join('\n');
    render();
  });

  const tabs = h('div', { class: 'profile-tabs' });
  const editor = h('div', { class: 'profile-editor' });
  const preview = h('div', { class: 'naming-preview' });
  const datalist = h('datalist', { id: 'campi-suggeriti' }, ...CAMPI_SUGGERITI.map(c => h('option', { value: c })));

  const samples = () => esempi.value.split('\n').map(s => s.trim()).filter(Boolean);

  function renderTabs() {
    clear(tabs);
    work.profili.forEach((p, i) => tabs.append(h('button', { class: 'tab' + (i === sel ? ' active' : ''), onclick: () => { sel = i; render(); } }, p.nome || `Codifica ${i + 1}`)));
    tabs.append(h('button', {
      class: 'tab add', title: 'Aggiungi una codifica alternativa', onclick: () => {
        const first = samples().find(s => !parseName(s, work.profili).profilo) ?? samples()[0] ?? 'COMM-DIS-TIPO-001_R00';
        work.profili.push({ ...suggestProfile(first), nome: `Codifica ${work.profili.length + 1}` });
        sel = work.profili.length - 1;
        render();
      },
    }, '+ Codifica'));
  }

  function renderEditor() {
    clear(editor);
    const p: NamingProfile | undefined = work.profili[sel];
    if (!p) {
      editor.append(h('p', { class: 'muted' }, 'Nessuna codifica: i dati (codice, revisione) si inseriranno a mano alla registrazione. Usa "+ Codifica" per definirne una a partire dagli esempi.'));
      return;
    }
    const sample = samples().find(s => parseWithProfile(s, p)) ?? samples()[0] ?? '';
    const parts = splitSegments(baseName(sample), p.separatori).parts;

    const segRows = h('div', { class: 'segments' });
    const n = Math.max(p.segmenti.length, 1);
    for (let i = 0; i < n; i++) {
      const seg = p.segmenti[i] ?? { campo: '' };
      const inp = h('input', { type: 'text', list: 'campi-suggeriti', value: seg.campo, placeholder: '(ignora)' });
      inp.addEventListener('input', () => { p.segmenti[i] = { campo: inp.value.trim() }; renderPreview(); });
      segRows.append(h('div', { class: 'seg' },
        h('code', {}, parts[i] ?? '…'),
        inp,
        h('button', { class: 'icon', title: 'Rimuovi segmento', onclick: () => { p.segmenti.splice(i, 1); render(); } }, '✕'),
      ));
    }
    segRows.append(h('button', { class: 'secondary small', onclick: () => { p.segmenti.push({ campo: '' }); render(); } }, '+ Segmento'));

    const nomeP = h('input', { type: 'text', value: p.nome });
    nomeP.addEventListener('input', () => { p.nome = nomeP.value; renderTabs(); renderPreview(); });
    const sep = h('input', { type: 'text', value: p.separatori, class: 'narrow' });
    sep.addEventListener('input', () => { p.separatori = sep.value; render(); });
    const regex = h('textarea', { rows: 2, class: 'mono' }, p.regex);
    regex.addEventListener('input', () => { p.regex = regex.value; renderPreview(); });

    const modoSep = h('input', { type: 'radio', name: 'modo', checked: p.modo === 'separatori', onchange: () => { p.modo = 'separatori'; render(); } });
    const modoRe = h('input', { type: 'radio', name: 'modo', checked: p.modo === 'regex', onchange: () => { p.modo = 'regex'; render(); } });

    editor.append(
      h('div', { class: 'row' },
        h('label', { class: 'field grow' }, h('span', {}, 'Nome codifica'), nomeP),
        h('div', { class: 'field' }, h('span', {}, 'Modo'), h('div', { class: 'row' },
          h('label', { class: 'radio' }, modoSep, 'Segmenti'), h('label', { class: 'radio' }, modoRe, 'Espressione regolare'))),
      ),
    );
    if (p.modo === 'separatori') {
      editor.append(
        h('div', { class: 'row' },
          h('label', { class: 'field' }, h('span', {}, 'Separatori'), sep),
          h('button', { class: 'secondary small', title: 'Ricrea i segmenti dal primo esempio', onclick: () => { const s = suggestProfile(sample || 'A-B_R00', p.separatori); p.segmenti = s.segmenti; render(); } }, 'Proponi dai campioni'),
        ),
        h('p', { class: 'hint' }, 'Dai un nome a ogni segmento del primo esempio. Il segmento "rev" è la revisione; i segmenti vuoti vengono ignorati. Il codice del documento è il nome file senza la revisione. Per codifiche complesse usa l\'espressione regolare.'),
        segRows,
      );
    } else {
      editor.append(
        h('label', { class: 'field' }, h('span', {}, 'Espressione regolare (sul nome senza estensione)'), regex),
        h('p', { class: 'hint' }, 'Usa gruppi nominati: (?<rev>…) per la revisione (obbligatorio), (?<codice>…) facoltativo, gli altri diventano campi. Esempio: (?<commessa>[A-Z]{3}-\\d{3})_(?<disciplina>[A-Z]+)_(?<progressivo>\\d+)_R(?<rev>\\d+)'),
      );
    }
    editor.append(h('div', { class: 'row end' }, h('button', { class: 'danger small', onclick: () => { work.profili.splice(sel, 1); sel = Math.max(0, sel - 1); render(); } }, 'Elimina codifica')));
  }

  function renderPreview() {
    clear(preview);
    const list = samples();
    if (!list.length) { preview.append(h('p', { class: 'muted' }, 'Aggiungi degli esempi per vedere come vengono interpretati.')); return; }
    const campiNomi = [...new Set(work.profili.flatMap(p => p.modo === 'separatori' ? p.segmenti.map(s => s.campo).filter(c => c && c !== 'rev') : []))];
    const rows = list.map(s => {
      const r = parseName(s, work.profili);
      const ok = !!r.profilo;
      return h('tr', { class: ok ? '' : 'nomatch' },
        h('td', { class: 'mono' }, s),
        h('td', {}, ok ? '✔ ' + r.profilo : '✘ da compilare a mano'),
        h('td', { class: 'mono' }, r.codice),
        h('td', { class: 'mono' }, r.rev),
        ...campiNomi.map(c => h('td', {}, r.campi[c] ?? '')),
      );
    });
    const ok = rows.filter(r => !r.classList.contains('nomatch')).length;
    preview.append(
      h('p', { class: ok === list.length ? 'ok' : 'warn' }, `${ok} su ${list.length} esempi riconosciuti`),
      h('div', { class: 'scroll' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Esempio'), h('th', {}, 'Codifica'), h('th', {}, 'Codice'), h('th', {}, 'Rev'), ...campiNomi.map(c => h('th', {}, c)))),
        h('tbody', {}, rows),
      )),
    );
  }

  function render() { renderTabs(); renderEditor(); renderPreview(); }
  esempi.addEventListener('input', () => { renderEditor(); renderPreview(); });
  render();

  const body = h('div', { class: 'settings' },
    datalist,
    h('section', {},
      h('h3', {}, 'Progetto'),
      h('div', { class: 'row' },
        h('label', { class: 'field grow' }, h('span', {}, 'Nome'), nome),
        h('label', { class: 'field' }, h('span', {}, 'Controparte predefinita'), controparte),
      ),
      h('label', { class: 'field' }, h('span', {}, 'Percorso di rete della cartella del progetto (per mostrare e copiare i percorsi dei file)'), percorso),
      h('label', { class: 'field' }, h('span', {}, 'Stati manuali possibili, uno per riga (es. stato di approvazione del cliente, N/A)'), stati),
    ),
    h('section', {},
      h('h3', {}, 'Codifica dei nomi file'),
      h('div', { class: 'naming' },
        h('div', {}, h('label', { class: 'field' }, h('span', {}, 'Esempi di nomi file'), esempi)),
        h('div', {}, tabs, editor),
      ),
      preview,
    ),
  );

  const ok = await modal({
    title: 'Impostazioni progetto', body, wide: true, cancelValue: false,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Salva', value: true, primary: true }],
    onBeforeClose: () => {
      const v = percorso.value.trim();
      if (v && !isSafeNetworkPath(v)) {
        void alertBox('Percorso di rete', 'Il percorso di rete deve iniziare con \\\\server\\cartella oppure con una lettera di unità (es. P:\\Progetti\\…).');
        return false;
      }
      const bad = work.profili.find(pr => pr.modo === 'regex' && !regexSicura(pr.regex));
      if (bad) {
        void alertBox('Codifica', `L'espressione regolare della codifica «${bad.nome}» non è accettata: è troppo lunga o contiene quantificatori annidati come (a+)+, che possono bloccare il browser.`);
        return false;
      }
      return true;
    },
  });
  if (!ok) return null;
  work.nome = nome.value.trim() || work.nome;
  work.stati = ['', ...stati.value.split('\n').map(s => s.trim()).filter(Boolean)];
  work.controparte = controparte.value.trim();
  work.percorsoRete = percorso.value.trim();
  work.esempi = samples().slice(0, 50);
  return work;
}
