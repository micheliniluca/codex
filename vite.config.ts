/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';

/** Versione di Codex dal repository git: numero progressivo dei commit, data e impronta dell'ultimo commit. */
function versione(): { numero: string; data: string; commit: string; modifiche: boolean } {
  const git = (args: string) => { try { return execSync(`git ${args}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
  return {
    numero: git('rev-list --count HEAD'),
    data: git('log -1 --format=%cs'),
    commit: git('rev-parse --short HEAD'),
    // file modificati e non ancora committati (solo per chi compila in locale)
    modifiche: git('status --porcelain --untracked-files=no') !== '',
  };
}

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

/**
 * Solo nella build: aggiunge una Content-Security-Policy restrittiva. Lo script è ammesso solo tramite la sua
 * impronta (hash), non si può caricare né inviare nulla verso altri siti, l'unico frame ammesso è l'anteprima PDF.
 * Così, anche se un dato malevolo riuscisse a inserire HTML, non potrebbe eseguire script né spedire file all'esterno.
 */
function csp(): Plugin {
  return {
    name: 'codex-csp',
    apply: 'build',
    enforce: 'post',
    // dopo la scrittura su disco: a quel punto lo script è già stato incorporato nella pagina
    async writeBundle(opts) {
      const file = path.join(opts.dir ?? 'dist', 'index.html');
      let src = await fs.readFile(file, 'utf8');
      const scripts = [...src.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
      if (scripts.some(s => !s.trim())) throw new Error('CSP: script esterno o vuoto nella pagina, atteso solo codice incorporato');
      const hashes = scripts.map(s => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`);
      const policy = [
        "default-src 'none'",
        `script-src ${hashes.join(' ')}`,
        "style-src 'unsafe-inline'",
        'img-src data: blob:',
        'frame-src blob:',
        "connect-src 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join('; ');
      src = src.replace(/<head>/i, `<head>\n  <meta http-equiv="Content-Security-Policy" content="${policy}">`);
      await fs.writeFile(file, src, 'utf8');
    },
  };
}

// Build: un unico index.html con JS e CSS inclusi, pubblicabile su qualunque hosting statico https.
export default defineConfig({
  base: './',
  define: { __CODEX_VERSIONE__: JSON.stringify(versione()) },
  plugins: [viteSingleFile(), csp(), devFs()],
  build: { target: 'es2022' },
  test: { environment: 'node' },
});
