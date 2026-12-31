// Data sources. Everything is turned into one plain shape (see loadEvent) so the screens
// never care where a number came from.
//
//   FIRST Events API   schedule, results, rankings, alliances, team list (needs a username + token)
//   Statbotics         EPA ratings and match predictions; also a stand-in for schedule and results
//                      when no FIRST credentials are saved. Read from chondl's mirror, since the
//                      original site (api.statbotics.io) has been failing since mid 2026.
//   match13            xP ratings, predictions and projected ranks. Read live through the
//                      Cloudflare Worker in worker/ when its address is built in; otherwise, or
//                      when the Worker cannot be reached, from the file the repository's scheduled
//                      job writes to data/m13/<event key>.json

import { mean, pick, parseTime, teamNum, phi, hhmm, shortDate } from './util.js';
import * as config from './config.js';

const FIRST_BASE = 'https://frc-api.firstinspires.org/v3.0';
// chondl's Statbotics mirror: same routes as the original, no key. Its guide
// (https://statbotics.popcornpenguins.com/docs/api) allows 4 requests in progress per client and
// asks apps to fetch a whole event at once, which loadStatbotics does.
const SB_BASE = 'https://api-statbotics.popcornpenguins.com/v3';

async function getJson(url, headers = {}, timeoutMs = 15000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctl.signal, cache: 'no-store' });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const firstHeaders = (cred) => ({
  Authorization: `Basic ${btoa(`${cred.user}:${cred.token}`)}`,
  Accept: 'application/json',
});
const firstGet = (cred, season, path) => getJson(`${FIRST_BASE}/${season}/${path}`, firstHeaders(cred));
const sbGet = (path) => getJson(`${SB_BASE}/${path}`);

// match13 data: the live Worker first, then the scheduled job's file. `name` is "index" or an
// event key. The answer says which one it came from so the screen can show it.
const M13_LIVE = String(config.BUILT_IN_MATCH13_URL || '').trim().replace(/\/+$/, '');
async function m13Get(name) {
  if (M13_LIVE) {
    try {
      return { ...(await getJson(`${M13_LIVE}/${name}.json`, {}, 8000)), live: true };
    } catch { /* fall through to the saved file */ }
  }
  return { ...(await getJson(`./data/m13/${name}.json`)), live: false };
}

export const hasCred = (cred) => Boolean(cred && cred.user && cred.token);

// The Blue Alliance style key that Statbotics and match13 use, e.g. 2026nhalt.
// Assumption: it is the season followed by the FIRST event code in lower case. That holds for
// most events; where it does not, ratings for that event will be missing.
export const eventKey = (season, code) => `${season}${String(code).toLowerCase()}`;

// ---------------------------------------------------------------- event list
export async function listEvents(season, team, cred) {
  if (hasCred(cred)) {
    const data = await firstGet(cred, season, `events?teamNumber=${team}`);
    return (pick(data, 'Events') || []).map((e) => ({
      code: e.code,
      key: eventKey(season, e.code),
      name: e.name,
      start: parseTime(e.dateStart),
      end: parseTime(e.dateEnd),
      place: [e.city, e.stateprov].filter(Boolean).join(', '),
      source: 'FIRST',
    })).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  }
  let rows;
  try {
    rows = await sbGet(`team_events?team=${team}&year=${season}&limit=100`);
  } catch {
    // Statbotics is down: use the list of events the match13 job saved. It has keys only.
    const idx = await m13Get('index');
    return (idx.events || []).filter((k) => String(k).startsWith(String(season))).map((k) => ({
      code: String(k).replace(/^\d{4}/, '').toUpperCase(), key: k, name: String(k).replace(/^\d{4}/, '').toUpperCase(),
      start: null, end: null, place: '', source: 'match13',
    }));
  }
  return rows.map((r) => ({
    code: String(r.event).replace(/^\d{4}/, '').toUpperCase(),
    key: r.event,
    name: r.event_name || r.event,
    start: parseTime(r.time),
    end: null,
    place: '',
    source: 'Statbotics',
  })).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
}

// The event to show when none has been chosen: one that is on now, else the next one,
// else the most recent one.
export function chooseEvent(events, now = Date.now()) {
  if (!events.length) return null;
  const DAY = 86400000;
  const live = events.find((e) => e.start != null && now >= e.start - DAY && now <= (e.end ?? e.start) + 2 * DAY);
  if (live) return live;
  const next = events.find((e) => e.start != null && e.start > now);
  if (next) return next;
  return events[events.length - 1];
}

