import { describe, expect, it } from 'vitest';
import {
  MAX_SOURCE_LENGTH,
  handleArchive,
  toSummary,
  type SongRecord,
  type SongStore,
  type SongSummary,
} from '../src/archive.js';

const ORIGIN = 'http://localhost:8787';
const SONG_A = '11111111-1111-4111-8111-111111111111';
const SONG_B = '22222222-2222-4222-8222-222222222222';
const VALID = '{title: Visa vid midsommartid}\n{artist: Trad.}\n\n{comment: Vers}\n[G]Nu är det [D]sommar\n';
const VALID_TWO = '{title: Sjömansvisa}\n{st: Evert Taube}\n\n[Am]På [E]däck\n';
const INVALID = '{artist: Ingen titel}\n\n[C]Text\n';

class MemoryStore implements SongStore {
  private rows = new Map<string, { userId: string; song: SongRecord }>();

  async list(userId: string): Promise<SongSummary[]> {
    return this.rowsOf(userId)
      .map((song) => toSummary(song))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title));
  }

  async all(userId: string): Promise<SongRecord[]> {
    return this.rowsOf(userId).sort((a, b) => a.title.localeCompare(b.title));
  }

  async get(userId: string, id: string): Promise<SongRecord | null> {
    const row = this.rows.get(id);
    return row && row.userId === userId ? { ...row.song } : null;
  }

  async put(userId: string, song: SongRecord): Promise<boolean> {
    const existing = this.rows.get(song.id);
    if (existing && existing.userId !== userId) return false;
    this.rows.set(song.id, { userId, song: { ...song } });
    return true;
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row || row.userId !== userId) return false;
    this.rows.delete(id);
    return true;
  }

  private rowsOf(userId: string): SongRecord[] {
    return [...this.rows.values()].filter((row) => row.userId === userId).map((row) => ({ ...row.song }));
  }
}

type Options = { user?: { sub: string } | null; store?: MemoryStore; origin?: string };

function call(path: string, init: RequestInit = {}, options: Options = {}): Promise<Response | null> {
  return handleArchive(new Request(`${ORIGIN}${path}`, init), {
    user: options.user === undefined ? { sub: 'user-a' } : options.user,
    store: options.store ?? new MemoryStore(),
    origin: options.origin ?? ORIGIN,
  });
}

function put(id: string, source: string, options: Options = {}): Promise<Response | null> {
  return call(
    `/api/songs/${id}`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ source }),
    },
    options,
  );
}

async function body(response: Response): Promise<any> {
  return JSON.parse(await response.text());
}

