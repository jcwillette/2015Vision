import { esc, hhmm, relTime, num, pct, store, dayName, shortDate, sameDay } from './util.js';
import { listEvents, chooseEvent, loadEvent, hasCred, eventKey } from './api.js';
import { demoEvent, DEMO_STAGES } from './demo.js';
import { watchList, assignPicks, comingUp } from './scout.js';
import { runSelection } from './select.js';
import { BUILT_IN_FIRST_USERNAME, BUILT_IN_FIRST_KEY } from './config.js';

// ---------------------------------------------------------------- state
const params = new URLSearchParams(location.search);
// demo is '' for a real event, or the stage of a fake one: 'quals', 'selection' or 'playoffs'.
const defaults = { team: 5687, season: new Date().getFullYear(), eventCode: '', eventName: '', refresh: 60, demo: '' };
const S = {
  settings: { ...defaults, ...store.get('settings', {}) },
  events: store.get('events', []),
  data: null,
  tab: store.get('tab', 'now'),
  sheet: null,          // { type: 'match', id } | { type: 'team', n } | { type: 'settings' }
  loading: false,
  failed: false,        // last refresh failed; showing saved data
  sort: { key: 'rank', dir: 1 },
  oursOnly: false,
  notes: {},
  scout: { index: null, role: 'both' },   // index null follows the live match
  sel: { on: false, picks: [], sort: 'rank', basis: store.get('selBasis', 'rank') },   // basis: 'rank' | 'projRank'
};
delete S.settings.user; delete S.settings.token;   // sign-in details are no longer kept on the device
if (S.settings.demo === true) S.settings.demo = 'quals';
if (params.has('demo')) S.settings.demo = DEMO_STAGES[params.get('demo')] ? params.get('demo') : 'quals';
if (!['now', 'scout', 'schedule', 'rankings', 'playoffs'].includes(S.tab)) S.tab = 'now';
const notesKey = () => `notes:${S.settings.season}`;
S.notes = store.get(notesKey(), {});

const $ = (sel) => document.querySelector(sel);
// FIRST sign-in details are built into the published page from repository secrets.
const cred = () => ({ user: BUILT_IN_FIRST_USERNAME, token: BUILT_IN_FIRST_KEY });
const our = () => Number(S.settings.team);
const cacheKey = () => `event:${S.settings.season}:${S.settings.eventCode}`;
const selKey = () => `selection:${S.data?.key ?? ''}`;

// ---------------------------------------------------------------- derived values
const has = (m, n) => m.red.some((t) => t.n === n) || m.blue.some((t) => t.n === n);
const sideOf = (m, n) => (m.red.some((t) => t.n === n) ? 'red' : 'blue');
const played = (m) => m.rs != null && m.bs != null;
const T = (n) => S.data?.teams[n] || { n, name: `Team ${n}` };

function derive() {
  const d = S.data;
  if (!d) return null;
  const ms = d.matches;
  const next = ms.find((m) => !played(m)) || null;
  const last = [...ms].reverse().find(played) || null;
  const timed = [...ms].reverse().find((m) => played(m) && m.actual && m.time);
  const delay = timed ? timed.actual - timed.time : null;
  const mine = ms.filter((m) => has(m, our()));
  const myNext = mine.find((m) => !played(m)) || null;
  const away = myNext ? ms.slice(0, ms.indexOf(myNext)).filter((m) => !played(m)).length : null;
  const quals = ms.filter((m) => m.level === 'qm');
  const teams = Object.values(d.teams);
  const place = (key) => {
    const sorted = teams.filter((t) => t[key] != null).sort((a, b) => b[key] - a[key]);
    return Object.fromEntries(sorted.map((t, i) => [t.n, i + 1]));
  };
  return { next, last, delay, mine, myNext, away, quals, teams, epaPlace: place('epa'), xpPlace: place('xp') };
}

// Expected start of an unplayed match, shifted by how far the field is running off schedule.
function eta(m, dv, now = Date.now()) {
  if (m.time == null) return null;
  if (played(m)) return m.actual ?? m.time;
  const t = m.time + (dv.delay ?? 0);
  return dv.next && m === dv.next ? Math.max(t, Math.min(now, t + 3600000)) : t;
}

// ---------------------------------------------------------------- small pieces of markup
const teamBtn = (t, extra = '') => `<button class="team ${t.n === our() ? 'us' : ''} ${extra}" data-team="${t.n}">${t.n}${t.sur ? '<span class="sur" title="Surrogate">*</span>' : ''}</button>`;

// Ranking points each alliance earned in a played qualification match.
const rpPair = (m) => (m.rp ? `<span class="sc red">${m.rp.red}</span>–<span class="sc blue">${m.rp.blue}</span>` : '');
const rpMax = (list) => list.find((m) => m.rp?.max)?.rp.max ?? null;

function winBar(m) {
  const p = m.pred;
  if (!p || p.pRed == null) return '<div class="muted small">No prediction: a rating is missing for at least one team.</div>';
  const r = Math.round(p.pRed * 100);
  const src = { match13: 'match13 prediction', Statbotics: 'Statbotics prediction', estimate: 'Estimate from summed ratings', demo: 'Fake data' }[p.src] || p.src;
  return `<div class="winbar" role="img" aria-label="Red ${r} percent, blue ${100 - r} percent">
      <div class="wr" style="width:${Math.max(r, 8)}%">${r}%</div><div class="wb" style="width:${Math.max(100 - r, 8)}%">${100 - r}%</div>
    </div>
    <div class="muted small">${esc(src)}${p.red != null ? ` · predicted score ${Math.round(p.red)} – ${Math.round(p.blue)}` : ''}</div>`;
}

