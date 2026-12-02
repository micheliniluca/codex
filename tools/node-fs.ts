// Adattatore minimo che espone una cartella del disco con l'interfaccia FileSystemDirectoryHandle
// usata da Codex, per test e script da riga di comando (Node).
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

class NodeFileHandle {
  readonly kind = 'file' as const;
  constructor(readonly fullPath: string) {}
  get name() { return path.basename(this.fullPath); }
  async getFile() {
    const st = await fs.stat(this.fullPath);
    const full = this.fullPath;
    return {
      name: this.name, size: st.size, lastModified: st.mtimeMs,
      text: () => fs.readFile(full, 'utf8'),
      arrayBuffer: async () => { const b = await fs.readFile(full); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); },
    };
  }
  async createWritable() {
    const chunks: string[] = [];
    const full = this.fullPath;
    return {
      write: async (d: string) => { chunks.push(d); },
      close: async () => { const tmp = full + '.tmp'; await fs.writeFile(tmp, chunks.join('')); await fs.rename(tmp, full); },
    };
  }
  async isSameEntry(o: { fullPath?: string }) { return path.resolve(o.fullPath ?? '') === path.resolve(this.fullPath); }
}

export class NodeDirHandle {
  readonly kind = 'directory' as const;
  constructor(readonly fullPath: string) {}
  get name() { return path.basename(this.fullPath); }
  async *values(): AsyncGenerator<NodeDirHandle | NodeFileHandle> {
    for (const e of await fs.readdir(this.fullPath, { withFileTypes: true })) {
      const p = path.join(this.fullPath, e.name);
      yield e.isDirectory() ? new NodeDirHandle(p) : new NodeFileHandle(p);
    }
  }
  async getDirectoryHandle(name: string, opts: { create?: boolean } = {}) {
    const p = path.join(this.fullPath, name);
    try { if (!(await fs.stat(p)).isDirectory()) throw new Error('not dir'); }
    catch { if (!opts.create) throw Object.assign(new Error(`${name} non trovato`), { name: 'NotFoundError' }); await fs.mkdir(p, { recursive: true }); }
    return new NodeDirHandle(p);
  }
  async getFileHandle(name: string, opts: { create?: boolean } = {}) {
    const p = path.join(this.fullPath, name);
    try { await fs.stat(p); }
    catch { if (!opts.create) throw Object.assign(new Error(`${name} non trovato`), { name: 'NotFoundError' }); await fs.writeFile(p, ''); }
    return new NodeFileHandle(p);
  }
  async resolve(h: { fullPath: string }) {
    const rel = path.relative(this.fullPath, h.fullPath);
    return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel.split(path.sep);
  }
  async isSameEntry(o: { fullPath?: string }) { return path.resolve(o.fullPath ?? '') === path.resolve(this.fullPath); }
}

/** Cast verso il tipo del browser (l'adattatore implementa solo i metodi usati da Codex). */
export function dirHandle(p: string): FileSystemDirectoryHandle {
  return new NodeDirHandle(path.resolve(p)) as unknown as FileSystemDirectoryHandle;
}
