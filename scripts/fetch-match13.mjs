// Saves match13 data (xP ratings, match predictions, projected ranks) as plain files that the
// dashboard reads. match13 needs a private key and does not answer web pages directly, so this
// runs in the repository's scheduled job instead of on the iPad.
//
//   MATCH13_KEY=... node scripts/fetch-match13.mjs web/data/m13
//
// Events covered: every event the team in config.json attends this season, plus any event
// keys listed under "extraEvents" (for example "2026necmp").

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://actions.match13.com';
const outDir = process.argv[2] || 'web/data/m13';
const key = process.env.MATCH13_KEY;
const year = Number(process.env.SEASON) || new Date().getFullYear();
const config = JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8'));

await mkdir(outDir, { recursive: true });
if (!key) {
  console.log('No MATCH13_KEY secret is set. Skipping; the dashboard will show no xP.');
  await writeFile(path.join(outDir, 'index.json'), JSON.stringify({ fetchedAt: null, events: [] }));
  process.exit(0);
}

async function get(route) {
  const res = await fetch(BASE + route, { headers: { Authorization: `Bearer ${key}` } });
  if (res.status === 429) throw new Error('match13 rate limit reached');
  if (!res.ok) throw new Error(`${route}: HTTP ${res.status}`);
  return res.json();
}
const optional = (route) => get(route).catch((e) => { console.log(`  skipped ${e.message}`); return null; });

const keys = new Set((config.extraEvents || []).map((k) => String(k).toLowerCase()));
const mine = await optional(`/v1/teams/${config.team}/years/${year}/events?scope=all`);
for (const e of mine?.events || []) keys.add(e.eventKey);

const done = [];
for (const eventKey of keys) {
  if (!/^\d{4}[a-z0-9_-]+$/.test(eventKey)) { console.log(`Ignoring odd event key ${eventKey}`); continue; }
  console.log(eventKey);
  const teams = await optional(`/v1/events/${eventKey}/teams`);
  if (!teams) continue;
  const matches = await optional(`/v1/events/${eventKey}/matches?scope=all`);
  const sim = await optional(`/v1/events/${eventKey}/sim`);
  await writeFile(path.join(outDir, `${eventKey}.json`), JSON.stringify({
    eventKey, fetchedAt: new Date().toISOString(), teams: teams.teams || [], matches: matches?.matches || [], sim,
  }));
  done.push(eventKey);
}
await writeFile(path.join(outDir, 'index.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), events: done }));
console.log(`Saved ${done.length} event file(s) to ${outDir}`);