function allianceTable(m, color, detail) {
  const side = m[color];
  const ours = has(m, our()) && sideOf(m, our()) === color;
  const sum = (key) => {
    const v = side.map((t) => T(t.n)[key]);
    return v.some((x) => x == null) ? null : v.reduce((a, b) => a + b, 0);
  };
  const score = color === 'red' ? m.rs : m.bs;
  const rp = m.rp ? `<span class="rp"><b>${m.rp[color]}</b> of ${m.rp.max} RP${detail && m.rp[`${color}Bonus`].length ? ` · ${m.rp[`${color}Bonus`].map(esc).join(', ')}` : ''}</span>` : '';
  const cols = detail
    ? [['Rank', (t) => t.rank ?? '–'], ['Record', (t) => (t.played ? `${t.w}-${t.l}-${t.t}` : '–')],
      ['EPA', (t) => num(t.epa), 'epa'], ['Auto', (t) => num(t.epaAuto), 'epaAuto'], ['Teleop', (t) => num(t.epaTele), 'epaTele'],
      ['Endgame', (t) => num(t.epaEnd), 'epaEnd'], ['xP', (t) => num(t.xp), 'xp']]
    : [['Rank', (t) => t.rank ?? '–'], ['EPA', (t) => num(t.epa), 'epa'], ['xP', (t) => num(t.xp), 'xp']];
  return `<div class="ally ${color}">
    <div class="ally-head"><span class="label">${color} alliance${ours ? ' · ours' : ''}</span>${score != null ? `<span class="tally">${rp}<span class="score">${score}</span></span>` : ''}</div>
    <table class="grid"><thead><tr><th class="l">Team</th>${cols.map((c) => `<th>${c[0]}</th>`).join('')}</tr></thead>
    <tbody>${side.map((s) => {
    const t = T(s.n);
    return `<tr data-team="${t.n}" class="${t.n === our() ? 'usrow' : ''}"><td class="l"><b>${t.n}</b>${s.sur ? '*' : ''} <span class="name">${esc(t.name)}</span></td>${cols.map((c) => `<td>${c[1](t)}</td>`).join('')}</tr>`;
  }).join('')}</tbody>
    <tfoot><tr><td class="l">Alliance total</td>${cols.map((c) => `<td>${c[2] ? num(sum(c[2])) : ''}</td>`).join('')}</tr></tfoot></table>
  </div>`;
}

function resultFor(m, n) {
  if (!played(m)) return '';
  const mine = sideOf(m, n) === 'red' ? m.rs : m.bs;
  const theirs = sideOf(m, n) === 'red' ? m.bs : m.rs;
  return mine > theirs ? 'W' : mine < theirs ? 'L' : 'T';
}

// One row per match for a single team: who they play with and against, and how it went.
function teamMatchRows(list, n, dv) {
  if (!list.length) return '<p class="muted">No matches are posted for this team yet.</p>';
  let lastDay = null;
  return `<table class="grid rows tight"><thead><tr><th class="l">Match</th><th class="l">Time</th><th class="l">With</th><th class="l">Against</th><th>Result or win chance</th>${rpMax(list) ? '<th>RP</th>' : ''}</tr></thead><tbody>
  ${list.map((m) => {
    const side = sideOf(m, n);
    const partners = m[side].filter((t) => t.n !== n);
    const opp = m[side === 'red' ? 'blue' : 'red'];
    const res = resultFor(m, n);
    const p = m.pred?.pRed == null ? null : (side === 'red' ? m.pred.pRed : 1 - m.pred.pRed);
    const t = eta(m, dv);
    const day = t != null && (lastDay == null || !sameDay(t, lastDay)) ? `<span class="day">${dayName(t)}</span> ` : '';
    if (t != null) lastDay = t;
    const isNext = dv.myNext === m && n === our();
    return `<tr data-match="${m.id}" class="${isNext ? 'nextrow' : ''} ${played(m) ? 'done' : ''}">
      <td class="l"><span class="pill ${side}"></span><b>${m.id}</b></td>
      <td class="l">${day}${hhmm(t)}</td>
      <td class="l">${partners.map((x) => teamBtn(x)).join('')}</td>
      <td class="l">${opp.map((x) => teamBtn(x)).join('')}</td>
      <td>${res ? `<b class="res ${res}">${res}</b> ${side === 'red' ? `${m.rs}–${m.bs}` : `${m.bs}–${m.rs}`}` : `${isNext ? '<span class="tag">next</span> ' : ''}${p == null ? '' : pct(p)}`}</td>
      ${rpMax(list) ? `<td>${m.rp ? `<b>${m.rp[side]}</b><span class="of tightof">/${m.rp.max}</span>` : ''}</td>` : ''}</tr>`;
  }).join('')}</tbody></table>`;
}

