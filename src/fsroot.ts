// Accesso alla cartella radice dello share tramite File System Access API.

const DB = 'codex';
const STORE = 'kv';

function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction(STORE).objectStore(STORE).get(key);
    q.onsuccess = () => res(q.result as T | undefined);
    q.onerror = () => rej(q.error);
  });
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).put(value, key);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}

/** Progetto aperto di recente: la cartella viene ricordata dal browser di questo PC. */
export interface RecentProject {
  id: string;
  nome: string;
  percorso: string;
  handle: FileSystemDirectoryHandle;
  apertoIl: string;
}

export async function recentProjects(): Promise<RecentProject[]> {
  return ((await kvGet<RecentProject[]>('recenti')) ?? []).sort((a, b) => b.apertoIl.localeCompare(a.apertoIl));
}

/** Aggiunge o aggiorna un progetto tra i recenti (riconosciuto per cartella). */
export async function rememberProject(handle: FileSystemDirectoryHandle, nome: string, percorso: string): Promise<void> {
  const out: RecentProject[] = [];
  let id: string = crypto.randomUUID();
  for (const r of await recentProjects()) {
    if (await r.handle.isSameEntry(handle).catch(() => false)) id = r.id;
    else out.push(r);
  }
  out.unshift({ id, nome, percorso, handle, apertoIl: new Date().toISOString() });
  await kvSet('recenti', out.slice(0, 30));
}

export async function forgetProject(id: string): Promise<void> {
  await kvSet('recenti', (await recentProjects()).filter(r => r.id !== id));
}

/**
 * Chiede la cartella di un progetto in sola lettura: Codex non modifica i documenti.
 * La scrittura viene chiesta a parte, solo per la cartella _Codex del registro (vedi Project.ensureWrite).
 */
export async function pickFolder(): Promise<FileSystemDirectoryHandle> {
  return window.showDirectoryPicker({ id: 'codex-progetto', mode: 'read' });
}

/** Verifica/richiede il permesso; la richiesta va fatta dentro un gesto dell'utente (clic). */
export async function ensurePermission(handle: FileSystemHandle, mode: 'read' | 'readwrite' = 'read'): Promise<boolean> {
  if ((await handle.queryPermission({ mode })) === 'granted') return true;
  return (await handle.requestPermission({ mode })) === 'granted';
}

export function splitPath(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

export async function getDir(root: FileSystemDirectoryHandle, path: string | string[], create = false): Promise<FileSystemDirectoryHandle> {
  let d = root;
  for (const p of Array.isArray(path) ? path : splitPath(path)) d = await d.getDirectoryHandle(p, { create });
  return d;
}

export async function getFile(root: FileSystemDirectoryHandle, path: string): Promise<File> {
  const parts = splitPath(path);
  const dir = await getDir(root, parts.slice(0, -1));
  return (await dir.getFileHandle(parts[parts.length - 1])).getFile();
}

export async function readJson<T>(dir: FileSystemDirectoryHandle, name: string): Promise<T | null> {
  try {
    const f = await (await dir.getFileHandle(name)).getFile();
    return JSON.parse(await f.text()) as T;
  } catch (e) {
    if ((e as DOMException).name === 'NotFoundError') return null;
    throw e;
  }
}

export async function writeJson(dir: FileSystemDirectoryHandle, name: string, data: unknown): Promise<void> {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify(data, null, 1));
  await w.close();
}

/** Percorso relativo alla radice ("a\b\c.pdf"), o null se l'elemento è fuori dalla radice. */
export async function relPath(root: FileSystemDirectoryHandle, h: FileSystemHandle): Promise<string | null> {
  const parts = await root.resolve(h);
  return parts ? parts.join('\\') : null;
}
