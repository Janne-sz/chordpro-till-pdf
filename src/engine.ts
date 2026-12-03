import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { Encodings, Font, FontNames } from '@pdf-lib/standard-fonts';

/* ------------------------------------------------------------------ */
/* Modell                                                              */
/* ------------------------------------------------------------------ */

export type Chord = { value: string; start: number };
export type SongLine = { text: string; chords: Chord[] };
export type SongBlock =
  | { kind: 'section'; label: string }
  | { kind: 'line'; line: SongLine }
  | { kind: 'blank' };
export type Song = { title: string; artist?: string; bpm?: number; blocks: SongBlock[] };
export type ValidationError = { line: number; message: string };
export type ParseResult = { song?: Song; errors: ValidationError[] };

/* ------------------------------------------------------------------ */
/* Teckenbredder                                                       */
/* ------------------------------------------------------------------ */

export type MeasureText = (text: string, size: number) => number;
export type LayoutFonts = { text: MeasureText; chord: MeasureText };

/** Exakta bredder (inklusive kerning) ur PDF-standardtypsnittens metrics. */
function standardFontMeasure(name: FontNames): MeasureText {
  const font = Font.load(name);
  const encoding = Encodings.WinAnsi;
  const fallback = encoding.encodeUnicodeCodePoint(0x3f);
  return (text, size) => {
    if (!text) return 0;
    const glyphs = Array.from(text, (char) => {
      const code = char.codePointAt(0) ?? 0x3f;
      return encoding.canEncodeUnicodeCodePoint(code) ? encoding.encodeUnicodeCodePoint(code) : fallback;
    });
    let width = 0;
    for (let index = 0; index < glyphs.length; index += 1) {
      const glyph = glyphs[index]!;
      width += font.getWidthOfGlyph(glyph.name) ?? 0;
      const next = glyphs[index + 1];
      if (next) width += font.getXAxisKerningForPair(glyph.name, next.name) ?? 0;
    }
    return (width * size) / 1000;
  };
}

export const measureHelvetica = standardFontMeasure(FontNames.Helvetica);
export const measureHelveticaBold = standardFontMeasure(FontNames.HelveticaBold);
export const measureCourierBold = standardFontMeasure(FontNames.CourierBold);
export const DEFAULT_LAYOUT_FONTS: LayoutFonts = { text: measureHelvetica, chord: measureCourierBold };

/* ------------------------------------------------------------------ */
/* Tecken som standardtypsnitten (WinAnsi) kan skriva ut               */
/* ------------------------------------------------------------------ */

const CHAR_MAP: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201A': "'",
  '\u201B': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u201E': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u2212': '-',
  '\u2026': '...',
  '\u00A0': ' ',
  '\u00AD': '',
  '\u2022': '-',
  '\t': ' ',
};

