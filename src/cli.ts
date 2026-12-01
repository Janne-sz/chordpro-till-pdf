import { readFile, writeFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { compileChordPro } from './engine.js';

const args = process.argv.slice(2);
if (!args.length || args.includes('--help') || args.includes('-h')) {
  console.log('Användning: npm run cli -- <infil.chopro> [utfil.pdf]');
  process.exit(args.length ? 0 : 2);
}

const input = resolve(args[0]!);
const output = resolve(args[1] ?? `${input.slice(0, input.length - extname(input).length)}.pdf`);

let source: string;
try {
  source = await readFile(input, 'utf8');
} catch {
  console.error(`Kunde inte läsa filen: ${input}`);
  process.exit(1);
}

const result = await compileChordPro(source);

if (!result.ok) {
  console.error(`ChordPro-filen innehåller ${result.errors.length} fel:`);
  for (const error of result.errors) console.error(`Rad ${error.line}: ${error.message}`);
  console.error('Ingen PDF skapades.');
  process.exit(1);
}

await writeFile(output, result.pdf);
console.log(`PDF skapad: ${output} (${basename(output)})`);
console.log(`Sidor: ${result.pageCount} · ${result.columnCount === 2 ? 'två kolumner' : 'en kolumn'}`);