const tile = (label, value, sub = '') => `<div class="tile"><div class="fig">${value}</div><div class="lab">${label}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;

function teamTiles(t, dv) {
  const count = dv.teams.length;
  return `<div class="tiles">
    ${tile('Rank', t.rank ?? '–', t.rank ? `of ${count}` : 'not ranked yet')}
    ${tile('Record', t.played ? `${t.w}-${t.l}-${t.t}` : '–', t.played ? `${t.played} played` : '')}
    ${tile('Ranking score', num(t.rs, 2), t.rs != null && t.played ? `${Math.round(t.rs * t.played)} RP` : '')}
    ${tile('EPA', num(t.epa), dv.epaPlace[t.n] ? `#${dv.epaPlace[t.n]} here` : '')}
    ${tile('xP', num(t.xp), dv.xpPlace[t.n] ? `#${dv.xpPlace[t.n]} here` : '')}
    ${tile('Projected rank', num(t.projRank), t.projRank != null ? 'match13 simulation' : '')}
  </div>`;
}

// ---------------------------------------------------------------- screens
function viewNow(dv) {
  const me = T(our());
  const inEvent = Boolean(S.data.teams[our()]);
  const m = dv.myNext;
  const now = Date.now();
  let nextCard;
  if (m) {
    const t = eta(m, dv, now);
    const bits = [t != null ? `<b>${hhmm(t)}</b>${dv.delay ? ' est.' : ''}` : 'Time not posted'];
    if (t != null) bits.push(relTime(t, now));
    if (dv.away != null) bits.push(dv.away === 0 ? 'next on the field' : `${dv.away} ${dv.away === 1 ? 'match' : 'matches'} before it`);
    nextCard = `<section class="card" data-match="${m.id}">
      <div class="kicker">Next match for ${our()}</div>
      <div class="headline"><h2>${m.label}</h2><div class="when">${bits.join(' · ')}</div></div>
      ${winBar(m)}
      <div class="allies">${allianceTable(m, sideOf(m, our()), false)}${allianceTable(m, sideOf(m, our()) === 'red' ? 'blue' : 'red', false)}</div>
      <div class="muted small">Tap for the full match brief.</div>
    </section>`;
  } else {
    nextCard = `<section class="card"><div class="kicker">Next match for ${our()}</div>
      <p class="muted">${inEvent && dv.mine.length ? 'No matches left on the posted schedule.' : `No schedule is posted for ${our()} at this event yet.`}</p></section>`;
  }

  const delayMin = dv.delay == null ? null : Math.round(dv.delay / 60000);
  const pace = !dv.next && dv.last ? 'All posted matches played' : delayMin == null ? 'No timing yet' : delayMin > 1 ? `${delayMin} min behind` : delayMin < -1 ? `${-delayMin} min ahead` : 'On time';
  const qPlayed = dv.quals.filter(played).length;
  const field = `<section class="card">
    <div class="kicker">Field</div>
    <div class="facts">
      <div><span class="lab">Pace</span><b>${pace}</b></div>
      <div><span class="lab">Quals played</span><b>${qPlayed} of ${dv.quals.length || '–'}</b></div>
      <div data-match="${dv.last?.id ?? ''}"><span class="lab">Last result</span>${dv.last ? `<b>${dv.last.id}</b> <span class="sc red">${dv.last.rs}</span>–<span class="sc blue">${dv.last.bs}</span>${dv.last.rp ? `<div class="of">RP ${rpPair(dv.last)} of ${dv.last.rp.max}</div>` : ''}` : '<b>–</b>'}</div>
      <div data-match="${dv.next?.id ?? ''}"><span class="lab">Up next</span>${dv.next ? `<b>${dv.next.id}</b> ${hhmm(eta(dv.next, dv, now))}` : '<b>–</b>'}</div>
    </div>
  </section>`;

  const ranked = dv.teams.filter((t) => t.rank).sort((a, b) => a.rank - b.rank).slice(0, 8);
  const top = ranked.length ? `<section class="card">
    <div class="kicker">Top 8</div>
    <table class="grid rows"><thead><tr><th>#</th><th class="l">Team</th><th>RS</th><th>Record</th><th>EPA</th><th>xP</th></tr></thead><tbody>
    ${ranked.map((t) => `<tr data-team="${t.n}" class="${t.n === our() ? 'usrow' : ''}"><td>${t.rank}</td><td class="l"><b>${t.n}</b> <span class="name">${esc(t.name)}</span></td><td>${num(t.rs, 2)}</td><td>${t.w}-${t.l}-${t.t}</td><td>${num(t.epa)}</td><td>${num(t.xp)}</td></tr>`).join('')}
    </tbody></table></section>` : '';

  return `<div class="cols">
    <div class="col">
      <section class="card" data-team="${our()}">
        <div class="kicker">${our()} · ${esc(me.name)}</div>
        ${teamTiles(me, dv)}
      </section>
      ${nextCard}
    </div>
    <div class="col">
      ${field}
      <section class="card"><div class="kicker">${our()} schedule</div>${teamMatchRows(dv.mine, our(), dv)}</section>
      ${top}
    </div>
  </div>`;
}

function viewSchedule(dv) {
  const list = S.data.matches.filter((m) => !S.oursOnly || has(m, our()));
  if (!S.data.matches.length) return '<section class="card"><p class="muted">The match schedule is not posted yet.</p></section>';
  let lastDay = null;
  const rows = list.map((m) => {
    const t = eta(m, dv);
    const day = t != null && (lastDay == null || !sameDay(t, lastDay)) ? `<span class="day">${dayName(t)}</span> ` : '';
    if (t != null) lastDay = t;
    const mine = has(m, our());
    const win = played(m) ? (m.rs > m.bs ? 'red' : m.bs > m.rs ? 'blue' : '') : '';
    const p = m.pred?.pRed;
    return `<tr data-match="${m.id}" class="${mine ? 'mine' : ''} ${dv.next === m ? 'nextrow' : ''} ${played(m) ? 'done' : ''}">
      <td class="l"><b>${m.id}</b></td><td class="l">${day}${hhmm(t)}</td>
      <td class="l redcell">${m.red.map((x) => teamBtn(x)).join('')}</td>
      <td class="l bluecell">${m.blue.map((x) => teamBtn(x)).join('')}</td>
      <td>${played(m) ? `<span class="sc red ${win === 'red' ? 'won' : ''}">${m.rs}</span>–<span class="sc blue ${win === 'blue' ? 'won' : ''}">${m.bs}</span>` : (dv.next === m ? '<span class="tag">next</span>' : '')}</td>
      <td>${played(m) ? rpPair(m) : (p == null ? '' : `<span class="${p >= 0.5 ? 'pr' : 'pb'}">${p >= 0.5 ? 'Red' : 'Blue'} ${pct(Math.max(p, 1 - p))}</span>`)}</td>
    </tr>`;
  }).join('');
  const max = rpMax(S.data.matches);
  return `<section class="card">
    <div class="bar"><div class="kicker">Event schedule</div>
      <div class="seg"><button data-act="ours-off" class="${S.oursOnly ? '' : 'on'}">All matches</button><button data-act="ours-on" class="${S.oursOnly ? 'on' : ''}">${our()} only</button></div></div>
    <table class="grid rows sticky"><thead><tr><th class="l">Match</th><th class="l">Time</th><th class="l">Red</th><th class="l">Blue</th><th>Score</th><th>${max ? `RP of ${max}, or favored` : 'Favored'}</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted small">${max ? `Played matches show the ranking points each alliance earned, out of ${max} possible. ` : ''}Times of unplayed matches are shifted by how far the field is running off schedule. * marks a surrogate.</p>
  </section>`;
}

const RANK_COLS = [
  ['rank', '#', 1, 0], ['n', 'Team', 1, 0], ['rs', 'RS', -1, 2], ['record', 'Record', 0, 0], ['played', 'Played', -1, 0],
  ['epa', 'EPA', -1, 1], ['epaAuto', 'Auto', -1, 1], ['epaTele', 'Teleop', -1, 1], ['epaEnd', 'Endgame', -1, 1],
  ['xp', 'xP', -1, 1], ['projRank', 'Proj. rank', 1, 1],
];

function viewRankings(dv) {
  if (!dv.teams.length) return '<section class="card"><p class="muted">The team list is not posted yet.</p></section>';
  let { key, dir } = S.sort;
  if (key === 'rank' && !dv.teams.some((t) => t.rank)) { key = 'epa'; dir = -1; }
  const sorted = [...dv.teams].sort((a, b) => {
    const av = a[key]; const bv = b[key];
    if (av == null && bv == null) return a.n - b.n;
    if (av == null) return 1;
    if (bv == null) return -1;
    return (av - bv) * dir || a.n - b.n;
  });
  return `<section class="card">
    <div class="bar"><div class="kicker">Rankings and ratings · ${dv.teams.length} teams</div><div class="muted small">Tap a heading to sort, a row for the team.</div></div>
    <table class="grid rows sticky"><thead><tr>${RANK_COLS.map(([k, label, d]) => `<th class="${k === 'n' ? 'l' : ''} ${d ? 'sortable' : ''} ${k === key ? 'sorted' : ''}" ${d ? `data-sort="${k}"` : ''}>${label}${k === key ? (dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
    <tbody>${sorted.map((t) => `<tr data-team="${t.n}" class="${t.n === our() ? 'usrow' : ''}">
      <td>${t.rank ?? '–'}</td><td class="l"><b>${t.n}</b> <span class="name">${esc(t.name)}</span></td>
      <td>${num(t.rs, 2)}</td><td>${t.played ? `${t.w}-${t.l}-${t.t}` : '–'}</td><td>${t.played ?? '–'}</td>
      <td>${num(t.epa)}</td><td>${num(t.epaAuto)}</td><td>${num(t.epaTele)}</td><td>${num(t.epaEnd)}</td>
      <td>${num(t.xp)}</td><td>${num(t.projRank)}</td></tr>`).join('')}</tbody></table>
    <p class="muted small">RS is the ranking score (ranking points per match). EPA is from Statbotics and xP from match13: both estimate the points a team adds to its alliance. Proj. rank is match13's simulated final rank.</p>
  </section>`;
}

// The order alliance selection works from. 'rank' is the official ranking so far; 'projRank' is
// match13's projected final ranking. Teams missing the chosen number fall back to the other one,
// then to EPA, so every team always has a place.
function rankOrder(dv, basis = S.sel.basis) {
  const big = 1e6;
  const key = (t) => (basis === 'projRank'
    ? [t.projRank ?? big, t.rank ?? big, -(t.epa ?? 0), t.n]
    : [t.rank ?? big, t.projRank ?? big, -(t.epa ?? 0), t.n]);
  return [...dv.teams].sort((a, b) => { const x = key(a); const y = key(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3]; });
}

const PO_SORTS = [['rank', 'Current rank', 1], ['projRank', 'Projected rank', 1], ['epa', 'EPA', -1], ['xp', 'xP', -1]];

function allianceTable8(list, { turn = null } = {}) {
  const sum = (a, key) => {
    if (a.teams.length < 2) return null;
    const v = a.teams.slice(0, 3).map((n) => T(n)[key]);
    return v.some((x) => x == null) ? null : v.reduce((x, y) => x + y, 0);
  };
  const fourth = list.some((a) => a.teams.length > 3);
  const cell = (a, i) => {
    if (a.teams[i]) return teamBtn({ n: a.teams[i] });
    if (i === 0 && a.provisional) return `<span class="team ghost">${a.provisional}</span>`;
    const here = turn && turn.alliance === a.n && ((turn.round === 1 && i === 1) || (turn.round === 2 && i === 2));
    return here ? '<span class="team slot">pick</span>' : '';
  };
  return `<table class="grid alliances"><thead><tr><th class="l">Alliance</th><th class="l">Captain</th><th class="l">Pick 1</th><th class="l">Pick 2</th>${fourth ? '<th class="l">4th or backup</th>' : ''}<th>EPA</th><th>xP</th></tr></thead><tbody>
    ${list.map((a) => `<tr class="${a.teams.includes(our()) ? 'usrow' : ''} ${turn && turn.alliance === a.n ? 'nextrow' : ''}"><td class="l"><b>${a.n}</b></td>${(fourth ? [0, 1, 2, 3] : [0, 1, 2]).map((i) => `<td class="l">${cell(a, i)}</td>`).join('')}<td>${a.teams.length < 2 ? '' : num(sum(a, 'epa'))}</td><td>${a.teams.length < 2 ? '' : num(sum(a, 'xp'))}</td></tr>`).join('')}
    </tbody></table>`;
}

// Teams still to be picked, sortable four ways. In Selection Mode a tap picks the team.
function poolTable(teams, picking) {
  const [key, , dir] = PO_SORTS.find((x) => x[0] === S.sel.sort) || PO_SORTS[0];
  const sorted = [...teams].sort((a, b) => {
    const av = a[key]; const bv = b[key];
    if (av == null && bv == null) return a.n - b.n;
    if (av == null) return 1;
    if (bv == null) return -1;
    return (av - bv) * dir || a.n - b.n;
  });
  return `<div class="bar"><div class="kicker">${picking ? `Available teams · ${teams.length}` : S.sel.on ? `Not picked · ${teams.length} teams` : `Rankings · ${teams.length} teams`}</div>
      <div class="seg">${PO_SORTS.map(([k, label]) => `<button data-posort="${k}" class="${S.sel.sort === k ? 'on' : ''}">${label}</button>`).join('')}</div></div>
    <table class="grid rows sticky"><thead><tr><th>#</th><th class="l">Team</th><th>RS</th><th>Record</th><th>EPA</th><th>xP</th><th>Proj. rank</th></tr></thead><tbody>
    ${sorted.map((t) => `<tr ${picking ? `data-pick="${t.n}"` : `data-team="${t.n}"`} class="${t.n === our() ? 'usrow' : ''}"><td>${t.rank ?? '–'}</td><td class="l"><b>${t.n}</b> <span class="name">${esc(t.name)}</span></td>
      <td>${num(t.rs, 2)}</td><td>${t.played ? `${t.w}-${t.l}-${t.t}` : '–'}</td><td>${num(t.epa)}</td><td>${num(t.xp)}</td><td>${num(t.projRank)}</td></tr>`).join('')}
    </tbody></table>`;
}

function viewPlayoffs(dv) {
  const po = S.data.matches.filter((m) => m.level === 'po');
  const al = S.data.alliances;
  const modeBtn = `<button class="btn ${S.sel.on ? 'primary' : ''}" data-act="sel-toggle">${S.sel.on ? 'Leave Selection Mode' : 'Selection Mode'}</button>`;

  if (S.sel.on) {
    const sel = runSelection(rankOrder(dv).map((t) => t.n), S.sel.picks);
    const status = sel.done ? 'Selection complete.'
      : `Alliance ${sel.turn.alliance} is picking (captain ${sel.turn.captain}, round ${sel.turn.round}). Tap a team below to pick it.`;
    return `<section class="card">
        <div class="bar"><div class="kicker">Selection Mode · simulated alliances</div>
          <div class="right"><button class="btn" data-act="sel-undo" ${sel.picks.length ? '' : 'disabled'}>Undo</button><button class="btn" data-act="sel-reset" ${sel.picks.length ? '' : 'disabled'}>Start over</button>${modeBtn}</div></div>
        <div class="bar"><p class="status">${status}</p>
          <div class="seg" role="group" aria-label="Seed alliances from">${[['rank', 'From current rank'], ['projRank', 'From projected rank']].map(([k, label]) => `<button data-basis="${k}" class="${S.sel.basis === k ? 'on' : ''}">${label}</button>`).join('')}</div></div>
        ${S.sel.basis === 'projRank' && !dv.teams.some((t) => t.projRank != null) ? '<p class="muted small">No projected ranks are available for this event, so current rank is being used.</p>' : ''}
        ${allianceTable8(sel.alliances, { turn: sel.turn })}
        <p class="muted small">Captains are the top teams still available by ${S.sel.basis === 'projRank' ? 'projected final rank (match13 simulation)' : 'current rank'}, so picking a captain moves the teams below up. Round 1 runs from alliance 1 to 8 and round 2 from 8 to 1. A faded number is who would be captain as things stand. This is a what-if and changes nothing official.</p>
      </section>
      <section class="card">${poolTable(sel.avail.map(T), !sel.done)}</section>`;
  }

  if (!al.length) {
    const empty = Array.from({ length: 8 }, (_, i) => ({ n: i + 1, teams: [] }));
    return `<section class="card"><div class="bar"><div class="kicker">Alliances</div>${modeBtn}</div>
        ${allianceTable8(empty)}
        <p class="muted small">Alliances are not posted yet. Use Selection Mode to try out picks.</p></section>
      <section class="card">${poolTable(dv.teams, false)}</section>`;
  }

  const rows = po.map((m) => {
    const win = played(m) ? (m.rs > m.bs ? 'red' : m.bs > m.rs ? 'blue' : '') : '';
    return `<tr data-match="${m.id}" class="${has(m, our()) ? 'mine' : ''} ${dv.next === m ? 'nextrow' : ''} ${played(m) ? 'done' : ''}"><td class="l"><b>${m.label}</b></td><td class="l">${hhmm(eta(m, dv))}</td>
      <td class="l redcell">${m.red.map((x) => teamBtn(x)).join('')}</td><td class="l bluecell">${m.blue.map((x) => teamBtn(x)).join('')}</td>
      <td>${played(m) ? `<span class="sc red ${win === 'red' ? 'won' : ''}">${m.rs}</span>–<span class="sc blue ${win === 'blue' ? 'won' : ''}">${m.bs}</span>` : (dv.next === m ? '<span class="tag">next</span>' : '')}</td>
      <td>${played(m) || m.pred?.pRed == null ? '' : `<span class="${m.pred.pRed >= 0.5 ? 'pr' : 'pb'}">${m.pred.pRed >= 0.5 ? 'Red' : 'Blue'} ${pct(Math.max(m.pred.pRed, 1 - m.pred.pRed))}</span>`}</td></tr>`;
  }).join('');
  return `<section class="card"><div class="bar"><div class="kicker">Alliances</div>${modeBtn}</div>${allianceTable8(al)}
      <p class="muted small">EPA and xP are summed over the captain and first two picks.</p></section>
    <section class="card"><div class="kicker">Playoff matches</div>
    ${po.length ? `<table class="grid rows"><thead><tr><th class="l">Match</th><th class="l">Time</th><th class="l">Red</th><th class="l">Blue</th><th>Score</th><th>Favored</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">The playoff schedule is not posted yet.</p>'}
    </section>`;
}

// ---------------------------------------------------------------- friends and foes
function viewScout(dv) {
  const quals = dv.quals;
  if (!quals.length) return '<section class="card"><div class="kicker">Friends and foes</div><p class="muted">The qualification schedule is not posted yet.</p></section>';
  const liveIndex = quals.findIndex((m) => !played(m));
  const live = liveIndex === -1 ? quals.length - 1 : liveIndex;
  const index = Math.max(0, Math.min(quals.length - 1, S.scout.index ?? live));
  const list = watchList(quals, index, our());
  const { friend, foe, shared } = assignPicks(list.friends, list.foes);
  const m = list.match;
  const role = S.scout.role;

  const card = (kind, e, others) => {
    const title = kind === 'friends' ? 'Friends scout' : 'Foes scout';
    if (!e) {
      return `<section class="card"><div class="kicker">${title}</div><p class="muted">Nobody in ${m.id} ${kind === 'friends' ? `plays with ${our()}` : `plays against ${our()}`} later. Nothing to watch for this scout.</p></section>`;
    }
    const t = T(e.n);
    const looks = e.lastLook ? `<b>Last look.</b> ${e.n} does not play again before then.`
      : `Plays again before then: ${e.laterLooks.map((x) => x.id).join(', ')}.`;
    return `<section class="card" data-team="${e.n}">
      <div class="kicker">${title}</div>
      <div class="watch"><div><div class="watch-n">${e.n}</div><div class="watch-name">${esc(t.name)}</div></div>
        <span class="station ${e.side}">${e.side} ${e.station}</span></div>
      <p class="meet">${kind === 'friends' ? `On ${our()}'s alliance` : `Against ${our()}`} in <b>${e.meet.id}</b>, ${e.away} ${e.away === 1 ? 'match' : 'matches'} after this one${e.meet.time != null ? ` (${hhmm(eta(e.meet, dv))})` : ''}.</p>
      <p class="${e.lastLook ? 'last' : 'muted'}">${looks}</p>
      <div class="facts three">
        <div><span class="lab">xP</span><b>${num(t.xp)}</b>${dv.xpPlace[t.n] ? ` <span class="of">#${dv.xpPlace[t.n]} here</span>` : ''}</div>
        <div><span class="lab">Auto</span><b>${num(t.xAuto ?? t.epaAuto)}</b></div>
        <div><span class="lab">Teleop</span><b>${num(t.xTele ?? t.epaTele)}</b></div>
      </div>
      ${others.length ? `<p class="muted small">Also in this match: ${others.map((o) => `${o.n} (${kind === 'friends' ? 'with' : 'against'} us in ${o.meet.id})`).join(', ')}.</p>` : ''}
    </section>`;
  };

  const next = comingUp(quals, index, our(), 6);
  const pickCell = (e) => (e ? `${teamBtn({ n: e.n })}<span class="of">${e.lastLook ? 'last look, ' : ''}meets us in ${e.meet.id}</span>` : '<span class="of">nobody</span>');
  const where = index === live ? (liveIndex === -1 ? 'Qualification is finished: showing the last match.' : 'This is the match on the field now, or the next one up.')
    : `You stepped ${index < live ? 'back' : 'ahead'} by hand. The field is on ${quals[live].id}.`;
  const inMatch = has(m, our());

  return `<section class="card">
      <div class="bar"><div><div class="kicker">Friends and foes · who to watch</div>
          <div class="headline tight"><h2>${m.label}</h2><div class="when">${m.time != null ? `<b>${hhmm(eta(m, dv))}</b>` : ''}${inMatch ? ` · ${our()} plays in this match` : ''}</div></div></div>
        <div class="right">
          <div class="seg">${[['both', 'Both'], ['friends', 'Friends'], ['foes', 'Foes']].map(([k, label]) => `<button data-role="${k}" class="${role === k ? 'on' : ''}">${label}</button>`).join('')}</div>
          <button class="btn" data-act="scout-prev" ${index === 0 ? 'disabled' : ''}>Previous</button>
          <button class="btn" data-act="scout-next" ${index === quals.length - 1 ? 'disabled' : ''}>Next</button>
          <button class="btn" data-act="scout-live" ${index === live ? 'disabled' : ''}>Live</button>
        </div></div>
      <div class="lineup" data-match="${m.id}"><span class="redcell">${m.red.map((x) => teamBtn(x)).join('')}</span><span class="vs">against</span><span class="bluecell">${m.blue.map((x) => teamBtn(x)).join('')}</span></div>
      <p class="muted small">${where} The live match is taken to be the one after the latest posted result.${shared ? ' Both scouts have the same robot: it is the only one in this match that meets us later.' : ''}</p>
    </section>
    <div class="cols ${role === 'both' ? '' : 'one'}">
      ${role !== 'foes' ? `<div class="col">${card('friends', friend, list.friends.filter((e) => e !== friend))}</div>` : ''}
      ${role !== 'friends' ? `<div class="col">${card('foes', foe, list.foes.filter((e) => e !== foe))}</div>` : ''}
    </div>
    <section class="card gapabove"><div class="kicker">Coming up</div>
      ${next.length ? `<table class="grid rows"><thead><tr><th class="l">Match</th><th class="l">Time</th>${role !== 'foes' ? '<th class="l">Friends scout</th>' : ''}${role !== 'friends' ? '<th class="l">Foes scout</th>' : ''}</tr></thead><tbody>
        ${next.map((row) => `<tr data-match="${row.match.id}" class="${has(row.match, our()) ? 'mine' : ''}"><td class="l"><b>${row.match.id}</b></td><td class="l">${hhmm(eta(row.match, dv))}</td>${role !== 'foes' ? `<td class="l">${pickCell(row.friend)}</td>` : ''}${role !== 'friends' ? `<td class="l">${pickCell(row.foe)}</td>` : ''}</tr>`).join('')}
        </tbody></table>` : '<p class="muted">No qualification matches after this one.</p>'}
      <p class="muted small">A friend is a team that plays with ${our()} later; a foe plays against ${our()} later. A team with no other match before it meets ${our()} is a last look and goes first. Qualification matches only.</p>
    </section>`;
}

// ---------------------------------------------------------------- sheets (pop-over panels)
function sheetMatch(m, dv) {
  const t = eta(m, dv);
  const mineSide = has(m, our()) ? sideOf(m, our()) : 'red';
  const other = mineSide === 'red' ? 'blue' : 'red';
  const noteBlock = (color) => m[color].filter((x) => S.notes[x.n]).map((x) => `<div class="note"><b>${x.n}</b> ${esc(S.notes[x.n])}</div>`).join('');
  const notes = noteBlock(mineSide) + noteBlock(other);
  const rp = (color) => {
    const v = [0, 1, 2].map((i) => {
      const xs = m[color].map((x) => T(x.n).xRp?.[i]);
      return xs.some((x) => x == null) ? null : xs.reduce((a, b) => a + b, 0) / xs.length;
    });
    return v.every((x) => x == null) ? '' : `<div class="muted small">Average bonus RP rate of these three robots (match13): ${v.filter((x) => x != null).map((x, i) => `RP ${i + 1} ${pct(x)}`).join(' · ')}</div>`;
  };
  return `<div class="sheet-head"><div><div class="kicker">Match brief</div><h2>${m.label}</h2>
      <div class="when">${t != null ? `${dayName(t)} ${shortDate(t)} · <b>${hhmm(t)}</b>${played(m) ? '' : ` · ${relTime(t)}`}` : 'Time not posted'}</div></div>
      <button class="btn" data-act="close">Close</button></div>
    ${played(m) ? `<div class="final"><span class="sc red">${m.rs}</span> – <span class="sc blue">${m.bs}</span><span class="muted small"> final</span></div>` : ''}
    ${winBar(m)}
    ${allianceTable(m, mineSide, true)}${rp(mineSide)}
    ${allianceTable(m, other, true)}${rp(other)}
    ${notes ? `<div class="kicker gap">Scouting notes</div>${notes}` : '<p class="muted small">Tap a team to open it and add scouting notes; they show up here.</p>'}`;
}

function sheetTeam(n, dv) {
  const t = T(n);
  const list = S.data.matches.filter((m) => has(m, n));
  const max = (key) => Math.max(1, ...dv.teams.map((x) => x[key] ?? 0));
  const bar = (label, v, key) => `<div class="hbar"><span class="lab">${label}</span><div class="track"><div class="fill" style="width:${v == null ? 0 : Math.max(0, Math.min(100, (v / max(key)) * 100))}%"></div></div><b>${num(v)}</b></div>`;
  const rp = (t.xRp || []).map((v, i) => (v == null ? null : `RP ${i + 1} ${pct(v)}`)).filter(Boolean).join(' · ');
  return `<div class="sheet-head"><div><div class="kicker">Team</div><h2>${t.n} · ${esc(t.name)}</h2></div><button class="btn" data-act="close">Close</button></div>
    ${teamTiles(t, dv)}
    <div class="split">
      <div><div class="kicker gap">EPA by phase</div>
        ${bar('Auto', t.epaAuto, 'epaAuto')}${bar('Teleop', t.epaTele, 'epaTele')}${bar('Endgame', t.epaEnd, 'epaEnd')}
        <div class="muted small">Bars are relative to the best team at this event.</div></div>
      <div><div class="kicker gap">xP by phase</div>
        ${bar('Auto', t.xAuto, 'xAuto')}${bar('Teleop', t.xTele, 'xTele')}${bar('Endgame', t.xEnd, 'xEnd')}
        <div class="muted small">${rp ? `Bonus RP rates: ${rp}` : 'No match13 data for this team.'}</div></div>
    </div>
    <div class="kicker gap">Scouting notes</div>
    <textarea id="note" data-note="${t.n}" rows="3" placeholder="What the drive team should know about ${t.n}">${esc(S.notes[t.n] || '')}</textarea>
    <div class="muted small">Notes are saved on this iPad only.</div>
    <div class="kicker gap">Matches</div>
    ${teamMatchRows(list, n, dv)}`;
}

function sheetSettings() {
  const s = S.settings;
  const opts = S.events.map((e) => `<option value="${esc(e.code)}" ${!s.demo && e.code === s.eventCode && !S.autoEvent ? 'selected' : ''}>${esc(e.name)}${e.start ? ` (${shortDate(e.start)})` : ''}</option>`).join('');
  const fakes = Object.entries(DEMO_STAGES).map(([k, label]) => `<option value="demo:${k}" ${s.demo === k ? 'selected' : ''}>${label}</option>`).join('');
  return `<div class="sheet-head"><div><div class="kicker">Settings</div><h2>Team and event</h2></div><button class="btn" data-act="close">Close</button></div>
    <form id="settings" autocomplete="off">
      <div class="fields">
        <label>Team number<input name="team" inputmode="numeric" value="${esc(s.team)}"></label>
        <label>Season<input name="season" inputmode="numeric" value="${esc(s.season)}"></label>
        <label>Refresh every (seconds)<input name="refresh" inputmode="numeric" value="${esc(s.refresh)}"></label>
      </div>
      <label>Event<select name="eventPick"><option value="">Pick automatically (current or next event)</option>
        ${opts ? `<optgroup label="${esc(s.season)} events for ${esc(s.team)}">${opts}</optgroup>` : ''}
        <optgroup label="Fake events for practice">${fakes}</optgroup></select></label>
      <label>Or type an event code<input name="eventCode" placeholder="For example NHALT" value="${s.demo || S.autoEvent || S.events.some((e) => e.code === s.eventCode) ? '' : esc(s.eventCode)}" autocapitalize="characters"></label>
      <div class="actions"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-act="clear">Clear saved event data</button></div>
    </form>`;
}

// ---------------------------------------------------------------- drawing
function renderHeader() {
  const d = S.data;
  const ev = S.events.find((e) => e.code === S.settings.eventCode);
  const name = S.settings.demo ? DEMO_STAGES[S.settings.demo] : (ev?.name || S.settings.eventName || S.settings.eventCode || 'No event chosen');
  const src = d ? [['Results', d.sources.results], ['EPA', d.sources.epa], ['xP', d.sources.xp]]
    .map(([k, v]) => `<span class="src ${v ? '' : 'off'}">${k}: ${v || 'none'}</span>`).join('') : '';
  $('#head').innerHTML = `<div class="ev"><div class="evname">${esc(name)}</div>
      <div class="evsub">${S.settings.demo ? '' : ev?.place ? `${esc(ev.place)} · ` : ''}${ev?.start && !S.settings.demo ? `${shortDate(ev.start)}${ev.end && !sameDay(ev.start, ev.end) ? ` – ${shortDate(ev.end)}` : ''} · ` : ''}${src}</div></div>
    <div class="right">
      <div class="upd ${S.failed ? 'stale' : ''}">${S.loading ? 'Updating' : d ? `${S.failed ? 'Offline · data from' : 'Updated'} ${hhmm(d.loadedAt)}` : ''}</div>
      <button class="btn" data-act="refresh">Refresh</button><button class="btn" data-act="settings">Settings</button>
    </div>`;
  $('#tabs').innerHTML = [['now', 'Now'], ['scout', 'Friends and foes'], ['schedule', 'Schedule'], ['rankings', 'Rankings'], ['playoffs', 'Playoffs']]
    .map(([k, label]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}">${label}</button>`).join('');
}