/** Goer texten utskrivbar med PDF-standardtypsnitten (WinAnsi). */
export function normalizeChars(value: string): string {
  let out = '';
  for (const char of value) {
    const mapped = CHAR_MAP[char];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const code = char.codePointAt(0) ?? 0;
    if (code < 32) continue;
    if (code >= 0x80 && code <= 0x9f) {
      out += '?';
      continue;
    }
    out += code <= 0xff ? char : '?';
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Parser                                                              */
/* ------------------------------------------------------------------ */

const ALIASES: Record<string, string> = {
  t: 'title',
  a: 'artist',
  st: 'subtitle',
  c: 'comment',
  soc: 'start_of_chorus',
  eoc: 'end_of_chorus',
  sov: 'start_of_verse',
  eov: 'end_of_verse',
  sob: 'start_of_bridge',
  eob: 'end_of_bridge',
  sot: 'start_of_tab',
  eot: 'end_of_tab',
  sog: 'start_of_grid',
  eog: 'end_of_grid',
  ns: 'new_song',
};

const DIRECTIVES = new Set([
  'title', 'artist', 'tempo', 'bpm', 'comment', 'comment_italic', 'comment_box',
  'subtitle', 'composer', 'lyricist', 'album', 'year', 'copyright', 'key', 'capo',
  'time', 'duration', 'language', 'instrument', 'define', 'chord', 'grid', 'no_grid',
  'new_song', 'chorus', 'verse', 'page_break', 'column_break', 'image', 'textfont',
  'chordfont', 'titlefont', 'footer', 'header', 'x_chordpro', 'start_of_verse',
  'end_of_verse', 'start_of_chorus', 'end_of_chorus', 'start_of_bridge',
  'end_of_bridge', 'start_of_tab', 'end_of_tab', 'start_of_grid', 'end_of_grid',
]);

const SECTION_START: Record<string, string> = {
  start_of_verse: 'Vers',
  start_of_chorus: 'Refräng',
  start_of_bridge: 'Brygga',
  start_of_tab: 'Tab',
  start_of_grid: 'Grepp',
};

/** Alla `{start_of_…}`/`{end_of_…}` accepteras, även egna typer som `{start_of_outro}`. */
const SECTION_MARKER = /^(?:start|end)_of_[a-z0-9_]+$/;

/** Etiketten för en sektionstyp; egna typer använder ordet efter `start_of_`, t.ex. Outro. */
function sectionStartLabel(key: string): string | undefined {
  if (SECTION_START[key]) return SECTION_START[key];
  const match = /^start_of_([a-z0-9_]+)$/.exec(key);
  if (!match) return undefined;
  const words = match[1]!.replace(/_/g, ' ');
  return words.charAt(0).toLocaleUpperCase('sv-SE') + words.slice(1);
}

/** Startnyckeln som en `end_of_…`-markör måste matcha. */
function sectionEndKey(key: string): string | undefined {
  const match = /^end_of_([a-z0-9_]+)$/.exec(key);
  return match ? `start_of_${match[1]!}` : undefined;
}

const SUFFIX_TOKEN = /^(?:maj|min|dim|aug|sus|add|dom|alt|m|M|ø|°|\+|-|\d{1,2}|[#b]\d{1,2})/;
const ROOT = /^[A-G](?:#|b)?/;

/** Tillåtna ackord: C, Am, F#m7b5, G7sus4, Bb/D, Cadd9, (C), N.C. med flera. */
export function isChord(value: string): boolean {
  let chord = value.trim();
  if (!chord) return false;
  if (chord.length > 2 && chord.startsWith('(') && chord.endsWith(')')) chord = chord.slice(1, -1).trim();
  if (/^N\.?C\.?$/i.test(chord)) return true;
  const parts = chord.split('/');
  if (parts.length > 2) return false;
  const first = parts[0]!;
  if (!ROOT.test(first)) return false;
  let rest = first.replace(ROOT, '');
  while (rest) {
    const token = SUFFIX_TOKEN.exec(rest);
    if (!token) return false;
    rest = rest.slice(token[0].length);
  }
  return parts.length === 1 || /^[A-G](?:#|b)?$/.test(parts[1]!);
}

function parseLine(raw: string, lineNumber: number, addError: (line: number, message: string) => void): SongLine | undefined {
  const chords: Chord[] = [];
  let text = '';
  for (let i = 0; i < raw.length; ) {
    const char = raw[i]!;
    if (char === '[') {
      const close = raw.indexOf(']', i + 1);
      if (close < 0) {
        addError(lineNumber, 'Ackord saknar avslutande ].');
        break;
      }
      const value = raw.slice(i + 1, close).trim();
      if (!isChord(value)) addError(lineNumber, `Ogiltigt ackord "${value}".`);
      else chords.push({ value: normalizeChars(value), start: text.length });
      i = close + 1;
    } else if (char === ']') {
      addError(lineNumber, 'Hittade ] utan föregående [.');
      i += 1;
    } else {
      text += CHAR_MAP[char] ?? char;
      i += 1;
    }
  }
  text = normalizeChars(text).replace(/\s+$/, '');
  if (!text && !chords.length) return undefined;
  return { text, chords };
}

export function parseChordPro(source: string): ParseResult {
  const errors: ValidationError[] = [];
  const blocks: SongBlock[] = [];
  const addError = (line: number, message: string) => errors.push({ line, message });

  let title = '';
  let titleSeen = false;
  let artist: string | undefined;
  /* {st: ...} betyder egentligen underrubrik men används ofta för artisten. */
  let stArtist: string | undefined;
  let bpm: number | undefined;
  let openSection: { key: string; line: number } | undefined;

  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');

  lines.forEach((raw, index) => {
    const n = index + 1;
    if (!raw.trim()) {
      blocks.push({ kind: 'blank' });
      return;
    }
    if (/^\s*#/.test(raw)) return; // kommentarsrad enligt ChordPro

    let body = raw;
    const directives = [...raw.matchAll(/\{([^{}]*)\}/g)];
    for (const match of directives) {
      body = body.replace(match[0], '');
      const content = (match[1] ?? '').trim();
      const colon = content.indexOf(':');
      const rawKey = (colon < 0 ? content : content.slice(0, colon)).trim().toLowerCase();
      const key = ALIASES[rawKey] ?? rawKey;
      const value = colon < 0 ? '' : normalizeChars(content.slice(colon + 1).trim());

      if (!rawKey) {
        addError(n, 'Tomt direktiv.');
        continue;
      }
      if (!DIRECTIVES.has(key) && !SECTION_MARKER.test(key)) {
        addError(n, `Okänt direktiv "{${rawKey}}".`);
        continue;
      }

      const sectionStart = sectionStartLabel(key);
      if (sectionStart) {
        if (openSection && openSection.key !== key) {
          addError(openSection.line, `Sektionen som började här avslutas aldrig innan {${rawKey}} på rad ${n}.`);
        }
        openSection = { key, line: n };
        blocks.push({ kind: 'section', label: value || sectionStart });
        continue;
      }

      const sectionEnd = sectionEndKey(key);
      if (sectionEnd) {
        if (!openSection) addError(n, `Avslutande {${rawKey}} saknar en inledande sektion.`);
        else if (openSection.key !== sectionEnd) addError(n, `{${rawKey}} avslutar fel sektion; {${openSection.key}} började på rad ${openSection.line}.`);
        openSection = undefined;
        continue;
      }

      switch (key) {
        case 'title':
          titleSeen = true;
          if (!value) addError(n, 'Titeln får inte vara tom.');
          else if (title && title !== value) addError(n, 'Flera olika titlar har angetts.');
          else title = value;
          break;
        case 'artist':
          if (!value) addError(n, 'Artistfältet får inte vara tomt.');
          else artist = value;
          break;
        case 'subtitle':
          /* {st: Namn} fungerar som artist; en uttrycklig {artist: ...} har företräde. */
          if (rawKey === 'st' && value) stArtist = value;
          break;
        case 'tempo':
        case 'bpm': {
          const parsed = Number(value);
          if (!value || !Number.isInteger(parsed) || parsed < 1 || parsed > 999) {
            addError(n, 'BPM måste vara ett heltal mellan 1 och 999.');
          } else {
            bpm = parsed;
          }
          break;
        }
        case 'comment':
        case 'comment_italic':
        case 'comment_box':
          if (value) blocks.push({ kind: 'section', label: value });
          break;
        case 'new_song':
          addError(n, 'Flera låtar per fil stöds inte.');
          break;
        default:
          break; // övriga kända direktiv påverkar inte utskriften
      }
    }

    if (/[{}]/.test(body)) {
      addError(n, 'Felaktigt eller ofullständigt direktiv.');
      return;
    }
    if (!body.trim()) return;

    const line = parseLine(body, n, addError);
    if (line) blocks.push({ kind: 'line', line });
  });

  if (!title && !titleSeen) addError(1, 'Obligatoriskt direktiv saknas: {title: ...}.');
  if (!blocks.some((block) => block.kind === 'line')) addError(1, 'Låten innehåller inga textrader.');

  errors.sort((a, b) => a.line - b.line);
  return errors.length
    ? { errors }
    : { song: { title, artist: artist ?? stArtist, bpm, blocks }, errors };
}

/* ------------------------------------------------------------------ */
/* Layout (ren funktion, testbar utan PDF)                             */
/* ------------------------------------------------------------------ */

export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;
export const PAGE_MARGIN = 46;
export const CONTENT_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2;
export const COLUMN_GAP = 26;
export const TEXT_SIZE = 10;
export const CHORD_SIZE = 8.5;

/* Alla textrader har samma radavstånd, 21 pt, oavsett om raden har ackord. */
const ROW_HEIGHT_TEXT = 21;
const ROW_TEXT_BASELINE = 18.5;
/* Ackordet är lyft 3 pt (ca 1,1 mm) jämfört med tidigare 10,5. */
const ROW_CHORD_BASELINE = 7.5;
/* En rad med bara ackord behöver ingen plats för text under ackordet. */
const ROW_HEIGHT_CHORD_ONLY = 12;
const CHORD_ONLY_GAP = 8;
const SECTION_HEIGHT = 16;
export const SECTION_LABEL_BASELINE = 12;
export const SECTION_LABEL_SIZE = 8;
/* Sektionsavståndet är 6 pt (drygt 2 mm) mindre än tidigare 16 pt. */
const SECTION_GAP = 10;
const GAP_HEIGHT = 8;
const MAX_CONSECUTIVE_GAPS = 2;
const CONTENT_TOP_FIRST = PAGE_HEIGHT - PAGE_MARGIN - 46;
const CONTENT_TOP_OTHER = PAGE_HEIGHT - PAGE_MARGIN - 28;
/* Kompakt titelavstånd: 12 pt (ca 4,2 mm) mindre luft under titeln. */
const COMPACT_CONTENT_TOP_FIRST = CONTENT_TOP_FIRST + 12;
export const CONTENT_BOTTOM = PAGE_MARGIN + 20;

const TEXT_DESCENT = TEXT_SIZE * 0.207;
const CHORD_DESCENT = CHORD_SIZE * 0.157;

export type LayoutChord = { value: string; offset: number; x: number };
export type LayoutRow = {
  text: string;
  chords: LayoutChord[];
  height: number;
  textBaseline: number;
  chordBaseline: number;
};
export type LayoutItem =
  | { kind: 'section'; label: string; height: number }
  | { kind: 'line'; rows: LayoutRow[]; height: number }
  | { kind: 'gap'; height: number };
export type PlacedItem = { item: LayoutItem; y: number };
export type LayoutColumn = { x: number; width: number; items: PlacedItem[] };
export type LayoutPage = { page: number; columns: LayoutColumn[] };
export type Layout = { pages: LayoutPage[]; columnCount: 1 | 2; columnWidth: number };

export const contentTop = (page: number, firstTop = CONTENT_TOP_FIRST): number => (page === 1 ? firstTop : CONTENT_TOP_OTHER);

/** En rad som bara innehåller ackord packas med jämna mellanrum och delas vid behov. */
function wrapChordOnlyLine(line: SongLine, columnWidth: number, fonts: LayoutFonts): LayoutRow[] {
  const rows: LayoutRow[] = [];
  let chords: LayoutChord[] = [];
  let x = 0;

  const flush = () => {
    if (!chords.length) return;
    rows.push({
      text: '',
      chords,
      height: ROW_HEIGHT_CHORD_ONLY,
      textBaseline: ROW_TEXT_BASELINE,
      chordBaseline: ROW_CHORD_BASELINE,
    });
    chords = [];
    x = 0;
  };

  for (const chord of line.chords) {
    const width = fonts.chord(chord.value, CHORD_SIZE);
    if (chords.length && x + width > columnWidth) flush();
    const chordX = Math.min(x, Math.max(0, columnWidth - width));
    chords.push({ value: chord.value, offset: 0, x: chordX });
    x = chordX + width + CHORD_ONLY_GAP;
  }
  flush();

  return rows.length
    ? rows
    : [{ text: '', chords: [], height: ROW_HEIGHT_CHORD_ONLY, textBaseline: ROW_TEXT_BASELINE, chordBaseline: ROW_CHORD_BASELINE }];
}

/** Delar en textrad på ordgräns (eller hårt vid behov) så att den ryms i kolumnen. */
export function wrapLine(line: SongLine, columnWidth: number, fonts: LayoutFonts = DEFAULT_LAYOUT_FONTS): LayoutRow[] {
  const measure = fonts.text;
  const total = line.text.length;
  const ranges: { start: number; end: number }[] = [];

  if (!line.text.trim()) return wrapChordOnlyLine(line, columnWidth, fonts);

  let start = 0;
  while (start < total) {
    let end = start;
    let width = 0;
    let spaceBreak = -1;
    while (end < total) {
      const charWidth = measure(line.text.charAt(end), TEXT_SIZE);
      if (width + charWidth > columnWidth && end > start) break;
      width += charWidth;
      end += 1;
      if (line.text.charAt(end - 1) === ' ') spaceBreak = end;
    }
    if (end < total && spaceBreak > start) end = spaceBreak;
    if (end <= start) end = Math.min(start + 1, total);
    ranges.push({ start, end });
    start = end;
  }

  return ranges.map(({ start, end }, index) => {
    const isLast = index === ranges.length - 1;
    let previousEnd = 0;
    const chords = line.chords
      .filter((chord) => chord.start >= start && (chord.start < end || (isLast && chord.start <= total)))
      .map((chord) => {
        const offset = Math.min(Math.max(chord.start - start, 0), end - start);
        const width = fonts.chord(chord.value, CHORD_SIZE);
        let x = measure(line.text.slice(start, start + offset), TEXT_SIZE);
        if (x < previousEnd) x = previousEnd;
        if (x + width > columnWidth) x = Math.max(0, columnWidth - width);
        previousEnd = x + width + 2;
        return { value: chord.value, offset, x };
      });
    const hasChords = chords.length > 0;
    const hasText = end > start;
    return {
      text: line.text.slice(start, end),
      chords,
      height: hasChords && !hasText ? ROW_HEIGHT_CHORD_ONLY : ROW_HEIGHT_TEXT,
      textBaseline: ROW_TEXT_BASELINE,
      chordBaseline: ROW_CHORD_BASELINE,
    };
  });
}

/** Sant när en sektion bara innehåller ackord och alltså är instrumental. */
function sectionIsInstrumental(blocks: SongBlock[], sectionIndex: number): boolean {
  let hasChord = false;
  for (let index = sectionIndex + 1; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    if (block.kind === 'section') break;
    if (block.kind === 'line') {
      if (block.line.text.trim()) return false;
      if (block.line.chords.length) hasChord = true;
    }
  }
  return hasChord;
}

/** Kortar av det tomma utrymmet under sista raden så att det inte skapar en extra kolumn. */
function trimTrailingSpace(item: LayoutItem): LayoutItem {
  if (item.kind !== 'line' || !item.rows.length) return item;
  const lastRow = item.rows[item.rows.length - 1]!;
  const preceding = item.rows.slice(0, -1).reduce((sum, row) => sum + row.height, 0);
  const inkBottom = lastRow.text
    ? lastRow.textBaseline + TEXT_DESCENT
    : lastRow.chords.length
      ? lastRow.chordBaseline + CHORD_DESCENT
      : 0;
  const height = preceding + inkBottom;
  return height < item.height ? { ...item, height } : item;
}

function buildItems(song: Song, columnWidth: number, fonts: LayoutFonts): { items: LayoutItem[]; sectionStarts: number[] } {
  const items: LayoutItem[] = [];
  const sectionStarts: number[] = [];
  let sectionStart = 0;
  let gaps = 0;
  let previousWasSection = false;

  const push = (item: LayoutItem) => {
    items.push(item);
    sectionStarts.push(sectionStart);
  };

  const ensureSectionSpace = () => {
    const last = items[items.length - 1];
    if (!last) return;
    if (last.kind === 'gap') last.height = Math.max(last.height, SECTION_GAP);
    else push({ kind: 'gap', height: SECTION_GAP });
  };

  for (let index = 0; index < song.blocks.length; index += 1) {
    const block = song.blocks[index]!;
    if (block.kind === 'blank') {
      /* En tom rad direkt efter en sektionsrubrik behövs inte; rubriken ger redan luft. */
      if (!items.length || previousWasSection || gaps >= MAX_CONSECUTIVE_GAPS) continue;
      gaps += 1;
      push({ kind: 'gap', height: GAP_HEIGHT });
      continue;
    }
    gaps = 0;
    if (block.kind === 'section') {
      ensureSectionSpace();
      /* Låtdelen börjar vid avståndet före rubriken, så att en kolumn kan börja med hela delen. */
      if (items.length) {
        sectionStart = items.length - 1;
        sectionStarts[sectionStart] = sectionStart;
      }
      if (sectionIsInstrumental(song.blocks, index)) {
        push({ kind: 'section', label: block.label, height: SECTION_HEIGHT });
      }
      previousWasSection = true;
      continue;
    }
    previousWasSection = false;
    const rows = wrapLine(block.line, columnWidth, fonts);
    push({ kind: 'line', rows, height: rows.reduce((sum, row) => sum + row.height, 0) });
  }
  while (items.length && items[items.length - 1]!.kind === 'gap') {
    items.pop();
    sectionStarts.pop();
  }
  if (items.length) items[items.length - 1] = trimTrailingSpace(items[items.length - 1]!);
  return { items, sectionStarts };
}

type SectionMove = { sectionStart: number; fromPage: number; toPage: number };

function layoutSongInternal(
  song: Song,
  columnCount: 1 | 2,
  fonts: LayoutFonts,
  firstTop: number,
  keepSections: boolean,
  blockedMoves: ReadonlySet<number> = new Set(),
): { layout: Layout; moves: SectionMove[] } {
  const columnWidth = columnCount === 1 ? CONTENT_WIDTH : (CONTENT_WIDTH - COLUMN_GAP) / 2;
  const { items, sectionStarts } = buildItems(song, columnWidth, fonts);

  const makeColumns = (): LayoutColumn[] =>
    Array.from({ length: columnCount }, (_, index) => ({
      x: PAGE_MARGIN + index * (columnWidth + COLUMN_GAP),
      width: columnWidth,
      items: [],
    }));

  const pages: LayoutPage[] = [{ page: 1, columns: makeColumns() }];
  let page = pages[0]!;
  let column = 0;
  let y = contentTop(1, firstTop);
  let columnStartIndex = 0;
  let placedIndexes: number[] = [];
  const moves: SectionMove[] = [];

  const advance = () => {
    if (column + 1 < columnCount) {
      column += 1;
    } else {
      page = { page: pages.length + 1, columns: makeColumns() };
      pages.push(page);
      column = 0;
    }
    y = contentTop(page.page, firstTop);
    placedIndexes = [];
  };

  /* Hela låtdelen måste rymmas i en tom kolumn för att flytten ska vara värd att göra. */
  const sectionFitsEmptyColumn = (start: number): boolean => {
    let end = start;
    let height = 0;
    while (end < items.length && sectionStarts[end] === start) {
      height += items[end]!.height;
      end += 1;
    }
    if (items[start]?.kind === 'gap') height -= items[start]!.height;
    const nextTop = column + 1 < columnCount ? contentTop(page.page, firstTop) : contentTop(page.page + 1, firstTop);
    return height <= nextTop - CONTENT_BOTTOM;
  };

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    if (item.kind === 'gap' && y === contentTop(page.page, firstTop)) continue;

    let required = item.height;
    const next = items[index + 1];
    if (item.kind === 'section' && next && next.kind === 'line') {
      required += Math.min(next.height, ROW_HEIGHT_TEXT);
    }
    if (y - required < CONTENT_BOTTOM) {
      const sectionStart = sectionStarts[index]!;
      if (
        keepSections &&
        !blockedMoves.has(sectionStart) &&
        sectionStart > columnStartIndex &&
        sectionFitsEmptyColumn(sectionStart)
      ) {
        /* Flytta hela låtdelen till nästa kolumn i stället för att bryta den. */
        const columnItems = page.columns[column]!.items;
        while (placedIndexes.length && placedIndexes[placedIndexes.length - 1]! >= sectionStart) {
          placedIndexes.pop();
          columnItems.pop();
        }
        const fromPage = page.page;
        advance();
        moves.push({ sectionStart, fromPage, toPage: page.page });
        columnStartIndex = sectionStart;
        index = sectionStart - 1;
        continue;
      }
      advance();
      columnStartIndex = index;
    }
    if (item.kind === 'gap' && y === contentTop(page.page, firstTop)) continue;

    page.columns[column]!.items.push({ item, y });
    placedIndexes.push(index);
    y -= item.height;
  }

  return { layout: { pages, columnCount, columnWidth }, moves };
}

export function layoutSong(
  song: Song,
  columnCount: 1 | 2,
  fonts: LayoutFonts = DEFAULT_LAYOUT_FONTS,
  firstTop = CONTENT_TOP_FIRST,
): Layout {
  return layoutSongInternal(song, columnCount, fonts, firstTop, columnCount === 2).layout;
}

/** Tvåkolumnslayout där bara flyttar av hela låtdelar som ryms inom samma sidantal behålls. */
function planDoubleLayout(song: Song, fonts: LayoutFonts, firstTop: number): Layout {
  const normal = layoutSongInternal(song, 2, fonts, firstTop, false).layout;
  const budget = normal.pages.length;
  const blocked = new Set<number>();

  const run = () => layoutSongInternal(song, 2, fonts, firstTop, true, blocked);

  /* Stäng av flyttar tills sidbudgeten hålls. */
  let best: Layout | undefined;
  for (;;) {
    const { layout, moves } = run();
    if (layout.pages.length <= budget) {
      best = layout;
      break;
    }
    const candidates = moves.filter((move) => !blocked.has(move.sectionStart));
    const victim = [...candidates].reverse().find((move) => move.toPage > move.fromPage) ?? candidates[candidates.length - 1];
    if (!victim) return normal;
    blocked.add(victim.sectionStart);
  }

  /* Släpp tillbaka flyttar som inte längre kostar en sida. */
  let changed = true;
  while (changed) {
    changed = false;
    for (const sectionStart of [...blocked]) {
      blocked.delete(sectionStart);
      const { layout } = run();
      if (layout.pages.length <= budget) {
        best = layout;
        changed = true;
      } else {
        blocked.add(sectionStart);
      }
    }
  }

  return best ?? normal;
}

/** En kolumn om det ryms på en sida, annars två kolumner när det ger färre sidor. */
export function planLayout(song: Song, fonts: LayoutFonts = DEFAULT_LAYOUT_FONTS): Layout {
  const single = layoutSongInternal(song, 1, fonts, CONTENT_TOP_FIRST, false).layout;
  if (single.pages.length <= 1) return single;
  const double = planDoubleLayout(song, fonts, CONTENT_TOP_FIRST);
  const normal = double.pages.length <= single.pages.length ? double : single;

  /* Prova 12 pt mindre titelavstånd endast när dagens layout inte är en sidkolumn. */
  const compactSingle = layoutSongInternal(song, 1, fonts, COMPACT_CONTENT_TOP_FIRST, false).layout;
  let compact = compactSingle;
  if (compactSingle.pages.length > 1) {
    const compactDouble = planDoubleLayout(song, fonts, COMPACT_CONTENT_TOP_FIRST);
    if (compactDouble.pages.length <= compactSingle.pages.length) compact = compactDouble;
  }

  const fewerPages = compact.pages.length < normal.pages.length;
  const oneColumnPage =
    compact.pages.length === 1 &&
    normal.pages.length === 1 &&
    compact.columnCount === 1 &&
    normal.columnCount === 2;
  return fewerPages || oneColumnPage ? compact : normal;
}

/* ------------------------------------------------------------------ */
/* PDF                                                                 */
/* ------------------------------------------------------------------ */

const BLACK = rgb(0, 0, 0);
const META_GREY = rgb(0.42, 0.42, 0.42);
const TITLE_SIZE = 20;
export const META_SIZE = 10;
export const RUNNING_SIZE = 8.5;
export const RUNNING_BASELINE_OFFSET = 9;
export const PAGE_NUMBER_SIZE = 8;
export const FOOTER_BASELINE = PAGE_MARGIN / 2;

function fitText(font: PDFFont, text: string, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}...`, size) > maxWidth) cut = cut.slice(0, -1);
  return `${cut}...`;
}

function fitTextWith(measure: MeasureText, text: string, size: number, maxWidth: number): string {
  if (measure(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && measure(`${cut}...`, size) > maxWidth) cut = cut.slice(0, -1);
  return `${cut}...`;
}

export type HeaderPlan = {
  titleText: string;
  titleSize: number;
  metaText: string;
  metaWidth: number;
  baseline: number;
};

/** Titel och artist/BPM delar stödlinje; artist/BPM är versaler och högerställda. */
export function planHeader(song: Pick<Song, 'title' | 'artist' | 'bpm'>): HeaderPlan {
  const title = normalizeChars(song.title);
  const meta = [song.artist, song.bpm ? `${song.bpm} BPM` : undefined]
    .filter((value): value is string => Boolean(value))
    .join(' · ');
  const metaText = normalizeChars(meta).toLocaleUpperCase('sv-SE');
  const fittedMeta = metaText ? fitTextWith(measureHelvetica, metaText, META_SIZE, CONTENT_WIDTH * 0.45) : '';
  const metaWidth = fittedMeta ? measureHelvetica(fittedMeta, META_SIZE) : 0;
  const titleMaxWidth = CONTENT_WIDTH - (metaWidth ? metaWidth + 16 : 0);
  let titleSize = TITLE_SIZE;
  while (titleSize > 12 && measureHelveticaBold(title, titleSize) > titleMaxWidth) titleSize -= 1;
  return {
    titleText: fitTextWith(measureHelveticaBold, title, titleSize, titleMaxWidth),
    titleSize,
    metaText: fittedMeta,
    metaWidth,
    baseline: PAGE_HEIGHT - PAGE_MARGIN - titleSize,
  };
}

export type RenderResult = { bytes: Uint8Array; pageCount: number; columnCount: 1 | 2 };

export async function renderSongPdf(song: Song, layout?: Layout): Promise<RenderResult> {
  const plan = layout ?? planLayout(song);
  const pdf = await PDFDocument.create();
  pdf.setTitle(song.title);
  if (song.artist) pdf.setAuthor(song.artist);
  pdf.setCreator('ChordPro till PDF');
  pdf.setProducer('ChordPro till PDF');

  const textFont = await pdf.embedFont(StandardFonts.Helvetica);
  const chordFont = await pdf.embedFont(StandardFonts.CourierBold);
  const titleFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  const metaFont = await pdf.embedFont(StandardFonts.Helvetica);
  const sectionFont = await pdf.embedFont(StandardFonts.HelveticaBold);

  const header = planHeader(song);

  const drawItem = (page: PDFPage, column: LayoutColumn, placed: PlacedItem) => {
    const { item, y } = placed;
    if (item.kind === 'section') {
      const label = fitText(sectionFont, normalizeChars(item.label).toLocaleUpperCase('sv-SE'), SECTION_LABEL_SIZE, column.width);
      page.drawText(label, { x: column.x, y: y - SECTION_LABEL_BASELINE, size: SECTION_LABEL_SIZE, font: sectionFont, color: BLACK });
      return;
    }
    if (item.kind !== 'line') return;
    let rowTop = y;
    for (const row of item.rows) {
      if (row.text) {
        page.drawText(row.text, { x: column.x, y: rowTop - row.textBaseline, size: TEXT_SIZE, font: textFont, color: BLACK });
      }
      for (const chord of row.chords) {
        const value = fitText(chordFont, chord.value, CHORD_SIZE, column.width);
        page.drawText(value, { x: column.x + chord.x, y: rowTop - row.chordBaseline, size: CHORD_SIZE, font: chordFont, color: BLACK });
      }
      rowTop -= row.height;
    }
  };

  for (const pageLayout of plan.pages) {
    const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);

    if (pageLayout.page === 1) {
      page.drawText(header.titleText, {
        x: PAGE_MARGIN,
        y: header.baseline,
        size: header.titleSize,
        font: titleFont,
        color: BLACK,
      });
      if (header.metaText) {
        page.drawText(header.metaText, {
          x: PAGE_WIDTH - PAGE_MARGIN - header.metaWidth,
          y: header.baseline,
          size: META_SIZE,
          font: metaFont,
          color: META_GREY,
        });
      }
    } else {
      const running = normalizeChars([song.title, song.artist].filter(Boolean).join(' · '));
      page.drawText(fitText(metaFont, running, RUNNING_SIZE, CONTENT_WIDTH), {
        x: PAGE_MARGIN,
        y: PAGE_HEIGHT - PAGE_MARGIN - RUNNING_BASELINE_OFFSET,
        size: RUNNING_SIZE,
        font: metaFont,
        color: BLACK,
      });
    }

    if (plan.pages.length > 1) {
      const label = `${pageLayout.page} / ${plan.pages.length}`;
      page.drawText(label, {
        x: (PAGE_WIDTH - metaFont.widthOfTextAtSize(label, PAGE_NUMBER_SIZE)) / 2,
        y: FOOTER_BASELINE,
        size: PAGE_NUMBER_SIZE,
        font: metaFont,
        color: BLACK,
      });
    }

    for (const column of pageLayout.columns) {
      for (const placed of column.items) drawItem(page, column, placed);
    }
  }

  const bytes = await pdf.save();
  return { bytes, pageCount: plan.pages.length, columnCount: plan.columnCount };
}

/* ------------------------------------------------------------------ */
/* Gemensamt gränssnitt för CLI och webb                               */
/* ------------------------------------------------------------------ */

export type CompileResult =
  | { ok: true; song: Song; layout: Layout; pdf: Uint8Array; pageCount: number; columnCount: 1 | 2 }
  | { ok: false; errors: ValidationError[] };

export async function compileChordPro(source: string): Promise<CompileResult> {
  const parsed = parseChordPro(source);
  if (!parsed.song) return { ok: false, errors: parsed.errors };
  const layout = planLayout(parsed.song);
  const rendered = await renderSongPdf(parsed.song, layout);
  return {
    ok: true,
    song: parsed.song,
    layout,
    pdf: rendered.bytes,
    pageCount: rendered.pageCount,
    columnCount: rendered.columnCount,
  };
}

export function pdfFileName(title: string): string {
  const clean = normalizeChars(title)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${clean || 'ackordblad'}.pdf`;
}
