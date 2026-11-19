/**
 * Workers' fetch sends no User-Agent by default. Better Auth sets one for
 * api.github.com calls but not for the OAuth token exchange
 * (github.com/login/oauth/access_token), and GitHub asks every client to
 * identify itself. This makes sure the exchange does.
 *
 * It is not a proven fix for the 2026-11-12 sign-in failures (invalid_code
 * after GitHub answered 429 "Access to this site has been restricted"): that
 * was GitHub throttling, most likely from repeated sign-in testing or
 * Cloudflare's shared egress IPs, and the exact trigger is unknown.
 *
 * Imported first by src/lib/auth.ts so the wrapper is in place before
 * Better Auth captures fetch. Only GitHub hosts are touched, and an
 * existing User-Agent is never overwritten.
 */
export const USER_AGENT = 'cssdaily.dev (+https://cssdaily.dev)';
const GITHUB_HOSTS = new Set(['github.com', 'api.github.com']);

export function withGitHubUserAgent(baseFetch: typeof fetch): typeof fetch {
  return (input, init) => {
    const request = new Request(input as RequestInfo, init);
    if (!GITHUB_HOSTS.has(new URL(request.url).hostname) || request.headers.has('user-agent')) {
      return baseFetch(request);
    }
    const headers = new Headers(request.headers);
    headers.set('user-agent', USER_AGENT);
    return baseFetch(new Request(request, { headers }));
  };
}

const marker = Symbol.for('cssdaily.githubUserAgent');
const g = globalThis as typeof globalThis & { [marker]?: true };
if (!g[marker]) {
  globalThis.fetch = withGitHubUserAgent(globalThis.fetch.bind(globalThis));
  g[marker] = true;
}
