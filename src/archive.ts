import { isSameOriginRequest } from '@freebuff/auth';
import { parseChordPro } from './parser.js';

/* ------------------------------------------------------------------ */
/* Modell                                                              */
/* ------------------------------------------------------------------ */

export type SongRecord = {
  id: string;
  title: string;
  artist: string;
  source: string;
  createdAt: string;
  updatedAt: string;
};

/** Listposter innehåller inte hela ChordPro-texten. */
export type SongSummary = Omit<SongRecord, 'source'>;

/** Minsta delmängd av Cloudflare D1 som arkivet använder. */
export type D1Result = { results?: unknown[]; meta?: { changes?: number } };

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown>;
}

export interface SongStore {
  list(userId: string): Promise<SongSummary[]>;
  all(userId: string): Promise<SongRecord[]>;
  get(userId: string, id: string): Promise<SongRecord | null>;
  put(userId: string, song: SongRecord): Promise<boolean>;
  remove(userId: string, id: string): Promise<boolean>;
}

export const MAX_SOURCE_LENGTH = 200_000;
export const SONG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toSummary(song: SongRecord): SongSummary {
  return {
    id: song.id,
    title: song.title,
    artist: song.artist,
    createdAt: song.createdAt,
    updatedAt: song.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* D1                                                                  */
/* ------------------------------------------------------------------ */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS songs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS songs_user_updated ON songs (user_id, updated_at DESC)',
];

let schemaReady: Promise<void> | undefined;

/** Skapar tabellen en gång per isolat. Anropas bara av API-rutterna. */
export function ensureSchema(db: D1Database): Promise<void> {
  schemaReady ??= db.batch(SCHEMA.map((sql) => db.prepare(sql))).then(
    () => undefined,
    (error: unknown) => {
      schemaReady = undefined;
      throw error;
    },
  );
  return schemaReady;
}

type Row = {
  id: string;
  title: string;
  artist: string;
  source?: string;
  created_at: string;
  updated_at: string;
};

function toRecord(row: Row): SongRecord {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    source: row.source ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function d1Store(db: D1Database): SongStore {
  return {
    async list(userId) {
      const { results } = await db
        .prepare(
          'SELECT id, title, artist, created_at, updated_at FROM songs WHERE user_id = ? ORDER BY updated_at DESC, title ASC',
        )
        .bind(userId)
        .all<Row>();
      return (results ?? []).map((row) => toSummary(toRecord(row)));
    },

    async all(userId) {
      const { results } = await db
        .prepare(
          'SELECT id, title, artist, source, created_at, updated_at FROM songs WHERE user_id = ? ORDER BY title ASC',
        )
        .bind(userId)
        .all<Row>();
      return (results ?? []).map(toRecord);
    },

    async get(userId, id) {
      const row = await db
        .prepare(
          'SELECT id, title, artist, source, created_at, updated_at FROM songs WHERE id = ? AND user_id = ?',
        )
        .bind(id, userId)
        .first<Row>();
      return row ? toRecord(row) : null;
    },

    async put(userId, song) {
      /* Upserten rör aldrig en rad som tillhör någon annan. */
      const result = await db
        .prepare(
          `INSERT INTO songs (id, user_id, title, artist, source, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             artist = excluded.artist,
             source = excluded.source,
             updated_at = excluded.updated_at
           WHERE songs.user_id = excluded.user_id`,
        )
        .bind(song.id, userId, song.title, song.artist, song.source, song.createdAt, song.updatedAt)
        .run();
      return (result.meta?.changes ?? 0) > 0;
    },

    async remove(userId, id) {
      const result = await db
        .prepare('DELETE FROM songs WHERE id = ? AND user_id = ?')
        .bind(id, userId)
        .run();
      return (result.meta?.changes ?? 0) > 0;
    },
  };
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'private, no-store',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function methodNotAllowed(allow: string): Response {
  return new Response(JSON.stringify({ error: 'Metoden stöds inte.' }), {
    status: 405,
    headers: { ...JSON_HEADERS, allow },
  });
}

function sameOriginError(): Response {
  return json({ error: 'Förfrågan måste komma från sajten.' }, 403);
}

export type ArchiveOptions = {
  /** Den inloggade användaren, eller null. */
  user: { sub: string } | null;
  store: SongStore;
  /** Sajtens kanoniska origin, för same-origin-kontrollen. */
  origin: string;
};

/**
 * Hanterar `/api/*`. Returnerar null för alla andra sökvägar så att
 * anroparen kan skicka vidare till de statiska filerna.
 */
export async function handleArchive(
  request: Request,
  { user, store, origin }: ArchiveOptions,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return null;
  if (!user) return json({ error: 'Logga in med Freebuff för att använda arkivet.' }, 401);

  if (url.pathname === '/api/songs') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    return json({ songs: await store.list(user.sub) });
  }

  if (url.pathname === '/api/export') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const songs = await store.all(user.sub);
    return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), songs }, null, 2), {
      headers: {
        ...JSON_HEADERS,
        'content-disposition': 'attachment; filename="chordpro-arkiv.json"',
      },
    });
  }

  const match = /^\/api\/songs\/([^/]+)$/.exec(url.pathname);
  if (!match) return json({ error: 'Rutinen finns inte.' }, 404);

  const id = match[1]!;
  if (!SONG_ID.test(id)) return json({ error: 'Ogiltigt låtid.' }, 400);

  if (request.method === 'GET') {
    const song = await store.get(user.sub, id);
    return song ? json({ song }) : json({ error: 'Låten finns inte i ditt arkiv.' }, 404);
  }

  if (request.method === 'PUT') {
    if (!isSameOriginRequest(request, origin)) return sameOriginError();

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Ogiltig JSON.' }, 400);
    }

    const raw = typeof body === 'object' && body !== null ? (body as { source?: unknown }).source : undefined;
    if (typeof raw !== 'string' || !raw.trim()) return json({ error: 'Texten är tom.' }, 400);
    if (raw.length > MAX_SOURCE_LENGTH) {
      return json({ error: `Texten är för lång (max ${MAX_SOURCE_LENGTH} tecken).` }, 413);
    }

    const parsed = parseChordPro(raw);
    if (!parsed.song) return json({ error: 'ChordPro-texten är ogiltig.', errors: parsed.errors }, 400);

    const existing = await store.get(user.sub, id);
    const now = new Date().toISOString();
    const song: SongRecord = {
      id,
      title: parsed.song.title,
      artist: parsed.song.artist ?? '',
      source: raw,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    if (!(await store.put(user.sub, song))) return json({ error: 'Låten kunde inte sparas.' }, 409);
    return json({ song: toSummary(song) }, existing ? 200 : 201);
  }

  if (request.method === 'DELETE') {
    if (!isSameOriginRequest(request, origin)) return sameOriginError();
    if (!(await store.remove(user.sub, id))) return json({ error: 'Låten finns inte i ditt arkiv.' }, 404);
    return new Response(null, { status: 204, headers: { 'cache-control': 'private, no-store' } });
  }

  return methodNotAllowed('GET, PUT, DELETE');
}
