// Impostazioni progetto: nome, stati e codifica dei nomi file con anteprima dal vivo.
import { versioneCodex } from '../versione';
import type { NamingProfile, ProjectConfig } from '../model';
import {
  baseName, campiCodice, parseName, parseSchema, parseWithProfile, pezziDa, regexSicura, schemaDaPezzi, splitSegments,
  suggestProfile, suggestSchemaProfile, tagliAutomatici, type Pezzo,
} from '../naming';
import { isSafeNetworkPath } from '../validate';
import { alertBox, clear, h, modal } from './dom';

const CAMPI_SUGGERITI = ['commessa', 'progetto', 'fase', 'edificio', 'gruppo', 'disciplina', 'tipo', 'livello', 'disegno', 'progressivo', 'rev', 'parte'];

/** Stato del costruttore "da un esempio" di una codifica a schema (vive solo finché la finestra è aperta). */
interface Costruttore { esempio: string; tagli: number[]; pezzi: Pezzo[]; parte: boolean }

/** Campi (esclusa la revisione) da mostrare come colonne nell'anteprima. */
function campiProfilo(p: NamingProfile): string[] {
  if (p.modo === 'separatori') return p.segmenti.map(s => s.campo).filter(c => c && c !== 'rev');
  if (p.modo === 'schema') { const s = parseSchema(p.schema ?? ''); return 'errore' in s ? [] : s.campi.filter(c => c !== 'rev'); }
  return [];
}

