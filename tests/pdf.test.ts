import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  compileChordPro,
  measureHelvetica,
  PAGE_HEIGHT,
  PAGE_MARGIN,
  PAGE_WIDTH,
  parseChordPro,
  pdfFileName,
  planHeader,
  planLayout,
  renderSongPdf,
} from '../src/engine.js';

const SHORT = `{title: Utskriftslåt}
{artist: Någon}
{tempo: 90}

[C]Hej på [G]dig, du [Am]gamla [F]vän
`;

const LONG = `{title: Lång låt}
{artist: Någon}

${Array.from({ length: 120 }, (_, index) => `[C]Rad nummer ${index + 1} med [G]ackord och [Am]text`).join('\n')}
`;

describe('renderSongPdf', () => {
  it('skapar en giltig A4-PDF med metadata', async () => {
    const { song } = parseChordPro(SHORT);
    const result = await renderSongPdf(song!);
    expect(new TextDecoder().decode(result.bytes.slice(0, 5))).toBe('%PDF-');
    expect(result.pageCount).toBe(1);

    const pdf = await PDFDocument.load(result.bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe('Utskriftslåt');
    expect(pdf.getAuthor()).toBe('Någon');
    const { width, height } = pdf.getPage(0).getSize();
    expect(width).toBeCloseTo(PAGE_WIDTH, 2);
    expect(height).toBeCloseTo(PAGE_HEIGHT, 2);
  });

  it('använder samma sidantal som layouten', async () => {
    const song = parseChordPro(LONG).song!;
    const layout = planLayout(song);
    const result = await renderSongPdf(song, layout);
    const pdf = await PDFDocument.load(result.bytes);

    expect(layout.columnCount).toBe(2);
    expect(result.pageCount).toBe(layout.pages.length);
    expect(pdf.getPageCount()).toBe(result.pageCount);
    expect(result.pageCount).toBeGreaterThan(1);
  });

  it('skriver ut svenska tecken utan fel', async () => {
    const song = parseChordPro('{title: Blå äng}\n{a: Östen}\n[C]Åh, ängens [G]ö').song!;
    await expect(renderSongPdf(song)).resolves.toMatchObject({ pageCount: 1 });
  });
});

describe('planHeader', () => {
  it('sätter artist och BPM i versaler till höger på titelns stödlinje', () => {
    const song = parseChordPro('{title: Blå äng}\n{artist: Östen}\n{tempo: 90}\n[C]Rad').song!;
    const header = planHeader(song);

    expect(header.metaText).toBe('ÖSTEN · 90 BPM');
    expect(header.baseline).toBeCloseTo(PAGE_HEIGHT - PAGE_MARGIN - header.titleSize, 6);
    expect(header.metaWidth).toBeCloseTo(measureHelvetica('ÖSTEN · 90 BPM', 10), 6);
    expect(PAGE_WIDTH - PAGE_MARGIN - header.metaWidth).toBeGreaterThan(PAGE_WIDTH / 2);
  });
});

describe('compileChordPro', () => {
  it('returnerar PDF för giltig text', async () => {
    const result = await compileChordPro(SHORT);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pageCount).toBe(1);
    expect(result.columnCount).toBe(1);
    expect(result.pdf.length).toBeGreaterThan(1000);
  });

  it('rymmer 60 ackordrader på en sida i två kolumner', async () => {
    const body = Array.from({ length: 60 }, (_, index) => `[C]Rad nummer ${index + 1} med [G]ackord och [Am]text`).join('\n');
    const result = await compileChordPro(`{title: Sextio}\n{artist: Någon}\n\n${body}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.columnCount).toBe(2);
    expect(result.pageCount).toBe(1);
    expect(result.pdf.length).toBeGreaterThan(1000);
  });

  it('använder kompakt titelavstånd när 33 rader ryms i en kolumn', async () => {
    const body = Array.from({ length: 33 }, (_, index) => `[C]Rad nummer ${index + 1} med [G]ackord och [Am]text`).join('\n');
    const result = await compileChordPro(`{title: Trettiotre}\n{artist: Någon}\n\n${body}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pageCount).toBe(1);
    expect(result.columnCount).toBe(1);
    expect(result.pdf.length).toBeGreaterThan(1000);
  });

  it('skapar ingen PDF när texten innehåller fel', async () => {
    const result = await compileChordPro('{title: X}\n[fel]ackord\n{okänd: sak}');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect('pdf' in result).toBe(false);
    expect(result.errors.map((error) => error.line)).toEqual([2, 3]);
  });
});

describe('pdfFileName', () => {
  it('tar bort otillåtna filtecken', () => {
    expect(pdfFileName('Min/Låt: X?')).toBe('Min Låt X.pdf');
    expect(pdfFileName('   ')).toBe('ackordblad.pdf');
    expect(pdfFileName('Blå äng')).toBe('Blå äng.pdf');
  });
});
