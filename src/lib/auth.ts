// Must stay the first import: wraps fetch before Better Auth loads
import './github-user-agent';
import { betterAuth } from 'better-auth';
import type { Env } from './env';
import { authOptions } from './auth-options';

const REQUIRED = ['SITE_URL', 'BETTER_AUTH_SECRET', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'] as const;

type Auth = ReturnType<typeof buildAuth>;

// Better Auth is costly to build (production CPU was 7–75 ms per auth
// request when rebuilt each time), so one instance is kept per isolate,
// keyed on configuration rather than on the env object's identity, so reuse
// doesn't depend on the runtime handing over the same object each time.
let cached: { key: string; auth: Auth } | null = null;

// Cloudflare can reuse an isolate after a bindings-only deploy, so the cached
// instance must not hold on to the D1 binding it was built with. It reaches
// D1 only through `db`, which forwards to the binding of the latest request.
// Better Auth recognises D1 by its prepare/batch/exec methods.
let currentDB: D1Database | null = null;
const live = (): D1Database => {
  if (!currentDB) throw new Error('Auth is not configured: missing D1 binding DB');
  return currentDB;
};
const db = {
  prepare: (query: string) => live().prepare(query),
  batch: (statements: D1PreparedStatement[]) => live().batch(statements),
  exec: (query: string) => live().exec(query),
} as unknown as D1Database;

export function createAuth(env: Env): Auth {
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length) throw new Error(`Auth is not configured: missing ${missing.join(', ')}`);
  if (!env.DB) throw new Error('Auth is not configured: missing D1 binding DB');
  currentDB = env.DB;

  const key = [env.SITE_URL, env.BETTER_AUTH_SECRET, env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET].join('\u0000');
  if (cached?.key !== key) cached = { key, auth: buildAuth(env) };
  return cached.auth;
}

/** `database: db` uses Better Auth's native D1 support. */
function buildAuth(env: Env) {
  return betterAuth({
    ...authOptions({
      baseURL: env.SITE_URL,
      secret: env.BETTER_AUTH_SECRET,
      githubClientId: env.GITHUB_CLIENT_ID,
      githubClientSecret: env.GITHUB_CLIENT_SECRET,
      // Tombstones let any restore re-apply deletions (docs/operations/restore.md)
      recordDeletion: async (userId) => {
        await db.prepare('INSERT OR IGNORE INTO account_deletions (user_id, deleted_at) VALUES (?, ?)')
          .bind(userId, Date.now())
          .run();
      },
    }),
    database: db,
  });
}
