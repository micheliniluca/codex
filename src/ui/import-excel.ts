// Import della LOD da un file Excel qualsiasi: foglio, riga d'intestazione, mappatura colonne, anteprima differenze.
import type { CodexEvent, Direzione, ExcelMapping, Fase, VoceData } from '../model';
import type { Project } from '../project';
import { uuid } from '../project';
import { campiExcel, detectHeaderRow, diffRecords, guessMapping, headers, readWorkbook, toRecords, type CampoExcel, type Differenza, type Sheet } from '../excel';
import { add, alertBox, clear, fmtDate, h, modal } from './dom';

export interface ImportResult { events: CodexEvent[]; descrizione: string; mapping: ExcelMapping }

const fmtFase = (f: Fase) => `${f.nome || f.descrizione || 'fase'} ${fmtDate(f.dataConcordata || f.dataPrevista) || '—'}`;
const fmtVal = (v: unknown) => Array.isArray(v) ? (v.length && typeof v[0] === 'object' ? (v as Fase[]).map(fmtFase).join(' · ') : v.join(', ')) : /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? fmtDate(String(v)) : String(v ?? '');

export async function importExcel(file: File, project: Project, direzioneDefault: Direzione): Promise<ImportResult | null> {
  let sheets: Sheet[];
  try { sheets = readWorkbook(await file.arrayBuffer()); }
  catch (e) { await alertBox('Importa Excel', 'File non leggibile: ' + (e as Error).message); return null; }

  let sheet = sheets[0];
  let headerRow = detectHeaderRow(sheet.righe);
  let mapping: ExcelMapping = {};
  let diff: Differenza[] = [];
  const colonne = project.config.colonne;
  const campi = campiExcel(colonne);

  const selSheet = h('select', {}, ...sheets.map((s, i) => h('option', { value: String(i) }, `${s.nome} (${s.righe.length} righe)`)));
  const inHeader = h('input', { type: 'number', min: 1, value: String(headerRow + 1), class: 'narrow' });
  const selDir = h('select', {}, h('option', { value: 'uscita', selected: direzioneDefault === 'uscita' }, '↗ Uscita (da consegnare)'), h('option', { value: 'ingresso', selected: direzioneDefault === 'ingresso' }, '↘ Ingresso (da ricevere)'));
  const mapBox = h('div', { class: 'map-grid' });
  const preview = h('div', {});

  function renderMapping() {
    clear(mapBox);
    const hdr = headers(sheet.righe, headerRow);
    for (const { campo, etichetta } of campi) {
      const sel = h('select', {}, h('option', { value: '' }, '— non importare —'), ...hdr.map(x => h('option', { value: x, selected: mapping[campo] === x }, x)));
      sel.addEventListener('change', () => { if (sel.value) mapping[campo] = sel.value; else delete mapping[campo]; renderPreview(); });
      mapBox.append(h('label', { class: 'field' }, h('span', {}, etichetta), sel));
    }
  }

  function renderPreview() {
    clear(preview);
    if (!mapping.codice && !mapping.id) { preview.append(h('div', { class: 'callout warn' }, 'Indica almeno la colonna del codice.')); diff = []; return; }
    diff = diffRecords(toRecords(sheet.righe, headerRow, mapping, selDir.value as Direzione, colonne), project.state.voci.values(), project.config.stati, uuid);
    const nuove = diff.filter(d => !d.voce && !d.duplicata);
    const mod = diff.filter(d => d.voce && !d.duplicata && Object.keys(d.cambi).length);
    const inv = diff.filter(d => d.voce && !d.duplicata && !Object.keys(d.cambi).length);
    const dup = diff.filter(d => d.duplicata);
    const conFasi = diff.filter(d => d.righe).length;
    const righe = [...nuove, ...mod].slice(0, 300).map(d => h('tr', { class: d.voce ? '' : 'new' },
      h('td', { class: 'small muted' }, d.righe ? d.righe.join(', ') : String(d.riga)),
      h('td', {}, d.voce ? 'modifica' : 'nuova'),
      h('td', { class: 'mono' }, d.voce?.codice ?? d.cambi.codice ?? ''),
      h('td', { class: 'small' }, Object.entries(d.cambi).filter(([k]) => d.voce || k !== 'direzione').flatMap(([k, v]) =>
        // le colonne aggiunte si mostrano una per una, col loro nome
        k === 'campi' ? Object.entries(v as Record<string, string>).map(([ck, cv]) => ['campi.' + ck, cv, d.voce?.campi[ck] ?? ''] as const) : [[k, v, d.voce ? d.voce[k as keyof VoceData] : ''] as const],
      ).map(([k, v, prima]) => {
        const old = d.voce ? fmtVal(prima) : '';
        return h('div', {}, h('b', {}, k === 'fasi' ? 'Fasi di consegna' : campi.find(c => c.campo === k)?.etichetta.replace(' *', '') ?? k), ': ',
          d.voce ? h('span', { class: 'old' }, old || '—') : null, d.voce ? ' → ' : null, h('span', { class: 'new' }, fmtVal(v) || '—'));
      })),
    ));
    add(preview,
      h('p', {}, h('b', {}, `${nuove.length} nuove`), ` · ${mod.length} modificate · ${inv.length} invariate` + (dup.length ? ` · ${dup.length} righe con codice ripetuto ignorate` : '')
        + (conFasi ? ` · ${conFasi} documenti con più fasi di consegna (righe con lo stesso codice)` : '')),
      righe.length ? h('div', { class: 'scroll tall' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Riga'), h('th', {}, ''), h('th', {}, 'Codice'), h('th', {}, 'Cambiamenti'))),
        h('tbody', {}, righe))) : h('p', { class: 'muted' }, 'Nessuna differenza rispetto ai dati attuali.'),
      righe.length >= 300 ? h('p', { class: 'hint' }, 'Mostrate le prime 300 righe.') : null,
    );
  }

  function reload(auto: boolean) {
    sheet = sheets[Number(selSheet.value)];
    if (auto) { headerRow = detectHeaderRow(sheet.righe); inHeader.value = String(headerRow + 1); }
    else headerRow = Math.max(0, Number(inHeader.value) - 1);
    mapping = guessMapping(headers(sheet.righe, headerRow), project.config.mappaturaExcel, colonne);
    renderMapping();
    renderPreview();
  }
  selSheet.addEventListener('change', () => reload(true));
  inHeader.addEventListener('change', () => reload(false));
  selDir.addEventListener('change', renderPreview);
  reload(true);

  const body = h('div', { class: 'import' },
    h('div', { class: 'row wrap' },
      h('label', { class: 'field' }, h('span', {}, 'Foglio'), selSheet),
      h('label', { class: 'field' }, h('span', {}, 'Riga intestazione'), inHeader),
      h('label', { class: 'field' }, h('span', {}, 'Direzione (se non c\'è la colonna)'), selDir),
    ),
    h('h3', {}, 'Colonne'),
    h('p', { class: 'hint' }, 'Codex propone l\'abbinamento dalle intestazioni; correggilo se serve. Le righe vengono abbinate alle voci esistenti per ID Codex o per codice. Le colonne non abbinate non vengono toccate. Più righe con lo stesso codice diventano le fasi di consegna del documento (es. preliminary e final), ognuna con le sue date: la fase si legge dalla colonna Fase o dal titolo.'),
    mapBox,
    h('h3', {}, 'Anteprima delle modifiche'),
    preview,
  );

  const ok = await modal({
    title: `Importa Excel – ${file.name}`, body, wide: true, cancelValue: false,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Applica', value: true, primary: true }],
    onBeforeClose: () => {
      if (!diff.some(d => !d.duplicata && Object.keys(d.cambi).length)) { void alertBox('Importa Excel', 'Non ci sono modifiche da applicare.'); return false; }
      return true;
    },
  });
  if (!ok) return null;
  const events: CodexEvent[] = diff.filter(d => !d.duplicata && Object.keys(d.cambi).length)
    .map(d => ({ type: 'voce' as const, id: d.voce?.id ?? uuid(), fields: d.cambi }));
  return { events, descrizione: `Import Excel ${file.name}, foglio ${sheet.nome}`, mapping: { ...mapping } as Record<CampoExcel, string> };
}
