// Parser för ChordPro: direktiv, sektioner, ackord och textrader.
// Används av webbläsaren och av Workers-API:t vid servervalidering.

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
