import { createFreebuffAuth, type FreebuffAuth } from '@freebuff/auth';
import { d1Store, ensureSchema, handleArchive, type D1Database } from './archive.js';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DB: D1Database;
  FREEBUFF_CLIENT_ID: string;
  FREEBUFF_ISSUER?: string;
  APP_ORIGIN: string;
}

type App = (request: Request, env: Env) => Promise<Response>;

let auth: FreebuffAuth | undefined;
let app: App | undefined;

/** Utvecklingsklienten får bara användas mot loopback. */
function isLoopback(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

function createApp(env: Env): App {
  /* En instans per isolat cachar discovery och signeringsnycklar. */
  auth ??= createFreebuffAuth({
    clientId: env.FREEBUFF_CLIENT_ID,
    issuer: env.FREEBUFF_ISSUER,
    baseUrl: env.APP_ORIGIN,
    allowInsecureLocalhost: isLoopback(env.APP_ORIGIN),
  });

  const signedIn = auth;
  app ??= signedIn.wrap(async (request: Request, environment: Env) => {
    const { pathname } = new URL(request.url);

    if (pathname.startsWith('/api/')) {
      const user = await signedIn.getUser(request);
      if (user) await ensureSchema(environment.DB);
      const response = await handleArchive(request, {
        user,
        store: d1Store(environment.DB),
        origin: environment.APP_ORIGIN,
      });
      return response ?? new Response('Not found', { status: 404 });
    }

    return environment.ASSETS.fetch(request);
  });

  return app;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return createApp(env)(request, env);
  },
};