// ---------------------------------------------------------------- FIRST
function firstMatch(m, level) {
  const side = (color) => (m.teams || [])
    .filter((t) => String(t.station || '').toLowerCase().startsWith(color))
    .sort((a, b) => String(a.station).localeCompare(String(b.station)))
    .map((t) => ({ n: t.teamNumber, sur: Boolean(t.surrogate), dq: Boolean(t.dq) }));
  const n = m.matchNumber;
  let label = `Qual ${n}`;
  let short = `Q${n}`;
  let keyTail = `qm${n}`;
  if (level === 'po') {
    const isFinal = /final/i.test(m.description || '') && !/semi/i.test(m.description || '');
    const f = n > 13 ? n - 13 : n;
    label = isFinal ? `Final ${f}` : `Playoff ${n}`;
    short = isFinal ? `F${f}` : `M${n}`;
    keyTail = isFinal ? `f1m${f}` : `sf${n}m1`;
  }
  const played = m.scoreRedFinal != null && m.scoreBlueFinal != null;
  return {
    id: short, level, n, label, keyTail,
    time: parseTime(m.startTime),
    actual: parseTime(m.actualStartTime),
    red: side('red'), blue: side('blue'),
    rs: played ? m.scoreRedFinal : null,
    bs: played ? m.scoreBlueFinal : null,
    pred: null, rp: null,
  };
}