describe('arkivets API', () => {
  it('svarar 401 utan inloggning', async () => {
    const store = new MemoryStore();
    for (const path of ['/api/songs', `/api/songs/${SONG_A}`, '/api/export']) {
      const response = (await call(path, {}, { store, user: null }))!;
      expect(response.status).toBe(401);
    }
    const create = (await put(SONG_A, VALID, { store, user: null }))!;
    expect(create.status).toBe(401);
  });

  it('lämnar andra sökvägar till de statiska filerna', async () => {
    expect(await call('/index.html')).toBeNull();
    expect(await call('/api')).toBeNull();
  });

  it('avvisar ändringar från en främmande origin', async () => {
    const store = new MemoryStore();
    const response = (await call(
      `/api/songs/${SONG_A}`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json', origin: 'https://annan.example' },
        body: JSON.stringify({ source: VALID }),
      },
      { store },
    ))!;
    expect(response.status).toBe(403);
    expect(await store.list('user-a')).toEqual([]);
  });

  it('sparar en giltig låt och hämtar den igen', async () => {
    const store = new MemoryStore();
    const created = (await put(SONG_A, VALID, { store }))!;
    expect(created.status).toBe(201);
    expect((await body(created)).song).toMatchObject({ id: SONG_A, title: 'Visa vid midsommartid', artist: 'Trad.' });

    const list = (await call('/api/songs', {}, { store }))!;
    const songs = (await body(list)).songs as SongSummary[];
    expect(songs).toHaveLength(1);
    expect(songs[0]).toMatchObject({ id: SONG_A, title: 'Visa vid midsommartid' });
    expect((songs[0] as Record<string, unknown>).source).toBeUndefined();

    const one = (await call(`/api/songs/${SONG_A}`, {}, { store }))!;
    expect((await body(one)).song.source).toBe(VALID);
  });

  it('uppdaterar en sparad låt utan att byta skapad-tid', async () => {
    const store = new MemoryStore();
    const first = (await body((await put(SONG_A, VALID, { store }))!)).song as SongSummary;
    const updated = (await put(SONG_A, VALID_TWO, { store }))!;
    expect(updated.status).toBe(200);
    const song = (await body(updated)).song as SongSummary;
    expect(song.title).toBe('Sjömansvisa');
    expect(song.createdAt).toBe(first.createdAt);
    expect(await store.list('user-a')).toHaveLength(1);
  });

  it('avvisar ogiltig ChordPro och tom text', async () => {
    const store = new MemoryStore();
    const invalid = (await put(SONG_A, INVALID, { store }))!;
    expect(invalid.status).toBe(400);
    expect((await body(invalid)).errors.length).toBeGreaterThan(0);

    const empty = (await put(SONG_A, '   ', { store }))!;
    expect(empty.status).toBe(400);

    const tooLong = (await put(SONG_A, VALID + 'x'.repeat(MAX_SOURCE_LENGTH), { store }))!;
    expect(tooLong.status).toBe(413);

    expect(await store.list('user-a')).toEqual([]);
  });

  it('avvisar ogiltiga id:n och okända rutter', async () => {
    expect((await call('/api/songs/inte-ett-id', {}, {}))!.status).toBe(400);
    expect((await call('/api/okand', {}, {}))!.status).toBe(404);
  });

  it('håller två konton åtskilda', async () => {
    const store = new MemoryStore();
    await put(SONG_A, VALID, { store });
    await put(SONG_B, VALID_TWO, { store, user: { sub: 'user-b' } });

    const listA = (await body((await call('/api/songs', {}, { store }))!)).songs as SongSummary[];
    expect(listA.map((song) => song.id)).toEqual([SONG_A]);

    expect((await call(`/api/songs/${SONG_B}`, {}, { store }))!.status).toBe(404);
    expect((await call(`/api/songs/${SONG_B}`, { method: 'DELETE', headers: { origin: ORIGIN } }, { store }))!.status).toBe(404);
    expect(await store.get('user-b', SONG_B)).not.toBeNull();
  });

  it('raderar bara den egna låten', async () => {
    const store = new MemoryStore();
    await put(SONG_A, VALID, { store });
    const removed = (await call(`/api/songs/${SONG_A}`, { method: 'DELETE', headers: { origin: ORIGIN } }, { store }))!;
    expect(removed.status).toBe(204);
    expect((await call('/api/songs', {}, { store }))!.status).toBe(200);
    expect(await store.list('user-a')).toEqual([]);
    const again = (await call(`/api/songs/${SONG_A}`, { method: 'DELETE', headers: { origin: ORIGIN } }, { store }))!;
    expect(again.status).toBe(404);
  });

  it('exporterar alla egna låtar som JSON', async () => {
    const store = new MemoryStore();
    await put(SONG_A, VALID, { store });
    await put(SONG_B, VALID_TWO, { store, user: { sub: 'user-b' } });

    const response = (await call('/api/export', {}, { store }))!;
    expect(response.headers.get('content-disposition')).toContain('chordpro-arkiv.json');
    const data = await body(response);
    expect(data.songs).toHaveLength(1);
    expect(data.songs[0]).toMatchObject({ id: SONG_A, source: VALID });
  });

  it('sätter private, no-store på personliga svar', async () => {
    const response = (await call('/api/songs', {}, {}))!;
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
});
