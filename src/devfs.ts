// Solo sviluppo: cartella "progetto-prova" letta tramite il server di sviluppo (vedi vite.config.ts).
// Implementa il sottoinsieme di FileSystemDirectoryHandle usato da Codex.

const api = (op: string, p: string) => `/__devfs/${op}?path=${encodeURIComponent(p)}`;
const join = (a: string, b: string) => (a ? `${a}/${b}` : b);

function notFound(name: string): DOMException {
  return new DOMException(`${name} non trovato`, 'NotFoundError');
}

class DevFile {
  readonly kind = 'file';
  constructor(readonly path: string, readonly name: string) {}
  async getFile(): Promise<File> {
    const [st, r] = await Promise.all([fetch(api('stat', this.path)).then(x => x.json()), fetch(api('file', this.path))]);
    if (!r.ok) throw notFound(this.name);
    return new File([await r.blob()], this.name, { lastModified: st.mtime });
  }
  async createWritable() {
    const parts: BlobPart[] = [];
    const p = this.path;
    return {
      write: async (d: BlobPart) => { parts.push(d); },
      close: async () => { const r = await fetch(api('file', p), { method: 'PUT', body: new Blob(parts) }); if (!r.ok) throw new Error(await r.text()); },
    };
  }
  async isSameEntry(o: { path?: string }) { return o.path === this.path; }
}

class DevDir {
  readonly kind = 'directory';
  constructor(readonly path: string, readonly name: string) {}
  async *values() {
    const r = await fetch(api('list', this.path));
    if (!r.ok) throw notFound(this.name);
    for (const i of (await r.json()) as { name: string; dir: boolean }[]) {
      yield i.dir ? new DevDir(join(this.path, i.name), i.name) : new DevFile(join(this.path, i.name), i.name);
    }
  }
  async getDirectoryHandle(name: string, opts: { create?: boolean } = {}) {
    const p = join(this.path, name);
    const st = await fetch(api('stat', p));
    if (!st.ok) {
      if (!opts.create) throw notFound(name);
      const r = await fetch(api('mkdir', p), { method: 'POST' });
      if (!r.ok) throw new Error(await r.text());
    }
    return new DevDir(p, name);
  }
  async getFileHandle(name: string, opts: { create?: boolean } = {}) {
    const p = join(this.path, name);
    const st = await fetch(api('stat', p));
    if (!st.ok && !opts.create) throw notFound(name);
    return new DevFile(p, name);
  }
  async resolve(h: { path: string }) {
    if (h.path === this.path) return [];
    const pre = this.path ? this.path + '/' : '';
    return h.path.startsWith(pre) ? h.path.slice(pre.length).split('/') : null;
  }
  async isSameEntry(o: { path?: string }) { return o.path === this.path; }
  async queryPermission() { return 'granted'; }
  async requestPermission() { return 'granted'; }
}

export function devProjectFolder(): FileSystemDirectoryHandle {
  return new DevDir('', 'progetto-prova') as unknown as FileSystemDirectoryHandle;
}

/** Sottocartella per percorso, per simulare la scelta di una cartella di consegna. */
export function devSubfolder(rel: string): FileSystemDirectoryHandle {
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  return new DevDir(parts.join('/'), parts[parts.length - 1] ?? '') as unknown as FileSystemDirectoryHandle;
}
