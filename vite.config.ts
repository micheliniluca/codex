/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

/**
 * Solo in sviluppo (npm run dev): espone la cartella "progetto-prova" via HTTP, così Codex si può provare
 * con ?dev senza scegliere la cartella con la finestra di Chrome. Non fa parte della build.
 */
function devFs(): Plugin {
  const base = path.resolve(import.meta.dirname, 'progetto-prova');
  const safe = (rel: string) => {
    const p = path.resolve(base, ...rel.split(/[\\/]+/).filter(Boolean));
    if (p !== base && !p.startsWith(base + path.sep)) throw new Error('percorso non consentito');
    return p;
  };
  return {
    name: 'codex-devfs',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__devfs', async (req, res) => {
        try {
          const url = new URL(req.url ?? '/', 'http://x');
          const p = safe(url.searchParams.get('path') ?? '');
          const op = url.pathname.replace(/^\//, '');
          if (op === 'list') {
            const items = await fs.readdir(p, { withFileTypes: true });
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(items.map(i => ({ name: i.name, dir: i.isDirectory() }))));
          } else if (op === 'stat') {
            const st = await fs.stat(p);
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ dir: st.isDirectory(), size: st.size, mtime: st.mtimeMs }));
          } else if (op === 'file' && req.method === 'GET') {
            res.end(await fs.readFile(p));
          } else if (op === 'file' && req.method === 'PUT') {
            if (!p.split(path.sep).includes('_Codex')) throw new Error('scrittura consentita solo in _Codex');
            const chunks: Buffer[] = [];
            for await (const c of req) chunks.push(c as Buffer);
            await fs.writeFile(p, Buffer.concat(chunks));
            res.end('ok');
          } else if (op === 'mkdir') {
            if (!p.split(path.sep).includes('_Codex')) throw new Error('scrittura consentita solo in _Codex');
            await fs.mkdir(p, { recursive: true });
            res.end('ok');
          } else { res.statusCode = 400; res.end('operazione sconosciuta'); }
        } catch (e) {
          res.statusCode = (e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500;
          res.end(String((e as Error).message));
        }
      });
    },
  };
}

// Build: un unico index.html con JS e CSS inclusi, pubblicabile su qualunque hosting statico https.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile(), devFs()],
  build: { target: 'es2022' },
  test: { environment: 'node' },
});
