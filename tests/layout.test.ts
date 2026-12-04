import { describe, expect, it } from 'vitest';
import {
  CONTENT_BOTTOM,
  CHORD_SIZE,
  contentTop,
  layoutSong,
  measureCourierBold,
  measureHelvetica,
  parseChordPro,
  planLayout,
  TEXT_SIZE,
  wrapLine,
  type Layout,
  type Song,
} from '../src/engine.js';

const SHORT = `{title: Kort låt}
{artist: Någon}
{tempo: 90}

{comment: Vers}
[C]Hej på [G]dig, du [Am]gamla [F]vän
[Am]Här är [G]en till [C]rad
`;

const width = (text: string) => measureHelvetica(text, TEXT_SIZE);

function songWithLines(count: number, text = '[C]En rad med [G]lite text och [Am]ackord'): Song {
  const body = Array.from({ length: count }, (_, index) => `${text} ${index + 1}`).join('\n');
  return parseChordPro(`{title: Lång låt}\n\n${body}`).song!;
}

function songWithSections(counts: number[]): Song {
  const body = counts
    .map((count, section) => {
      const label = String.fromCharCode(65 + section);
      const lines = Array.from({ length: count }, (_, index) => `[C]${label} rad ${index + 1}`);
      return `{comment: Del ${label}}\n${lines.join('\n')}`;
    })
    .join('\n');
  return parseChordPro(`{title: Sektioner}\n\n${body}`).song!;
}

function songWithStanzas(counts: number[]): Song {
  const body = counts
    .map((count, stanza) => {
      const label = String.fromCharCode(65 + stanza);
      return Array.from({ length: count }, (_, index) => `[C]${label} rad ${index + 1}`).join('\n');
    })
    .join('\n\n');
  return parseChordPro(`{title: Sångdelar}\n\n${body}`).song!;
}

function sectionLabelsPerColumn(layout: Layout): string[][] {
  return layout.pages.flatMap((page) =>
    page.columns.map((column) => [
      ...new Set(
        column.items.flatMap(({ item }) => (item.kind === 'line' ? [item.rows[0]!.text.charAt(0)] : [])),
      ),
    ]),
  );
}

function allPlacements(layout: Layout) {
  return layout.pages.flatMap((page) => page.columns.flatMap((column) => column.items.map((placed) => ({ page, column, placed }))));
}

