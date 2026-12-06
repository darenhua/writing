#!/usr/bin/env node
// npm run dev: the backend (tsx watch), the frontend bundle (esbuild watch) and
// the frontend server, which forwards /api to the backend. Ctrl-C stops all.
// Ports: PORT (backend, default 4111) and WEB_PORT (frontend, default 4112).
// Mastra Studio is separate: npm run studio.
import { spawn } from 'node:child_process';

const api = Number(process.env.PORT) || 4111;
const web = Number(process.env.WEB_PORT) || 4112;
const env = { ...process.env, PORT: String(api), WEB_PORT: String(web) };
env.PUBLIC_URL ??= `http://127.0.0.1:${web}`;

const procs = [
  ['api', 'npx', ['tsx', 'watch', '--clear-screen=false', '--env-file-if-exists=.env', 'src/server.ts'], env],
  ['web', 'npx', ['esbuild', 'web/src/app.ts', '--bundle', '--format=esm', '--sourcemap', '--outfile=web/dist/app.js', '--watch=forever', '--log-level=warning'], env],
  ['web', 'node', ['web/serve.mjs'], { ...env, PORT: String(web), API_ORIGIN: `http://127.0.0.1:${api}` }],
].map(([name, cmd, args, e]) => {
  const p = spawn(cmd, args, { env: e, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = (d) => process.stdout.write(String(d).replace(/^(?=.)/gm, `[${name}] `));
  p.stdout.on('data', tag);
  p.stderr.on('data', tag);
  p.on('exit', (code) => {
    console.log(`[${name}] exited (${code}); stopping`);
    stop(code ?? 1);
  });
  return p;
});

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) p.kill('SIGTERM');
  setTimeout(() => process.exit(code), 1500);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
