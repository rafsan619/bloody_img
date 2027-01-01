// Serves dist/ and writes down every request that really arrives, so the
// privacy tests don't have to take the browser's word for it.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
};

/** The headers a host such as Cloudflare Pages would read from `_headers`. */
export function hostHeaders(): Record<string, string> {
  const lines = readFileSync('dist/_headers', 'utf8').split('\n').filter((l) => l.startsWith('  '));
  return Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
}

export async function serve({ folder = '/', headers = {} }: { folder?: string; headers?: Record<string, string> } = {}) {
  const seen: string[] = [];
  const swap = new Map<string, string>();   // files to answer with something else
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    seen.push(req.url!);
    const name = path.startsWith(folder) ? path.slice(folder.length) || 'index.html' : '';
    const file = join('dist', normalize(name));
    const body = swap.get(name) ?? (name && existsSync(file) && statSync(file).isFile() ? readFileSync(file) : null);
    if (body === null) return void res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', ...headers }).end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}${folder}`,
    seen, swap,
    close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
  };
}