// Ranking points from FIRST's score details. Each alliance's entry carries its RP total and a
// true/false field per bonus RP whose name ends in "Achieved" (the names change every season).
// The most an alliance can earn is 3 for the win plus one per bonus.
function firstRp(score) {
  const out = { red: null, blue: null, max: null, redBonus: [], blueBonus: [] };
  for (const a of score.alliances || []) {
    const color = String(a.alliance || '').toLowerCase();
    if (color !== 'red' && color !== 'blue' || a.rp == null) continue;
    const bonus = Object.keys(a).filter((k) => /Achieved$/.test(k) && typeof a[k] === 'boolean');
    out[color] = a.rp;
    out.max = 3 + bonus.length;
    out[`${color}Bonus`] = bonus.filter((k) => a[k])
      .map((k) => k.replace(/Achieved$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
  }
  return out.red == null || out.blue == null ? null : out;
}

async function loadFirst(cred, season, code) {
  const out = { teams: [], matches: [], rankings: [], alliances: [], notes: [] };
  let unreachable = 0;
  const opt = async (label, fn) => {
    try { return await fn(); } catch (e) {
      // FIRST answers 404 or 500 for things that are not posted yet; that is not a failure.
      if (e.status === 401) throw e;
      if (e.status == null) unreachable += 1; // no answer at all: the network, not FIRST
      out.notes.push(`${label}: not available (${e.message})`);
      return null;
    }
  };
  const [teams, qual, playoff, ranks, alliances, scores] = await Promise.all([
    opt('Team list', async () => {
      const all = [];
      let page = 1; let total = 1;
      do {
        const d = await firstGet(cred, season, `teams?eventCode=${code}&page=${page}`);
        all.push(...(pick(d, 'teams') || []));
        total = pick(d, 'pageTotal') || 1;
        page += 1;
      } while (page <= total && page < 10);
      return all;
    }),
    opt('Qualification schedule', () => firstGet(cred, season, `schedule/${code}/Qualification/hybrid`)),
    opt('Playoff schedule', () => firstGet(cred, season, `schedule/${code}/Playoff/hybrid`)),
    opt('Rankings', () => firstGet(cred, season, `rankings/${code}`)),
    opt('Alliances', () => firstGet(cred, season, `alliances/${code}`)),
    opt('Score details', () => firstGet(cred, season, `scores/${code}/Qualification`)),
  ]);
  if (unreachable === 6) throw new Error('no connection');
  out.teams = (teams || []).map((t) => ({ n: t.teamNumber, name: t.nameShort || `Team ${t.teamNumber}` }));
  out.matches = [
    ...(pick(qual, 'Schedule') || []).map((m) => firstMatch(m, 'qm')),
    // FIRST lists "if needed" playoff matches (such as the final tiebreaker) that may never be
    // played. They have no start time, so they are left out until they get one or a score.
    ...(pick(playoff, 'Schedule') || []).filter((m) => m.startTime || m.scoreRedFinal != null).map((m) => firstMatch(m, 'po')),
  ];
  const rpByMatch = Object.fromEntries((pick(scores, 'MatchScores') || []).map((sc) => [sc.matchNumber, firstRp(sc)]));
  out.matches.forEach((m) => { if (m.level === 'qm' && m.rs != null) m.rp = rpByMatch[m.n] || null; });
  out.rankings = (pick(ranks, 'Rankings') || []).map((r) => ({
    n: r.teamNumber, rank: r.rank, rs: r.sortOrder1, w: r.wins, l: r.losses, t: r.ties, played: r.matchesPlayed,
  }));
  out.alliances = (pick(alliances, 'Alliances') || []).map((a) => ({
    n: a.number,
    teams: [a.captain, a.round1, a.round2, a.round3, a.backup].filter((x) => x != null && x !== 0),
  }));
  return out;
}

// ---------------------------------------------------------------- Statbotics
function sbMatch(m) {
  const side = (color) => {
    const a = (m.alliances || {})[color] || {};
    const sur = new Set((a.surrogate_team_keys || []).map(teamNum));
    const dq = new Set((a.dq_team_keys || []).map(teamNum));
    return (a.team_keys || []).map(teamNum).map((n) => ({ n, sur: sur.has(n), dq: dq.has(n) }));
  };
  const level = m.comp_level === 'qm' ? 'qm' : 'po';
  const isFinal = m.comp_level === 'f';
  const n = level === 'qm' ? m.match_number : (isFinal ? m.match_number : m.set_number);
  const res = m.result || {};
  const played = res.red_score != null && res.blue_score != null && m.status !== 'Upcoming';
  const p = m.pred || {};
  return {
    id: level === 'qm' ? `Q${n}` : (isFinal ? `F${n}` : `M${n}`),
    level, n: isFinal ? 13 + n : n,
    label: level === 'qm' ? `Qual ${n}` : (isFinal ? `Final ${n}` : `Playoff ${n}`),
    keyTail: String(m.key || '').split('_')[1] || '',
    time: parseTime(m.time) ?? parseTime(m.predicted_time),
    actual: null,
    red: side('red'), blue: side('blue'),
    rs: played ? res.red_score : null,
    bs: played ? res.blue_score : null,
    pred: p.red_win_prob != null
      ? { pRed: p.red_win_prob, red: p.red_score ?? null, blue: p.blue_score ?? null, src: 'Statbotics' } : null,
    rp: null,
  };
}

function sbTeam(te) {
  const epa = te.epa || {};
  const b = epa.breakdown || {};
  const q = (te.record || {}).qual || {};
  return {
    n: te.team,
    name: te.team_name || te.name || null,
    epa: mean(epa.total_points) ?? mean(b.total_points),
    epaAuto: mean(b.auto_points),
    epaTele: mean(b.teleop_points),
    epaEnd: mean(b.endgame_points),
    rank: q.rank ?? null,
    rs: q.rps_per_match ?? null,
    w: q.wins ?? null, l: q.losses ?? null, t: q.ties ?? null,
    played: q.count ?? null,
  };
}

async function loadStatbotics(key, season, teamNumbers) {
  const [teamRows, matchRows] = await Promise.all([
    sbGet(`team_events?event=${key}&limit=200`),
    sbGet(`matches?event=${key}&limit=1000`).catch(() => []),
  ]);
  let teams = (teamRows || []).map(sbTeam);
  let seasonOnly = false;
  // No ratings for this event (the mirror rates offseason events from 2025 on, older ones are
  // unrated). Fall back to each team's season rating, 3 requests at a time to stay under the
  // mirror's limit of 4 in progress.
  if (!teams.length && teamNumbers.length) {
    seasonOnly = true;
    const queue = [...teamNumbers];
    const found = [];
    const worker = async () => {
      while (queue.length) {
        const n = queue.shift();
        try {
          const ty = await sbGet(`team_year/${n}/${season}`);
          const t = sbTeam(ty);
          found.push({ n, name: t.name, epa: t.epa, epaAuto: t.epaAuto, epaTele: t.epaTele, epaEnd: t.epaEnd });
        } catch { /* unrated team */ }
      }
    };
    await Promise.all(Array.from({ length: 3 }, worker));
    teams = found;
  }
  const order = { qm: 0, po: 1 };
  const matches = (matchRows || []).map(sbMatch).sort((a, b) => order[a.level] - order[b.level] || a.n - b.n);
  return { teams, matches, seasonOnly };
}

// ---------------------------------------------------------------- match13 snapshot
async function loadMatch13(key) {
  const d = await m13Get(key);
  const teams = (pick(d.teams, 'teams') || d.teams || []).map((t) => ({
    n: t.teamNumber,
    xp: t.xpEnd ?? t.xpStart ?? t.xp ?? null,
    xpStart: t.xpStart ?? null,
    xAuto: t.xAuto ?? null, xTele: t.xTele ?? null, xEnd: t.xEnd ?? null,
    xRp: [t.xRp1, t.xRp2, t.xRp3].map((v) => (v == null ? null : v)),
    epa: t.epa ?? null,
  }));
  const preds = {};
  const matches = [];
  for (const m of (pick(d.matches, 'matches') || d.matches || [])) {
    const p = m.pred;
    const tail = String(m.key).split('_')[1] || '';
    const parts = /^(qm|sf|f)(\d+)(?:m(\d+))?$/.exec(tail);
    if (parts && m.teams && !m.bye) {
      // Enough to rebuild who plays whom when no other source has the schedule. No times or scores.
      const [, lvl, a, b] = parts;
      const side = (color) => Object.entries(m.teams).filter(([, v]) => v.alliance === color)
        .sort((x, y) => (x[1].position ?? 0) - (y[1].position ?? 0)).map(([n]) => ({ n: Number(n), sur: false, dq: false }));
      const n = lvl === 'qm' ? Number(a) : lvl === 'sf' ? Number(a) : Number(b ?? a);
      matches.push({
        id: lvl === 'qm' ? `Q${n}` : lvl === 'sf' ? `M${n}` : `F${n}`,
        level: lvl === 'qm' ? 'qm' : 'po', n: lvl === 'f' ? 13 + n : n,
        label: lvl === 'qm' ? `Qual ${n}` : lvl === 'sf' ? `Playoff ${n}` : `Final ${n}`,
        keyTail: tail, time: null, actual: null, red: side('red'), blue: side('blue'), rs: null, bs: null, pred: null, rp: null,
      });
    }
    if (!p || p.winProb == null) continue;
    // Assumption: match13's winProb is the red alliance's chance to win.
    preds[String(m.key).split('_')[1]] = { pRed: p.winProb, red: p.redScore ?? null, blue: p.blueScore ?? null, src: 'match13' };
  }
  const sim = {};
  for (const t of ((d.sim && d.sim.teams) || [])) sim[t.teamNumber] = { rank: t.meanRank, rps: t.meanRps };
  const order = { qm: 0, po: 1 };
  matches.sort((x, y) => order[x.level] - order[y.level] || x.n - y.n);
  return { teams, preds, sim, matches, fetchedAt: parseTime(d.fetchedAt), live: d.live };
}

// ---------------------------------------------------------------- everything for one event
// Returns:
//   teams     { [number]: { n, name, rank, rs, w, l, t, played, epa, epaAuto, epaTele, epaEnd,
//                           xp, xAuto, xTele, xEnd, xRp[], projRank } }
//   matches   [{ id, level, n, label, time, actual, red[], blue[], rs, bs, pred }]
//   alliances [{ n, teams[] }]
//   sources   { results, epa, xp }   which source supplied each part ('' when none)
//   notes     [string]               things that could not be loaded
export async function loadEvent({ season, code, cred }) {
  const key = eventKey(season, code);
  const notes = [];
  const sources = { results: '', epa: '', xp: '' };
  const teams = {};
  const team = (n) => (teams[n] ||= { n, name: `Team ${n}` });
  let matches = [];
  let alliances = [];
  let authFailed = false;

  let first = null;
  if (hasCred(cred)) {
    try {
      first = await loadFirst(cred, season, code);
      notes.push(...first.notes);
    } catch (e) {
      authFailed = e.status === 401;
      notes.push(authFailed
        ? 'FIRST did not accept the username and token. Check them in Settings.'
        : `FIRST Events API could not be reached (${e.message}).`);
    }
  }
  if (first) {
    sources.results = 'FIRST';
    first.teams.forEach((t) => { team(t.n).name = t.name; });
    first.rankings.forEach((r) => Object.assign(team(r.n), r));
    matches = first.matches;
    alliances = first.alliances;
    matches.forEach((m) => [...m.red, ...m.blue].forEach((t) => team(t.n)));
  }

  const [sb, m13] = await Promise.all([
    loadStatbotics(key, season, Object.keys(teams).map(Number)).catch((e) => {
      notes.push(`Statbotics could not be reached (${e.message}). EPA comes from match13's copy where it has one.`);
      return null;
    }),
    loadMatch13(key).catch(() => null),
  ]);

  if (sb) {
    if (sb.teams.length) sources.epa = sb.seasonOnly ? 'Statbotics (season)' : 'Statbotics';
    for (const t of sb.teams) {
      const cur = team(t.n);
      const { name, rank, rs, w, l, t: ties, played, ...ratings } = t;
      Object.assign(cur, ratings);
      if (name && /^Team \d+$/.test(cur.name)) cur.name = name;
      if (!first && !sb.seasonOnly) Object.assign(cur, { rank, rs, w, l, t: ties, played });
    }
    if (!first && sb.matches.length) {
      matches = sb.matches;
      sources.results = 'Statbotics';
      matches.forEach((m) => [...m.red, ...m.blue].forEach((t) => team(t.n)));
    } else if (first) {
      const byTail = Object.fromEntries(sb.matches.map((m) => [m.keyTail, m]));
      matches.forEach((m) => { if (byTail[m.keyTail]?.pred) m.pred = byTail[m.keyTail].pred; });
    }
  }

  if (m13) {
    // Live answers are at most a minute old. A saved file can be hours old, so show its time.
    const old = m13.fetchedAt && Date.now() - m13.fetchedAt > 12 * 3600e3;
    sources.xp = m13.live ? 'match13 live' : !m13.fetchedAt ? 'match13'
      : `match13 ${old ? `from ${shortDate(m13.fetchedAt)}` : `as of ${hhmm(m13.fetchedAt)}`}`;
    const known = Object.keys(teams).length > 0; // only add teams when no other source listed them
    for (const t of m13.teams) {
      if (!teams[t.n] && known) continue;
      const cur = team(t.n);
      Object.assign(cur, { xp: t.xp, xpStart: t.xpStart, xAuto: t.xAuto, xTele: t.xTele, xEnd: t.xEnd, xRp: t.xRp });
      if (cur.epa == null && t.epa != null) { cur.epa = t.epa; sources.epa ||= 'match13'; }
      if (m13.sim[t.n]) cur.projRank = m13.sim[t.n].rank;
    }
    if (!matches.length && m13.matches.length) {
      matches = m13.matches;
      sources.results = 'match13 (no scores)';
      notes.push('Schedule could not be loaded from FIRST or Statbotics. Showing match13 pairings without times or scores.');
    }
    // match13's prediction takes priority over Statbotics' when both exist.
    matches.forEach((m) => { if (m13.preds[m.keyTail]) m.pred = m13.preds[m.keyTail]; });
  }

  // Our own estimate where no site gave a prediction.
  matches.forEach((m) => { if (!m.pred) m.pred = estimate(m, teams); });

  return { key, teams, matches, alliances, sources, notes, authFailed, m13At: m13?.fetchedAt ?? null, loadedAt: Date.now() };
}

// Rough win chance from summed ratings: each alliance's score is treated as a bell curve whose
// spread is a quarter of its expected score plus 5 points.
export function estimate(m, teams) {
  const rate = (t) => teams[t.n]?.xp ?? teams[t.n]?.epa;
  const all = [...m.red, ...m.blue].map(rate);
  if (!all.length || all.some((v) => v == null)) return null;
  const sum = (side) => side.map(rate).reduce((a, b) => a + b, 0);
  const r = sum(m.red); const b = sum(m.blue);
  const sd = Math.hypot(0.25 * r + 5, 0.25 * b + 5);
  return { pRed: phi((r - b) / sd), red: r, blue: b, src: 'estimate' };
}