function banners() {
  const out = [];
  if (S.settings.demo) out.push('Fake event for practice: every team except yours and every score here is made up. Pick a real event in Settings.');
  else if (!hasCred(cred())) out.push('This copy of the dashboard has no FIRST sign-in built in, so schedule and results come from Statbotics.');
  if (S.data) out.push(...S.data.notes.filter((n) => /could not|did not accept/.test(n)));
  return out.map((t) => `<div class="banner">${esc(t)}</div>`).join('');
}

function renderView() {
  const dv = derive();
  let html;
  if (!S.data) {
    html = S.loading ? '<section class="card"><p class="muted">Loading event data.</p></section>'
      : `<section class="card"><div class="kicker">Nothing to show yet</div>
        <p>${S.settings.eventCode ? 'No data could be loaded for this event.' : `No event was found for ${our()} in ${esc(S.settings.season)}.`} Choose an event in Settings, or open a fake event to try the screens.</p>
        <div class="actions"><button class="btn primary" data-act="settings">Open settings</button><button class="btn" data-act="demo">Open a fake event</button></div></section>`;
  } else {
    html = { now: viewNow, scout: viewScout, schedule: viewSchedule, rankings: viewRankings, playoffs: viewPlayoffs }[S.tab](dv);
  }
  $('#view').innerHTML = banners() + html;
}

