import { describe, expect, it } from 'vitest';
import { isChord, normalizeChars, parseChordPro } from '../src/engine.js';

const SONG = `{title: Testlåt}
{artist: Någon}
{tempo: 96}

{comment: Vers}
[C]Hej på [G]dig, du [Am]gamla [F]vän
[Am]Här är [G]en till [C]rad

{start_of_chorus}
[F]Refräng [G]här
{end_of_chorus}
`;

describe('parseChordPro – giltig text', () => {
  it('läser titel, artist och BPM', () => {
    const { song, errors } = parseChordPro(SONG);
    expect(errors).toEqual([]);
    expect(song?.title).toBe('Testlåt');
    expect(song?.artist).toBe('Någon');
    expect(song?.bpm).toBe(96);
  });

  it('behåller sektioner och textrader i ordning', () => {
    const { song } = parseChordPro(SONG);
    const kinds = song!.blocks.map((block) => (block.kind === 'section' ? `section:${block.label}` : block.kind));
    expect(kinds).toEqual([
      'blank',
      'section:Vers',
      'line',
      'line',
      'blank',
      'section:Refräng',
      'line',
      'blank',
    ]);
  });

  it('placerar ackorden på rätt teckenposition', () => {
    const { song } = parseChordPro(SONG);
    const line = song!.blocks.find((block) => block.kind === 'line')!;
    expect(line.kind).toBe('line');
    if (line.kind !== 'line') return;
    expect(line.line.text).toBe('Hej på dig, du gamla vän');
    expect(line.line.chords).toEqual([
      { value: 'C', start: 0 },
      { value: 'G', start: 7 },
      { value: 'Am', start: 15 },
      { value: 'F', start: 21 },
    ]);
  });

  it('accepterar alias och sektionsmarkörer', () => {
    const { song, errors } = parseChordPro('{t: Alias}\n{a: Någon}\n{soc}\n[C]Rad\n{eoc}');
    expect(errors).toEqual([]);
    expect(song?.title).toBe('Alias');
    expect(song?.artist).toBe('Någon');
    expect(song?.blocks.map((block) => block.kind)).toEqual(['section', 'line']);
  });

  it('använder {st: ...} som artist när {artist: ...} saknas', () => {
    const { song, errors } = parseChordPro('{title: Creep}\n{st: Radiohead}\n[C]Rad');
    expect(errors).toEqual([]);
    expect(song?.artist).toBe('Radiohead');
  });

  it('låter {artist: ...} gå före {st: ...}', () => {
    const fromBoth = parseChordPro('{title: Creep}\n{st: Radiohead}\n{artist: Thom Yorke}\n[C]Rad');
    expect(fromBoth.song?.artist).toBe('Thom Yorke');
    const reversed = parseChordPro('{title: Creep}\n{artist: Thom Yorke}\n{st: Radiohead}\n[C]Rad');
    expect(reversed.song?.artist).toBe('Thom Yorke');
  });

  it('accepterar egna sektionstyper efter start_of_', () => {
    const { song, errors } = parseChordPro('{title: X}\n{start_of_outro}\n[C] [G]\n{end_of_outro}');
    expect(errors).toEqual([]);
    expect(song?.blocks.map((block) => (block.kind === 'section' ? block.label : block.kind))).toEqual([
      'Outro',
      'line',
    ]);
  });

  it('gör mellanslag av understreck i egna sektionsnamn', () => {
    const { song, errors } = parseChordPro('{title: X}\n{start_of_pre_chorus}\n[C]Rad\n{end_of_pre_chorus}');
    expect(errors).toEqual([]);
    expect(song?.blocks[0]).toEqual({ kind: 'section', label: 'Pre chorus' });
  });

  it('ignorerar kommentarsrader som börjar med #', () => {
    const { song, errors } = parseChordPro('{title: X}\n# en kommentar\n[C]Rad');
    expect(errors).toEqual([]);
    expect(song?.blocks).toHaveLength(1);
  });

  it('normaliserar typografiska tecken', () => {
    expect(normalizeChars('’–—“…”')).toBe('\'--"..."');
    expect(normalizeChars('Blå äng 🎵')).toBe('Blå äng ?');
  });
});