/** Apre l'editor; restituisce la nuova configurazione o null se annullato. */
/** `registro`: dove sta la cartella _Codex, relativa alla cartella del progetto (solo da mostrare). */
export async function editProjectSettings(cfg: ProjectConfig, registro = '_Codex'): Promise<ProjectConfig | null> {
  const work: ProjectConfig = structuredClone(cfg);
  let sel = 0; // profilo selezionato

  const nome = h('input', { type: 'text', value: work.nome });
  const stati = h('textarea', { rows: 6 }, work.stati.filter(Boolean).join('\n'));
  const esitiEl = h('textarea', { rows: 6 }, (work.esiti ?? []).filter(Boolean).join('\n'));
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
        const first = samples().find(s => !parseName(s, work.profili).profilo) ?? samples()[0] ?? '12345_ABC10001-A';
        work.profili.push(suggestSchemaProfile(first, `Codifica ${work.profili.length + 1}`));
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

    const modo = (m: NamingProfile['modo'], label: string) => h('label', { class: 'radio' },
      h('input', {
        type: 'radio', name: 'modo', checked: p.modo === m, onchange: () => {
          if (m === 'schema' && !p.schema) { const s = suggestSchemaProfile(sample || '12345_ABC10001-A'); p.schema = s.schema; p.fuoriCodice = s.fuoriCodice; }
          p.modo = m; render();
        },
      }), label);

    editor.append(
      h('div', { class: 'row' },
        h('label', { class: 'field grow' }, h('span', {}, 'Nome codifica'), nomeP),
        h('div', { class: 'field' }, h('span', {}, 'Modo'), h('div', { class: 'row' },
          modo('schema', 'Schema'), modo('separatori', 'Segmenti'), modo('regex', 'Espressione regolare'))),
      ),
    );
    if (p.modo === 'schema') {
      editor.append(...schemaEditor(p, baseName(sample)));
    } else if (p.modo === 'separatori') {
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

  const costruttori = new Map<NamingProfile, Costruttore>();

  /** Editor della codifica a schema: testo dello schema, campi del codice e costruttore da un esempio. */
  function schemaEditor(p: NamingProfile, sample: string): HTMLElement[] {
    const schemaInp = h('input', { type: 'text', class: 'mono', value: p.schema ?? '', spellcheck: false });
    const info = h('div', { class: 'schema-info' });

    function renderInfo() {
      clear(info);
      const s = parseSchema(p.schema ?? '');
      if ('errore' in s) { info.append(h('p', { class: 'warn' }, '⚠ ' + s.errore)); return; }
      const opzionali = s.campi.filter(c => c !== 'rev' && c !== 'parte');
      const nelCodice = new Set(campiCodice(p, s));
      info.append(h('div', { class: 'row wrap' },
        h('span', { class: 'muted' }, 'Il codice del documento è formato da:'),
        ...opzionali.map(c => {
          const cb = h('input', { type: 'checkbox', checked: nelCodice.has(c) });
          cb.addEventListener('change', () => {
            const fuori = new Set(p.fuoriCodice ?? []);
            if (cb.checked) fuori.delete(c); else fuori.add(c);
            p.fuoriCodice = [...fuori];
            renderPreview();
          });
          return h('label', { class: 'check' }, cb, c);
        }),
      ));
    }
    schemaInp.addEventListener('input', () => { p.schema = schemaInp.value; renderInfo(); renderPreview(); });
    renderInfo();

    // costruttore: l'esempio diviso in pezzi, si clicca tra due caratteri per tagliare o unire
    let st = costruttori.get(p);
    if (!st || (sample && st.esempio !== sample && !st.pezzi.length)) {
      const es = sample || '12345_ABC10001-A';
      st = { esempio: es, tagli: tagliAutomatici(es), pezzi: [], parte: /\[_\{parte\}\]/.test(p.schema ?? '') || !p.schema };
      st.pezzi = pezziDa(es, st.tagli);
      costruttori.set(p, st);
    }
    const c = st;
    const cutter = h('div', { class: 'cutter mono', title: 'Clicca tra due caratteri per dividere o unire' });
    const pezziEl = h('div', { class: 'pezzi' });

    const applica = () => {
      p.schema = schemaDaPezzi(c.pezzi, c.parte);
      schemaInp.value = p.schema;
      renderInfo();
      renderPreview();
    };

    function renderCostruttore() {
      clear(cutter);
      c.pezzi = pezziDa(c.esempio, c.tagli, c.pezzi);
      let k = 0;
      for (const pz of c.pezzi) {
        const blocco = h('span', { class: 'pz ' + (pz.tipo === 'campo' ? 'campo' : 'sep') + (pz.nome === 'rev' ? ' rev' : '') });
        for (let i = 0; i < pz.testo.length; i++) {
          const pos = pz.da + i;
          if (pos > 0 && i > 0) blocco.append(gap(pos, false));
          blocco.append(h('span', { class: 'ch' }, pz.testo[i]));
        }
        if (k++ > 0) cutter.append(gap(pz.da, true));
        cutter.append(blocco);
      }
      clear(pezziEl);
      for (const pz of c.pezzi) {
        const tipo = h('select', {}, h('option', { value: 'campo', selected: pz.tipo === 'campo' }, 'campo'), h('option', { value: 'separatore', selected: pz.tipo === 'separatore' }, 'testo fisso'));
        tipo.addEventListener('change', () => { pz.tipo = tipo.value as Pezzo['tipo']; if (pz.tipo === 'campo' && !pz.nome) pz.nome = 'campo'; renderCostruttore(); applica(); });
        const riga = h('div', { class: 'pezzo' }, h('code', {}, pz.testo), tipo);
        if (pz.tipo === 'campo') {
          const nome = h('input', { type: 'text', list: 'campi-suggeriti', value: pz.nome });
          nome.addEventListener('input', () => {
            pz.nome = nome.value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
            cutter.querySelectorAll('.pz')[c.pezzi.indexOf(pz)]?.classList.toggle('rev', pz.nome === 'rev');
            applica();
          });
          const fissa = h('input', { type: 'checkbox', checked: pz.fissa });
          fissa.addEventListener('change', () => { pz.fissa = fissa.checked; applica(); });
          riga.append(nome, h('label', { class: 'check', title: 'Utile quando il campo non è separato dal successivo, es. ABC10001' }, fissa, `sempre ${pz.testo.length} ${pz.testo.length === 1 ? 'carattere' : 'caratteri'}`));
        }
        pezziEl.append(riga);
      }
    }
    function gap(pos: number, attivo: boolean): HTMLElement {
      return h('span', {
        class: 'gap' + (attivo ? ' on' : ''), title: attivo ? 'Unisci' : 'Dividi qui',
        onclick: () => {
          c.tagli = attivo ? c.tagli.filter(t => t !== pos) : [...c.tagli, pos];
          renderCostruttore();
          applica();
        },
      });
    }

    const esempioInp = h('input', { type: 'text', class: 'mono', value: c.esempio, spellcheck: false });
    esempioInp.addEventListener('change', () => {
      c.esempio = baseName(esempioInp.value.trim()) || c.esempio;
      c.tagli = tagliAutomatici(c.esempio);
      c.pezzi = [];
      renderCostruttore();
      applica();
    });
    const parte = h('input', { type: 'checkbox', checked: c.parte });
    parte.addEventListener('change', () => { c.parte = parte.checked; applica(); });
    renderCostruttore();

    return [
      h('label', { class: 'field' }, h('span', {}, 'Schema del nome (senza estensione)'), schemaInp),
      h('p', { class: 'hint' }, '{nome} campo di lunghezza variabile · {nome:3} campo di 3 caratteri · [ … ] parte facoltativa · il resto è testo fisso (separatori). {rev} è la revisione (obbligatoria), {parte} il numero del file per i documenti in più file.'),
      info,
      h('div', { class: 'builder' },
        h('h4', {}, 'Costruisci da un esempio'),
        h('label', { class: 'field' }, h('span', {}, 'Nome di esempio'), esempioInp),
        h('p', { class: 'hint' }, 'Clicca tra due caratteri per dividere un pezzo, sul trattino verticale per unirlo al precedente. Poi dai un nome a ogni campo.'),
        cutter,
        pezziEl,
        h('label', { class: 'check' }, parte, 'Il nome può finire con _1, _2… (documento in più file)'),
      ),
    ];
  }

  function renderPreview() {
    clear(preview);
    const list = samples();
    if (!list.length) { preview.append(h('p', { class: 'muted' }, 'Aggiungi degli esempi per vedere come vengono interpretati.')); return; }
    const campiNomi = [...new Set(work.profili.flatMap(campiProfilo))];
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

  // colonne aggiunte: nome, tipo e valori modificabili; eliminarne una non cancella i valori dallo storico
  const colonneEl = h('div', { class: 'colonne-pers' });
  function renderColonne() {
    clear(colonneEl);
    if (!work.colonne.length) { colonneEl.append(h('p', { class: 'muted small' }, 'Nessuna colonna aggiunta. Si aggiungono dal pulsante «Colonne…» sopra la tabella.')); return; }
    work.colonne.forEach((c, i) => {
      const nome = h('input', { type: 'text', value: c.nome });
      nome.addEventListener('input', () => { c.nome = nome.value; });
      const tipo = h('select', {}, ...(['testo', 'data', 'elenco'] as const).map(t => h('option', { value: t, selected: c.tipo === t }, t === 'elenco' ? 'elenco di valori' : t)));
      const valori = h('input', { type: 'text', value: c.valori.join(', '), placeholder: 'valori separati da virgola', disabled: c.tipo !== 'elenco' });
      const fase = h('input', { type: 'checkbox', checked: !!c.fase });
      const faseLbl = h('label', { class: 'check', title: 'La data di questa colonna è la scadenza di una fase di consegna (es. PRELIMINARY, FINAL): conta nelle prossime consegne, negli scaduti e nel calendario' }, fase, 'fase di consegna');
      fase.addEventListener('change', () => { c.fase = fase.checked; });
      const aggiorna = () => { valori.style.display = c.tipo === 'data' ? 'none' : ''; faseLbl.style.display = c.tipo === 'data' ? '' : 'none'; };
      tipo.addEventListener('change', () => { c.tipo = tipo.value as typeof c.tipo; valori.disabled = c.tipo !== 'elenco'; aggiorna(); });
      valori.addEventListener('input', () => { c.valori = [...new Set(valori.value.split(',').map(x => x.trim()).filter(Boolean))]; });
      aggiorna();
      colonneEl.append(h('div', { class: 'colonna-pers' }, nome, tipo, valori, faseLbl,
        h('button', { class: 'icon', title: 'Elimina la colonna (i valori restano nello storico)', onclick: () => { work.colonne.splice(i, 1); renderColonne(); } }, '✕')));
    });
  }
  renderColonne();

  const body = h('div', { class: 'settings' },
    datalist,
    h('section', {},
      h('h3', {}, 'Progetto'),
      h('div', { class: 'row' },
        h('label', { class: 'field grow' }, h('span', {}, 'Nome'), nome),
        h('label', { class: 'field' }, h('span', {}, 'Controparte predefinita'), controparte),
      ),
      h('label', { class: 'field' }, h('span', {}, 'Percorso di rete della cartella del progetto (per mostrare e copiare i percorsi dei file)'), percorso),
      h('p', { class: 'muted small', title: 'Per spostarlo: chiudi Codex su tutti i PC, sposta la cartella _Codex con Esplora risorse in un\'altra sottocartella del progetto e riapri: Codex la ritrova da solo.' },
        `Registro: ${registro} (dentro la cartella del progetto). I percorsi dei documenti restano relativi alla cartella del progetto.`),
      h('div', { class: 'row wrap' },
        h('label', { class: 'field grow' }, h('span', {}, 'Stati del documento (decisi da noi), uno per riga'), stati),
        h('label', { class: 'field grow' }, h('span', {}, 'Esiti di revisione del cliente, uno per riga'), esitiEl),
      ),
    ),
    h('section', {},
      h('h3', {}, 'Colonne aggiunte'),
      colonneEl,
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

  body.append(h('p', { class: 'versione muted small', title: 'Numero progressivo, data e impronta della revisione di Codex in uso' }, `Codex versione ${versioneCodex()}`));
  const ok = await modal({
    title: 'Impostazioni progetto', body, wide: true, cancelValue: false,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Salva', value: true, primary: true }],
    onBeforeClose: () => {
      const v = percorso.value.trim();
      if (v && !isSafeNetworkPath(v)) {
        void alertBox('Percorso di rete', 'Il percorso di rete deve iniziare con \\\\server\\cartella oppure con una lettera di unità (es. P:\\Progetti\\…).');
        return false;
      }
      const nomi = work.colonne.map(c => c.nome.trim().toLowerCase());
      if (nomi.some(n => !n)) { void alertBox('Colonne aggiunte', 'Ogni colonna aggiunta deve avere un nome.'); return false; }
      if (new Set(nomi).size !== nomi.length) { void alertBox('Colonne aggiunte', 'Due colonne aggiunte hanno lo stesso nome.'); return false; }
      for (const pr of work.profili) {
        const s = pr.modo === 'schema' ? parseSchema(pr.schema ?? '') : null;
        if (s && 'errore' in s) { void alertBox('Codifica', `Lo schema della codifica «${pr.nome}» non è valido: ${s.errore}`); return false; }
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
  work.esiti = [...new Set(esitiEl.value.split('\n').map(s => s.trim()).filter(Boolean))];
  work.controparte = controparte.value.trim();
  work.percorsoRete = percorso.value.trim();
  work.esempi = samples().slice(0, 50);
  for (const c of work.colonne) { c.nome = c.nome.trim(); if (c.tipo !== 'elenco') c.valori = []; if (c.tipo === 'data' && c.fase) c.fase = true; else delete c.fase; }
  return work;
}