function renderSheet() {
  const el = $('#sheet');
  if (!S.sheet) { el.hidden = true; el.innerHTML = ''; return; }
  // Do not redraw under someone who is typing.
  if (!el.hidden && el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const dv = derive();
  let html = '';
  if (S.sheet.type === 'settings') html = sheetSettings();
  else if (!S.data) html = '';
  else if (S.sheet.type === 'match') {
    const m = S.data.matches.find((x) => x.id === S.sheet.id);
    html = m ? sheetMatch(m, dv) : '';
  } else if (S.sheet.type === 'team') html = sheetTeam(S.sheet.n, dv);
  if (!html) { S.sheet = null; el.hidden = true; return; }
  const keep = el.querySelector('.panel')?.scrollTop ?? 0;
  el.innerHTML = `<div class="panel" role="dialog" aria-modal="true">${html}</div>`;
  el.hidden = false;
  el.querySelector('.panel').scrollTop = S.sheet.fresh ? 0 : keep;
  S.sheet.fresh = false;
}

function render() { renderHeader(); renderView(); renderSheet(); }
const openSheet = (sheet) => { S.sheet = { ...sheet, fresh: true }; renderSheet(); };

// ---------------------------------------------------------------- loading
let loadSeq = 0;
async function refresh() {
  const seq = ++loadSeq;
  const s = S.settings;
  if (s.demo) {
    S.data = demoEvent(our(), s.demo); S.failed = false; S.loading = false;
    S.sel.picks = store.get(selKey(), []);
    render(); return;
  }
  S.loading = true; renderHeader();
  try {
    if (!S.events.length || S.eventsFor !== `${s.season}:${s.team}:${hasCred(cred())}`) {
      try {
        S.events = await listEvents(s.season, s.team, cred());
        S.eventsFor = `${s.season}:${s.team}:${hasCred(cred())}`;
        store.set('events', S.events);
      } catch { /* keep the saved list */ }
    }
    if (!s.eventCode) {
      const ev = chooseEvent(S.events);
      // An automatically picked event is not saved, so the next event is picked up on its own.
      if (ev) { s.eventCode = ev.code; s.eventName = ev.name; S.autoEvent = true; }
    }
    if (!s.eventCode) { S.data = null; return; }
    if (!S.data || S.data.key !== eventKey(s.season, s.eventCode)) S.data = store.get(cacheKey(), null);
    const fresh = await loadEvent({ season: s.season, code: s.eventCode, cred: cred() });
    if (seq !== loadSeq) return;
    // A refresh that lost the schedule (venue network dropped) must not wipe the saved copy.
    const worse = S.data && S.data.matches.length && !fresh.matches.length;
    if (worse) { S.failed = true; } else {
      const changed = !S.data || S.data.key !== fresh.key;
      S.data = fresh; S.failed = false;
      store.set(cacheKey(), fresh);
      if (changed) S.sel.picks = store.get(selKey(), []);
    }
  } catch {
    if (seq === loadSeq) S.failed = true;
  } finally {
    if (seq === loadSeq) { S.loading = false; render(); }
  }
}

function saveSettings(form) {
  const f = new FormData(form);
  const s = S.settings;
  const before = JSON.stringify(s);
  const picked = String(f.get('eventPick') || '');
  const typed = String(f.get('eventCode') || '').trim().toUpperCase();
  s.team = parseInt(f.get('team'), 10) || defaults.team;
  s.season = parseInt(f.get('season'), 10) || defaults.season;
  s.refresh = Math.max(15, parseInt(f.get('refresh'), 10) || 60);
  s.demo = !typed && picked.startsWith('demo:') ? picked.slice(5) : '';
  s.eventCode = s.demo ? '' : (typed || picked);
  s.eventName = '';
  S.autoEvent = false;
  store.set('settings', s);
  if (JSON.stringify(s) !== before) {
    S.data = null; S.notes = store.get(notesKey(), {});
    S.scout.index = null; S.sel.on = false; S.sel.picks = [];
  }
  S.sheet = null;
  schedule();
  refresh();
}

let timer = null;
function schedule() {
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refresh(); }, S.settings.refresh * 1000);
}