describe('layoutSong', () => {
  it('håller en kort låt på en sida i en kolumn', () => {
    const layout = planLayout(parseChordPro(SHORT).song!);
    expect(layout.columnCount).toBe(1);
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0]!.columns).toHaveLength(1);
    expect(layout.pages[0]!.columns[0]!.items[0]!.y).toBe(contentTop(1));
  });

  it('påverkar inte en kort låt', () => {
    const song = parseChordPro(SHORT).song!;
    const layout = planLayout(song);

    expect(layout.columnCount).toBe(1);
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0]!.columns[0]!.items[0]!.y).toBe(contentTop(1));
    expect(layoutSong(song, 1, undefined, contentTop(1) + 12).pages).toHaveLength(1);
  });

  it('placerar allt innanför sidans marginaler utan överlapp', () => {
    const layout = planLayout(songWithLines(70));
    for (const page of layout.pages) {
      for (const column of page.columns) {
        let previousBottom = contentTop(page.page);
        for (const { item, y } of column.items) {
          expect(y).toBeLessThanOrEqual(contentTop(page.page) + 0.001);
          expect(y - item.height).toBeGreaterThanOrEqual(CONTENT_BOTTOM - 0.001);
          expect(y).toBeLessThanOrEqual(previousBottom + 0.001);
          previousBottom = y - item.height;
        }
      }
    }
  });

  it('ger sektioner lite större radavstånd', () => {
    const withSection = parseChordPro('{title: X}\n[C]Rad ett\n{comment: Vers}\n[C]Rad två').song!;
    const withoutSection = parseChordPro('{title: X}\n[C]Rad ett\n[C]Rad två').song!;

    const gapBetweenLines = (layout: Layout) => {
      const lines = layout.pages[0]!.columns[0]!.items.filter(({ item }) => item.kind === 'line');
      return lines[0]!.y - lines[1]!.y;
    };

    expect(gapBetweenLines(planLayout(withSection))).toBeGreaterThan(gapBetweenLines(planLayout(withoutSection)));
    expect(gapBetweenLines(planLayout(withSection))).toBe(31);
    expect(gapBetweenLines(planLayout(withoutSection))).toBe(21);
  });

  it('använder samma radavstånd för textrader utan ackord som för rader med ackord', () => {
    const layout = layoutSong(parseChordPro('{title: X}\nRad ett\nRad två').song!, 1);
    const lines = layout.pages[0]!.columns[0]!.items.filter(({ item }) => item.kind === 'line');
    expect(lines[0]!.y - lines[1]!.y).toBe(21);
  });

  it('lyfter ackordet 3 pt (ca 1,1 mm) över textradens höga bokstäver', () => {
    const layout = layoutSong(parseChordPro('{title: X}\nRad ett\n[C]Rad två').song!, 1);
    const lines = layout.pages[0]!.columns[0]!.items.flatMap(({ item, y }) => (item.kind === 'line' ? [{ item, y }] : []));
    const [first, second] = lines;
    const firstText = first!.y - first!.item.rows[0]!.textBaseline;
    const secondText = second!.y - second!.item.rows[0]!.textBaseline;
    const secondChord = second!.y - second!.item.rows[0]!.chordBaseline;

    expect(secondChord - secondText).toBeCloseTo(11, 6);
    expect(firstText - secondText).toBeCloseTo(21, 6);
  });

  it('visar sektionsnamn bara när avsnittet bara innehåller ackord', () => {
    const song = parseChordPro(
      '{title: X}\n{comment: Vers}\n[C]Rad ett\n{comment: Refräng}\n[C]Rad två\n{comment: Instrumental}\n[C] [G] [Am]\n{comment: Outro}\n[F] [C]',
    ).song!;
    const layout = layoutSong(song, 1);
    const items = layout.pages[0]!.columns[0]!.items;
    const sections = items.filter(({ item }) => item.kind === 'section');

    expect(sections.map(({ item }) => (item.kind === 'section' ? item.label : ''))).toEqual(['Instrumental', 'Outro']);
    const chordLines = items.filter(({ item }) => item.kind === 'line' && item.rows[0]!.text === '');
    expect(chordLines).toHaveLength(2);
    expect(chordLines[0]!.item.kind === 'line' ? chordLines[0]!.item.rows[0]!.chords.map((chord) => chord.value) : []).toEqual(['C', 'G', 'Am']);
    expect(chordLines[1]!.item.kind === 'line' ? chordLines[1]!.item.rows[0]!.chords.map((chord) => chord.value) : []).toEqual(['F', 'C']);
  });

  it('använder namnet efter start_of_ som rubrik för instrumentala sektioner', () => {
    const song = parseChordPro('{title: X}\n{start_of_outro}\n[C] [G]\n{end_of_outro}').song!;
    const sections = layoutSong(song, 1).pages[0]!.columns[0]!.items.filter(({ item }) => item.kind === 'section');

    expect(sections.map(({ item }) => (item.kind === 'section' ? item.label : ''))).toEqual(['Outro']);
  });

  it('visar inte en instrumentalsektion som innehåller text', () => {
    const song = parseChordPro('{title: X}\n{comment: Instrumental}\n[C]Text').song!;
    const sections = layoutSong(song, 1).pages[0]!.columns[0]!.items.filter(({ item }) => item.kind === 'section');
    expect(sections).toHaveLength(0);
  });

  it('behåller alla ackord på en rad som bara innehåller ackord', () => {
    const song = parseChordPro('{title: X}\n  [C] [G] [Am] [F]').song!;
    const line = layoutSong(song, 1).pages[0]!.columns[0]!.items.find(({ item }) => item.kind === 'line')!;
    if (line.item.kind !== 'line') throw new Error('fel typ');

    expect(line.item.rows[0]!.text).toBe('');
    expect(line.item.rows[0]!.chords.map((chord) => chord.value)).toEqual(['C', 'G', 'Am', 'F']);
  });

  it('delar en lång ackordrad utan att tappa ackord', () => {
    const chords = Array.from({ length: 30 }, (_, index) => ({ value: index % 2 === 0 ? 'Am' : 'G', start: index * 4 }));
    const rows = wrapLine({ text: '', chords }, 60);
    const shown = rows.flatMap((row) => row.chords.map((chord) => chord.value));

    expect(rows.length).toBeGreaterThan(1);
    expect(shown).toHaveLength(30);
    for (const row of rows) {
      for (const chord of row.chords) {
        expect(chord.x + measureCourierBold(chord.value, CHORD_SIZE)).toBeLessThanOrEqual(60 + 0.001);
      }
    }
  });

  it('tajtar ihop instrumentalsektionen och hoppar över tom rad efter rubriken', () => {
    const song = parseChordPro('{title: X}\n{comment: Outro}\n\n[C] [G]\n{comment: Vers}\n[G]Text').song!;
    const items = layoutSong(song, 1).pages[0]!.columns[0]!.items;

    expect(items.map(({ item }) => item.kind)).toEqual(['section', 'line', 'gap', 'line']);
    expect(items[0]!.item.kind === 'section' ? items[0]!.item.height : 0).toBeLessThanOrEqual(16);
    expect(items[1]!.item.kind === 'line' ? items[1]!.item.height : 0).toBe(12);
  });

  it('reserverar inget utrymme under sista ackordraden', () => {
    const body = Array.from({ length: 32 }, (_, index) => `[C]En rad med [G]lite text och [Am]ackord ${index + 1}`).join('\n');
    const song = parseChordPro(`{title: X}\n\n${body}\n[C] [G]`).song!;
    const layout = planLayout(song);
    const items = layout.pages[0]!.columns[0]!.items;
    const last = items[items.length - 1]!;

    expect(layout.columnCount).toBe(1);
    expect(layout.pages).toHaveLength(1);
    expect(last.item.kind).toBe('line');
    expect(last.item.height).toBeLessThan(12);
    expect(last.y - 12).toBeLessThan(CONTENT_BOTTOM);
    expect(last.y - last.item.height).toBeGreaterThanOrEqual(CONTENT_BOTTOM - 0.001);
  });

  it('använder två kolumner för längre låtar', () => {
    const layout = planLayout(songWithLines(60));
    expect(layout.columnCount).toBe(2);
    const page = layout.pages[0]!;
    expect(page.columns).toHaveLength(2);
    expect(page.columns[0]!.items.length).toBeGreaterThan(0);
    expect(page.columns[1]!.items.length).toBeGreaterThan(0);
  });

  it('rymmer 60 ackordrader på en sida i två kolumner', () => {
    const layout = planLayout(songWithLines(60));
    expect(layout.pages).toHaveLength(1);
  });

  it('flyttar en hel låtdel till nästa kolumn i stället för att bryta den', () => {
    const layout = planLayout(songWithSections([20, 20]));

    expect(layout.columnCount).toBe(2);
    expect(layout.pages).toHaveLength(1);
    expect(sectionLabelsPerColumn(layout)).toEqual([['A'], ['B']]);
    expect(layout.pages[0]!.columns[1]!.items[0]!.y).toBe(contentTop(1));
  });

  it('håller ihop sångdelar som skiljs av tomma rader', () => {
    const song = songWithStanzas([17, 17]);
    expect(layoutSong(song, 2).pages).toHaveLength(1);

    const layout = planLayout(song);
    expect(layout.columnCount).toBe(2);
    expect(layout.pages).toHaveLength(1);
    expect(sectionLabelsPerColumn(layout)).toEqual([['A'], ['B']]);
  });

  it('behåller låtdelar över sidbyten när det inte kostar en sida', () => {
    const layout = planLayout(songWithSections([19, 19, 19, 19]));

    expect(layout.pages).toHaveLength(2);
    expect(sectionLabelsPerColumn(layout)).toEqual([['A'], ['B'], ['C'], ['D']]);
  });

  it('bryter låtdelen när flytten skulle kosta en extra sida', () => {
    const song = songWithSections([19, 19, 19, 19, 19]);
    expect(layoutSong(song, 2).pages).toHaveLength(3);

    const layout = planLayout(song);
    expect(layout.columnCount).toBe(2);
    expect(layout.pages).toHaveLength(2);
    expect(sectionLabelsPerColumn(layout)).toEqual([['A'], ['B', 'C'], ['C', 'D'], ['E']]);
  });

  it('minskar titelavståndet när 33 rader då ryms i en kolumn', () => {
    const song = songWithLines(33);
    expect(layoutSong(song, 1).pages.length).toBeGreaterThan(1);
    expect(layoutSong(song, 2).pages).toHaveLength(1);

    const layout = planLayout(song);
    expect(layout.columnCount).toBe(1);
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0]!.columns[0]!.items[0]!.y).toBeCloseTo(contentTop(1) + 12, 6);
  });

  it('använder kompakt titelavstånd när det sparar en sida', () => {
    const song = songWithLines(131);
    expect(layoutSong(song, 2).pages).toHaveLength(3);

    const layout = planLayout(song);
    expect(layout.columnCount).toBe(2);
    expect(layout.pages).toHaveLength(2);
    expect(layout.pages[0]!.columns[0]!.items[0]!.y).toBeCloseTo(contentTop(1) + 12, 6);
    expect(layout.pages[0]!.columns[1]!.items[0]!.y).toBeCloseTo(contentTop(1) + 12, 6);
    expect(layout.pages[1]!.columns[0]!.items[0]!.y).toBeCloseTo(contentTop(2), 6);
  });

  it('behåller titelavståndet när kompakt avstånd inte förbättrar layouten', () => {
    const layout = planLayout(songWithLines(60));
    expect(layout.columnCount).toBe(2);
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0]!.columns[0]!.items[0]!.y).toBe(contentTop(1));
  });

  it('läser nedåt i vänster kolumn och fortsätter sedan högst upp i höger', () => {
    const song = songWithLines(80);
    const layout = planLayout(song);
    const page = layout.pages[0]!;
    const left = page.columns[0]!.items;
    const right = page.columns[1]!.items;
    const lastLeft = left[left.length - 1]!;
    const firstRight = right[0]!;

    expect(lastLeft.y - lastLeft.item.height).toBeGreaterThanOrEqual(CONTENT_BOTTOM - 0.001);
    expect(firstRight.y).toBeCloseTo(contentTop(1), 5);

    const order = [...left, ...right]
      .map(({ item }) => (item.kind === 'line' ? item.rows.map((row) => row.text).join('') : ''))
      .filter(Boolean);
    const numbers = order.map((text) => Number(text.trim().split(' ').pop()));
    for (let index = 1; index < numbers.length; index += 1) {
      expect(numbers[index]).toBe(numbers[index - 1]! + 1);
    }
  });

  it('fortsätter på en ny sida när kolumnerna är slut', () => {
    const layout = planLayout(songWithLines(400));
    expect(layout.pages.length).toBeGreaterThan(1);
    expect(layout.pages.map((page) => page.page)).toEqual(layout.pages.map((_, index) => index + 1));
    for (const page of layout.pages) expect(page.columns).toHaveLength(2);
  });

  it('placerar ackord exakt ovanför rätt tecken', () => {
    const rows = wrapLine({ text: 'Hej på dig', chords: [{ value: 'C', start: 0 }, { value: 'G', start: 7 }] }, 300);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.chords[0]!.x).toBe(0);
    expect(rows[0]!.chords[1]!.x).toBeCloseTo(width('Hej på '), 6);
  });

  it('delar långa rader och behåller ackorden i rätt delrad', () => {
    const text = `${'a'.repeat(100)}[G]${'b'.repeat(100)}`;
    const line = parseChordPro(`{title: X}\n${text}`).song!.blocks.find((block) => block.kind === 'line')!;
    if (line.kind !== 'line') throw new Error('rad saknas');
    const columnWidth = 240;
    const rows = wrapLine(line.line, columnWidth);

    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) expect(width(row.text)).toBeLessThanOrEqual(columnWidth + 0.001);

    const chordRow = rows.find((row) => row.chords.length > 0)!;
    const chord = chordRow.chords[0]!;
    expect(chord.value).toBe('G');
    expect(chord.offset).toBeLessThanOrEqual(chordRow.text.length);
    expect(chord.x).toBeCloseTo(measureHelvetica(chordRow.text.slice(0, chord.offset), TEXT_SIZE), 6);
    expect(chordRow.chords[0]!.x + measureCourierBold('G', CHORD_SIZE)).toBeLessThanOrEqual(columnWidth + 0.001);
  });

  it('lägger staplade ackord bredvid varandra', () => {
    const rows = wrapLine({ text: 'Text', chords: [{ value: 'Am', start: 0 }, { value: 'G', start: 0 }] }, 300);
    expect(rows[0]!.chords).toHaveLength(2);
    expect(rows[0]!.chords[1]!.x).toBeGreaterThan(rows[0]!.chords[0]!.x);
  });

  it('renderar en rad som bara innehåller ackord', () => {
    const song = parseChordPro('{title: X}\n[C][G]\n[C]Text').song!;
    const layout = layoutSong(song, 1);
    const line = layout.pages[0]!.columns[0]!.items.find(({ item }) => item.kind === 'line')!;
    if (line.item.kind !== 'line') throw new Error('fel typ');
    expect(line.item.rows[0]!.text).toBe('');
    expect(line.item.rows[0]!.chords).toHaveLength(2);
  });

  it('rymmer en 50 tecken lång rad i en kolumn med Helvetica', () => {
    const rows = wrapLine({ text: 'När mörkret faller över stan och alla ljusen tänds', chords: [] }, 238.64);
    expect(rows).toHaveLength(1);
  });

  it('håller sig inom sidans bredd', () => {
    const layout = planLayout(songWithLines(80));
    for (const { column, placed } of allPlacements(layout)) {
      if (placed.item.kind !== 'line') continue;
      for (const row of placed.item.rows) {
        expect(width(row.text)).toBeLessThanOrEqual(column.width + 0.001);
      }
    }
  });
});
