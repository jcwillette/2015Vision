// A small go-between that lets the dashboard read match13 xP while an event is running.
//
// match13 needs a private key and does not answer web pages directly. This Worker runs on
// Cloudflare, keeps the key there (the secret MATCH13_KEY), asks match13, and passes the answer
// to the dashboard. The key never reaches the iPad or the repository.
//
// It answers two addresses, in the same shape as the files scripts/fetch-match13.mjs saves:
//   /index.json        the team's events this season
//   /<event key>.json  xP ratings, match predictions and projected ranks, e.g. /2026nhalt.json
//
// Settings (Cloudflare dashboard, Worker > Settings > Variables and Secrets):
//   MATCH13_KEY      secret, required: the match13 key
//   TEAM             optional, default 5687
//   ALLOWED_ORIGINS  optional, comma-separated: the web addresses allowed to read from this
//                    Worker. Default is the published dashboard.
//
// Each answer is kept for CACHE_SECONDS, so many refreshes cost match13 at most three requests
// per event per minute (per Cloudflare location).

const BASE = 'https://actions.match13.com';
const CACHE_SECONDS = 60;
const DEFAULT_ORIGINS = 'https://jcwillette.github.io';
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map((s) => s.trim()).filter(Boolean);
  const headers = { Vary: 'Origin' };
  if (allowed.includes(origin) || LOCAL.test(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

const json = (body, status, extra = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
});

async function m13(env, route) {
  const res = await fetch(BASE + route, { headers: { Authorization: `Bearer ${env.MATCH13_KEY}` } });
  if (!res.ok) {
    const err = new Error(`match13 answered HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}
const optional = (env, route) => m13(env, route).catch(() => null);

async function build(env, name) {
  const fetchedAt = new Date().toISOString();
  if (name === 'index') {
    const team = Number(env.TEAM) || 5687;
    const year = Number(env.SEASON) || new Date().getUTCFullYear();
    const mine = await m13(env, `/v1/teams/${team}/years/${year}/events?scope=all`);
    return { fetchedAt, events: (mine.events || []).map((e) => e.eventKey) };
  }
  // The team list is required; predictions and the simulation are extras that may be missing.
  const [teams, matches, sim] = await Promise.all([
    m13(env, `/v1/events/${name}/teams`),
    optional(env, `/v1/events/${name}/matches?scope=all`),
    optional(env, `/v1/events/${name}/sim`),
  ]);
  return { eventKey: name, fetchedAt, teams: teams.teams || [], matches: matches?.matches || [], sim };
}

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } });
    }
    if (request.method !== 'GET') return json({ error: 'Only GET is supported.' }, 405, cors);

    const url = new URL(request.url);
    const found = /^\/(index|\d{4}[a-z0-9_-]{1,30})\.json$/.exec(url.pathname);
    if (!found) return json({ error: 'Ask for /index.json or /<event key>.json, for example /2026nhalt.json.' }, 404, cors);
    if (!env.MATCH13_KEY) return json({ error: 'The MATCH13_KEY secret is not set on this Worker.' }, 500, cors);

    // One stored copy per address, shared by every device. The Origin header is left out of the
    // stored copy and added per request.
    const store = globalThis.caches?.default;
    const cacheKey = new Request(url.origin + url.pathname);
    let body = null;
    const hit = store ? await store.match(cacheKey) : null;
    if (hit) body = await hit.text();
    if (body == null) {
      try {
        body = JSON.stringify(await build(env, found[1]));
      } catch (e) {
        const status = e.status === 404 ? 404 : e.status === 429 ? 429 : 502;
        return json({ error: e.message }, status, cors);
      }
      if (store) {
        const keep = new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_SECONDS}` } });
        ctx.waitUntil(store.put(cacheKey, keep));
      }
    }
    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
    });
  },
};
