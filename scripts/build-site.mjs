// Bygger den statiska appen och Workers-paketet som Freebuff Sites publicerar.
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as bundle } from 'esbuild';
import { build as buildSite } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(root, 'work/site/public');

await buildSite({ root, mode: 'production' });

await rm(publicDir, { recursive: true, force: true });
await mkdir(publicDir, { recursive: true });
await cp(join(root, 'dist'), publicDir, { recursive: true });

await bundle({
  entryPoints: [join(root, 'src/worker.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: join(root, 'work/site/worker.js'),
  logLevel: 'info',
});
