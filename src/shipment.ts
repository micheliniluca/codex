// Lettura di una cartella di consegna: data e oggetto dal nome, documenti dai nomi file.
// La cartella viene solo letta: Codex non modifica né sposta i documenti.
import type { CodexEvent, Direzione, FileRef, NamingProfile, SpedizioneData, SpedizioneItem, Voce } from './model';
import { baseName, extension, parseName } from './naming';
import { indexByCodice, normCodice } from './state';

/** Estensioni trattate come allegati della spedizione (non documenti). */
const ALLEGATI = new Set(['zip', '7z', 'rar', 'msg', 'eml']);
const IGNORA = new Set(['thumbs.db', 'desktop.ini', '.ds_store']);

/** "20261113_CLI_Preliminary foundation drawing submission" → data, controparte, oggetto. */
export function parseShipmentFolderName(name: string): { data: string; controparte: string; oggetto: string } {
  const m = /^(\d{4})[-_.]?(\d{2})[-_.]?(\d{2})(?:[ _-]+(.*))?$/.exec(name.trim());
  if (!m) return { data: '', controparte: '', oggetto: name };
  const resto = (m[4] ?? '').trim();
  const parti = resto.split('_');
  // la controparte è il primo blocco se è un codice breve (es. "CLI")
  const controparte = parti.length > 1 && /^[A-Za-z0-9&.-]{2,12}$/.test(parti[0]) ? parti.shift()! : '';
  return { data: `${m[1]}-${m[2]}-${m[3]}`, controparte, oggetto: parti.join('_').trim() };
}

export interface ShipmentProposalItem {
  codice: string;
  rev: string;
  files: FileRef[];
  /** Voce LOD abbinata; null = codice non presente nella LOD. */
  voce: Voce | null;
  /** Fase di consegna che questo invio chiude (solo per voci con fasi). */
  fase?: string;
}

export interface ShipmentProposal {
  data: SpedizioneData;
  items: ShipmentProposalItem[];
  allegati: FileRef[];
  /** File non riconosciuti dalla codifica (da abbinare a mano o lasciare come allegati). */
  altri: FileRef[];
}

/** Elenca ricorsivamente i file di una cartella (percorsi relativi alla cartella del progetto). */
export async function listFiles(dir: FileSystemDirectoryHandle, prefix: string): Promise<FileRef[]> {
  const out: FileRef[] = [];
  for await (const h of dir.values()) {
    const path = prefix ? `${prefix}\\${h.name}` : h.name;
    if (h.kind === 'directory') { if (h.name !== '_Codex') out.push(...(await listFiles(h as FileSystemDirectoryHandle, path))); continue; }
    if (IGNORA.has(h.name.toLowerCase()) || h.name.startsWith('~$')) continue;
    const f = await (h as FileSystemFileHandle).getFile();
    out.push({ path, name: h.name, ext: extension(h.name), size: f.size, mtime: f.lastModified });
  }
  return out;
}

/**
 * Eventi del journal per una proposta (eventualmente corretta dall'utente).
 * I codici senza voce LOD diventano voci nuove se `creaVoci` è true, altrimenti restano fuori.
 */
export function shipmentEvents(p: ShipmentProposal, newId: () => string, creaVoci = true): CodexEvent[] {
  const events: CodexEvent[] = [];
  const items: SpedizioneItem[] = [];
  for (const it of p.items) {
    let voceId = it.voce?.id;
    if (!voceId) {
      if (!creaVoci) continue;
      voceId = newId();
      events.push({ type: 'voce', id: voceId, fields: { codice: it.codice, direzione: p.data.direzione } });
    }
    items.push({ voceId, rev: it.rev, files: it.files, ...(it.fase ? { fase: it.fase } : {}) });
  }
  events.push({ type: 'spedizione', id: newId(), data: p.data, items, allegati: [...p.allegati, ...p.altri] });
  return events;
}

const ORDINE_EXT =['pdf', 'dwg', 'dxf', 'ifc', 'docx', 'xlsx'];
export function sortFiles(a: FileRef, b: FileRef): number {
  const ia = ORDINE_EXT.indexOf(a.ext), ib = ORDINE_EXT.indexOf(b.ext);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.name.localeCompare(b.name, 'it', { numeric: true });
}

/** Costruisce la proposta di registrazione a partire dai file della cartella. */
export function proposeShipment(
  cartella: string, files: FileRef[], profili: NamingProfile[], voci: Iterable<Voce>, direzione: Direzione, controparteDefault = '',
): ShipmentProposal {
  const nome = cartella.split('\\').pop() ?? cartella;
  const info = parseShipmentFolderName(nome);
  const byCode = indexByCodice(voci, direzione);
  const groups = new Map<string, ShipmentProposalItem>();
  const allegati: FileRef[] = [];
  const altri: FileRef[] = [];
  for (const f of files) {
    if (ALLEGATI.has(f.ext)) { allegati.push(f); continue; }
    const p = parseName(f.name, profili);
    const codice = p.profilo ? (p.codice || baseName(f.name)) : '';
    if (!codice || !p.rev) { altri.push(f); continue; }
    const key = `${normCodice(codice)}|${p.rev.toUpperCase()}`;
    let g = groups.get(key);
    if (!g) { g = { codice, rev: p.rev, files: [], voce: byCode.get(normCodice(codice)) ?? null }; groups.set(key, g); }
    g.files.push(f);
  }
  const items = [...groups.values()].sort((a, b) => a.codice.localeCompare(b.codice, 'it', { numeric: true }));
  items.forEach(i => i.files.sort(sortFiles));
  return {
    data: { data: info.data, direzione, controparte: info.controparte || controparteDefault, oggetto: info.oggetto, cartella, note: '' },
    items, allegati: allegati.sort(sortFiles), altri: altri.sort(sortFiles),
  };
}
