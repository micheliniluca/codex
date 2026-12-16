// Registro di un progetto, salvato dentro la cartella del progetto:
//   <cartella progetto>\_Codex\config.json   impostazioni, codifiche, percorso di rete
//   <cartella progetto>\_Codex\journal\*.json un file per ogni registrazione/modifica (mai sovrascritto)
import { defaultConfig, type CodexEvent, type JournalEntry, type ProjectConfig } from './model';
import { readJson, writeJson } from './fsroot';
import { buildState, type State } from './state';

export const CODEX_DIR = '_Codex';

export { safeName } from './validate';
import { isSafeNetworkPath, safeName, safeRelPath, validateEntry } from './validate';
import { colonneValide } from './colonne';

function randomId(n = 6): string {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return [...a].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, n);
}

export function uuid(): string {
  return crypto.randomUUID();
}

async function codexDir(folder: FileSystemDirectoryHandle, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try { return await folder.getDirectoryHandle(CODEX_DIR, { create }); }
  catch (e) { if ((e as DOMException).name === 'NotFoundError') return null; throw e; }
}

/** true se la cartella contiene già un registro Codex. */
export async function hasRegistry(folder: FileSystemDirectoryHandle): Promise<boolean> {
  const d = await codexDir(folder, false);
  return !!d && !!(await readJson<ProjectConfig>(d, 'config.json'));
}

export class Project {
  /** Voci del journal già lette: i file del journal non cambiano mai, quindi si leggono una volta sola. */
  private entries = new Map<string, JournalEntry>();
  state: State = { voci: new Map(), spedizioni: new Map() };
  /** File del journal illeggibili (es. scrittura interrotta): segnalati, non bloccanti. */
  errori: string[] = [];
  /** File del journal con contenuto incoerente (data/utente diversi dal nome, modifiche non valide). */
  anomalie: string[] = [];
  private anomaliePerFile = new Map<string, string>();

  private constructor(public folder: FileSystemDirectoryHandle, private dir: FileSystemDirectoryHandle, public config: ProjectConfig) {}

  /** Apre il registro esistente nella cartella del progetto. */
  static async open(folder: FileSystemDirectoryHandle): Promise<Project> {
    const dir = await codexDir(folder, false);
    const cfg = dir && (await readJson<ProjectConfig>(dir, 'config.json'));
    if (!dir || !cfg) throw new Error(`Nessun registro Codex nella cartella «${folder.name}»`);
    const testi = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').map(s => s.slice(0, 100)) : undefined);
    const base = defaultConfig(cfg.nome);
    const p = new Project(folder, dir, { ...base, ...cfg, version: 2, colonne: colonneValide(cfg.colonne), esiti: testi(cfg.esiti) ?? base.esiti });
    await p.refresh();
    return p;
  }

  /** Crea un nuovo registro nella cartella del progetto. */
  static async create(folder: FileSystemDirectoryHandle, nome: string, percorsoRete: string): Promise<Project> {
    // l'unica scrittura fuori da _Codex: creare la cartella _Codex stessa
    if ((await folder.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Permesso di scrittura negato: impossibile creare il registro _Codex');
    const dir = (await codexDir(folder, true))!;
    await dir.getDirectoryHandle('journal', { create: true });
    const cfg = { ...defaultConfig(nome), percorsoRete };
    await writeJson(dir, 'config.json', cfg);
    const p = new Project(folder, dir, cfg);
    await p.refresh();
    return p;
  }

  /** Percorso completo (di rete) da mostrare all'utente. */
  fullPath(rel: string): string {
    const r = safeRelPath(rel) ?? '';
    if (!this.reteValida()) return r;
    const base = this.config.percorsoRete.replace(/[\\/]+$/, '');
    return `${base}\\${r}`;
  }

  /** Il percorso di rete è impostato e ha una forma sicura (UNC o lettera di unità). */
  reteValida(): boolean {
    return !!this.config.percorsoRete && isSafeNetworkPath(this.config.percorsoRete);
  }

  private async journalDir(): Promise<FileSystemDirectoryHandle> {
    return this.dir.getDirectoryHandle('journal', { create: true });
  }

  /** Rilegge configurazione e nuove voci del journal (scritte anche da altri utenti). */
  async refresh(): Promise<void> {
    const cfg = await readJson<ProjectConfig>(this.dir, 'config.json');
    if (cfg) this.config = { ...defaultConfig(cfg.nome), ...cfg, version: 2 };
    const jd = await this.journalDir();
    this.errori = [];
    for await (const h of jd.values()) {
      if (h.kind !== 'file' || !h.name.endsWith('.json')) continue;
      const id = h.name.slice(0, -5);
      if (this.entries.has(id)) continue;
      try {
        const raw: unknown = JSON.parse(await (await (h as FileSystemFileHandle).getFile()).text());
        const { entry, anomalie } = validateEntry(raw, id);
        if (!entry) { this.errori.push(h.name); continue; }
        this.entries.set(id, entry);
        if (anomalie.length) this.anomaliePerFile.set(id, `${h.name}: ${anomalie.join('; ')}`);
      } catch {
        this.errori.push(h.name);
      }
    }
    this.state = buildState([...this.entries.values()]);
    this.anomalie = [...this.anomaliePerFile.values()];
  }

  /** true se Codex può già scrivere nel registro (_Codex). */
  async canWrite(): Promise<boolean> {
    return (await this.dir.queryPermission({ mode: 'readwrite' })) === 'granted';
  }

  /** Chiede la scrittura sulla sola cartella _Codex (da chiamare dentro un clic dell'utente). */
  async ensureWrite(): Promise<void> {
    if (await this.canWrite()) return;
    if ((await this.dir.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Permesso di scrittura sul registro _Codex non concesso');
  }

  async saveConfig(cfg: ProjectConfig): Promise<void> {
    await this.ensureWrite();
    this.config = cfg;
    await writeJson(this.dir, 'config.json', cfg);
  }

  /**
   * Aggiunge una colonna personalizzata rileggendo prima la configurazione dal server,
   * così non si perdono modifiche fatte nel frattempo da altri utenti.
   */
  async aggiungiColonna(crea: (esistenti: ProjectConfig['colonne']) => ProjectConfig['colonne'][number]): Promise<ProjectConfig['colonne'][number]> {
    await this.ensureWrite();
    const disco = await readJson<ProjectConfig>(this.dir, 'config.json');
    const cfg: ProjectConfig = disco ? { ...defaultConfig(disco.nome), ...disco, version: 2, colonne: colonneValide(disco.colonne) } : structuredClone(this.config);
    const c = crea(cfg.colonne);
    cfg.colonne = [...cfg.colonne, c];
    await this.saveConfig(cfg);
    return c;
  }

  /** Scrive un nuovo file nel journal (mai sovrascritto) e aggiorna lo stato locale. */
  /** File del journal per id (per descrivere o annullare una registrazione). */
  entry(id: string): JournalEntry | undefined { return this.entries.get(id); }

  /** Restituisce l'id del file scritto (vuoto se non c'era niente da scrivere). */
  async append(user: string, events: CodexEvent[], descrizione?: string): Promise<string> {
    if (!events.length) return '';
    await this.ensureWrite();
    const now = new Date();
    const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const id = `${stamp}_${safeName(user).slice(0, 20)}_${randomId()}`;
    const entry: JournalEntry = { id, at: now.toISOString(), user, ...(descrizione ? { descrizione } : {}), events };
    await writeJson(await this.journalDir(), `${id}.json`, entry);
    this.entries.set(id, entry);
    this.state = buildState([...this.entries.values()]);
    return id;
  }
}