// ---------------------------------------------------------------- input
document.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act) {
    if (act === 'refresh') refresh();
    else if (act === 'settings') openSheet({ type: 'settings' });
    else if (act === 'close') { S.sheet = null; renderSheet(); renderView(); }
    else if (act === 'demo') { S.settings.demo = 'quals'; store.set('settings', S.settings); refresh(); }
    else if (act.startsWith('scout-')) {
      const quals = S.data.matches.filter((m) => m.level === 'qm');
      const liveIndex = quals.findIndex((m) => !played(m));
      const live = liveIndex === -1 ? quals.length - 1 : liveIndex;
      const cur = S.scout.index ?? live;
      const next = act === 'scout-live' ? live : Math.max(0, Math.min(quals.length - 1, cur + (act === 'scout-next' ? 1 : -1)));
      S.scout.index = next === live ? null : next;
      renderView();
    } else if (act.startsWith('sel-')) {
      if (act === 'sel-toggle') { S.sel.on = !S.sel.on; $('#view').scrollTop = 0; }
      else if (act === 'sel-undo') S.sel.picks.pop();
      else if (act === 'sel-reset') S.sel.picks = [];
      store.set(selKey(), S.sel.picks);
      renderView();
    }
    else if (act === 'ours-on' || act === 'ours-off') { S.oursOnly = act === 'ours-on'; renderView(); }
    else if (act === 'clear') {
      Object.keys(localStorage).filter((k) => k.startsWith('event:') || k.startsWith('selection:') || k === 'events').forEach((k) => store.del(k));
      S.events = []; S.data = null; S.sheet = null; refresh();
    }
    return;
  }
  const tab = e.target.closest('[data-tab]')?.dataset.tab;
  if (tab) { S.tab = tab; store.set('tab', tab); $('#view').scrollTop = 0; renderHeader(); renderView(); return; }
  const role = e.target.closest('[data-role]')?.dataset.role;
  if (role) { S.scout.role = role; renderView(); return; }
  const basis = e.target.closest('[data-basis]')?.dataset.basis;
  if (basis) {
    // Switching the seeding changes who the captains are, so earlier picks no longer apply.
    if (basis !== S.sel.basis) { S.sel.basis = basis; S.sel.picks = []; S.sel.sort = basis; store.set('selBasis', basis); store.set(selKey(), []); }
    renderView();
    return;
  }
  const posort = e.target.closest('[data-posort]')?.dataset.posort;
  if (posort) { S.sel.sort = posort; renderView(); return; }
  const pickN = e.target.closest('[data-pick]')?.dataset.pick;
  if (pickN) {
    // Selection Mode: a tap picks the team for the alliance whose turn it is.
    const order = rankOrder(derive()).map((t) => t.n);
    const before = runSelection(order, S.sel.picks);
    S.sel.picks = [...before.picks, Number(pickN)];
    store.set(selKey(), S.sel.picks);
    renderView();
    return;
  }
  const sort = e.target.closest('[data-sort]')?.dataset.sort;
  if (sort) {
    const col = RANK_COLS.find((c) => c[0] === sort);
    S.sort = S.sort.key === sort ? { key: sort, dir: -S.sort.dir } : { key: sort, dir: col[2] };
    renderView();
    return;
  }
  if (e.target.id === 'sheet') { S.sheet = null; renderSheet(); renderView(); return; }
  const team = e.target.closest('[data-team]')?.dataset.team;
  const match = e.target.closest('[data-match]')?.dataset.match;
  // A team button inside a match row opens the team; anywhere else on the row opens the match.
  if (team && (e.target.closest('button.team') || !match || e.target.closest('tr[data-team]'))) openSheet({ type: 'team', n: Number(team) });
  else if (match) openSheet({ type: 'match', id: match });
});

document.addEventListener('input', (e) => {
  const n = e.target.dataset?.note;
  if (!n) return;
  const v = e.target.value.trim();
  if (v) S.notes[n] = e.target.value; else delete S.notes[n];
  store.set(notesKey(), S.notes);
});

document.addEventListener('submit', (e) => {
  if (e.target.id === 'settings') { e.preventDefault(); document.activeElement?.blur(); saveSettings(e.target); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.sheet) { S.sheet = null; renderSheet(); } });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (!S.data || Date.now() - S.data.loadedAt > 30000)) refresh();
});
// Keep countdowns honest between data refreshes.
setInterval(() => { if (!document.hidden && S.data && !S.sheet) renderView(); }, 30000);

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});

if (S.settings.eventCode && !S.settings.demo) S.data = store.get(cacheKey(), null);
render();
schedule();
refresh();