describe('parseChordPro – fel', () => {
  it('kräver titel', () => {
    const { song, errors } = parseChordPro('En rad utan titel');
    expect(song).toBeUndefined();
    expect(errors[0]).toEqual({ line: 1, message: 'Obligatoriskt direktiv saknas: {title: ...}.' });
  });

  it('rapporterar okänt direktiv med radnummer', () => {
    const { errors } = parseChordPro('{title: X}\n\n{foo: bar}\n[C]Rad');
    expect(errors).toContainEqual({ line: 3, message: 'Okänt direktiv "{foo}".' });
    expect(parseChordPro('{title: X}\n{start_of_}\n[C]Rad').errors).toContainEqual({ line: 2, message: 'Okänt direktiv "{start_of_}".' });
  });

  it('rapporterar ogiltiga ackord', () => {
    const { errors } = parseChordPro('{title: X}\n[H]Fel ackord\n[C]Rätt');
    expect(errors).toContainEqual({ line: 2, message: 'Ogiltigt ackord "H".' });
  });

  it('rapporterar ackord utan avslutande hakparentes', () => {
    const { errors } = parseChordPro('{title: X}\n[C Rad');
    expect(errors).toContainEqual({ line: 2, message: 'Ackord saknar avslutande ].' });
  });

  it('rapporterar ] utan föregående [', () => {
    const { errors } = parseChordPro('{title: X}\nRad]text');
    expect(errors).toContainEqual({ line: 2, message: 'Hittade ] utan föregående [.' });
  });

  it('rapporterar ofullständigt direktiv', () => {
    const { errors } = parseChordPro('{title: X\n[C]Rad');
    expect(errors).toContainEqual({ line: 1, message: 'Felaktigt eller ofullständigt direktiv.' });
  });

  it('validerar BPM', () => {
    expect(parseChordPro('{title: X}\n{tempo: 0}\n[C]Rad').errors).toContainEqual({
      line: 2,
      message: 'BPM måste vara ett heltal mellan 1 och 999.',
    });
    expect(parseChordPro('{title: X}\n{bpm: snabbt}\n[C]Rad').errors).toHaveLength(1);
  });

  it('tillåter inte tom titel eller tom artist', () => {
    expect(parseChordPro('{title: }\n[C]Rad').errors).toEqual([{ line: 1, message: 'Titeln får inte vara tom.' }]);
    expect(parseChordPro('{title: X}\n{artist: }\n[C]Rad').errors).toContainEqual({
      line: 2,
      message: 'Artistfältet får inte vara tomt.',
    });
  });

  it('rapporterar olika titlar', () => {
    const { errors } = parseChordPro('{title: A}\n{title: B}\n[C]Rad');
    expect(errors).toContainEqual({ line: 2, message: 'Flera olika titlar har angetts.' });
  });

  it('kontrollerar att sektioner stängs korrekt', () => {
    expect(parseChordPro('{title: X}\n{start_of_verse}\n[C]Rad\n{end_of_chorus}').errors).toContainEqual({
      line: 4,
      message: '{end_of_chorus} avslutar fel sektion; {start_of_verse} började på rad 2.',
    });
    expect(parseChordPro('{title: X}\n[C]Rad\n{end_of_verse}').errors).toContainEqual({
      line: 3,
      message: 'Avslutande {end_of_verse} saknar en inledande sektion.',
    });
  });

  it('matchar egna start_of_ och end_of_ mot varandra', () => {
    expect(parseChordPro('{title: X}\n{start_of_outro}\n[C]Rad\n{end_of_solo}').errors).toContainEqual({
      line: 4,
      message: '{end_of_solo} avslutar fel sektion; {start_of_outro} började på rad 2.',
    });
    expect(parseChordPro('{title: X}\n[C]Rad\n{end_of_outro}').errors).toContainEqual({
      line: 3,
      message: 'Avslutande {end_of_outro} saknar en inledande sektion.',
    });
  });

  it('kräver minst en textrad', () => {
    const { errors } = parseChordPro('{title: X}\n{artist: Y}');
    expect(errors).toContainEqual({ line: 1, message: 'Låten innehåller inga textrader.' });
  });

  it('tillåter inte flera låtar i samma fil', () => {
    const { errors } = parseChordPro('{title: X}\n[C]Rad\n{new_song}\n{title: Y}\n[C]Rad');
    expect(errors).toContainEqual({ line: 3, message: 'Flera låtar per fil stöds inte.' });
  });
});

describe('isChord', () => {
  it.each(['C', 'C#', 'Db', 'Am', 'Am7', 'Cmaj7', 'Cmaj9', 'Dm7b5', 'G7sus4', 'F#m7', 'Bb/D', 'Cadd9', 'Esus4', 'A7#9', 'C6', 'N.C.', '(C)', 'C+', 'C°7'])(
    'accepterar %s',
    (value) => expect(isChord(value)).toBe(true),
  );

  it.each(['H', 'Cxyz', '', 'C/', 'Am//G', 'c', 'C##'])('avvisar %s', (value) => expect(isChord(value)).toBe(false));
});
