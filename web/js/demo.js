// Fake events so every screen can be tried without a real event on. Every team except ours is
// invented and none of the scores are real. Three stages:
//   quals      part-way through qualification matches
//   selection  qualification finished, alliances not picked yet
//   playoffs   alliances picked, double-elimination bracket under way

import { estimate } from './api.js';
import { runSelection } from './select.js';

export const DEMO_STAGES = {
  quals: 'Fake event: qualification matches',
  selection: 'Fake event: alliance selection',
  playoffs: 'Fake event: playoffs',
};

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BONUS = [['energized', 100], ['supercharged', 160], ['traversal', 230]];

export function demoEvent(ourTeam = 5687, stage = 'quals', now = Date.now()) {
  const r = rng(5687);
  const gauss = () => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
  const numbers = new Set([ourTeam]);
  while (numbers.size < 36) numbers.add(9000 + Math.floor(r() * 900));
  const list = [...numbers];
  const teams = {};
  list.forEach((n, i) => {
    const total = n === ourTeam ? 74 : Math.max(8, 42 + 22 * gauss());
    const auto = total * (0.2 + 0.1 * r());
    const end = total * (0.1 + 0.1 * r());
    const xp = total * (0.95 + 0.1 * r());
    teams[n] = {
      n, name: n === ourTeam ? 'The Outliers' : `Fake team ${i}`,
      epa: total, epaAuto: auto, epaEnd: end, epaTele: total - auto - end,
      xp, xpStart: xp * 0.96, xAuto: xp * (auto / total), xEnd: xp * (end / total), xTele: xp * (1 - (auto + end) / total),
      xRp: [Math.min(0.98, total / 90), Math.min(0.9, total / 140), null],
      w: 0, l: 0, t: 0, played: 0, rp: 0,
    };
  });
  const score = (side) => Math.max(0, Math.round(side.reduce((a, t) => a + teams[t.n].epa * (1 + 0.3 * gauss()), 0)));

  const QUALS = 60; const CYCLE = 8 * 60000;
  const PLAYED = stage === 'quals' ? 34 : QUALS;
  // Quals: the field is a few minutes behind. Later stages: quals ended a while ago.
  const first = stage === 'quals' ? now - PLAYED * CYCLE - 11 * 60000
    : now - QUALS * CYCLE - (stage === 'selection' ? 20 : 150) * 60000;
  const matches = [];
  const count = Object.fromEntries(list.map((n) => [n, 0]));
  for (let i = 1; i <= QUALS; i += 1) {
    const six = [...list].sort((a, b) => count[a] - count[b] || r() - 0.5).slice(0, 6).sort(() => r() - 0.5);
    six.forEach((n) => { count[n] += 1; });
    const m = {
      id: `Q${i}`, level: 'qm', n: i, label: `Qual ${i}`, keyTail: `qm${i}`,
      time: first + (i - 1) * CYCLE, actual: null,
      red: six.slice(0, 3).map((n) => ({ n, sur: false, dq: false })),
      blue: six.slice(3).map((n) => ({ n, sur: false, dq: false })),
      rs: null, bs: null, pred: null, rp: null,
    };
    m.pred = { ...estimate(m, teams), src: 'demo' };
    if (i <= PLAYED) {
      m.rs = score(m.red); m.bs = score(m.blue);
      m.actual = m.time + 6 * 60000;
      m.rp = { max: 3 + BONUS.length };
      for (const [color, side, mine, theirs] of [['red', m.red, m.rs, m.bs], ['blue', m.blue, m.bs, m.rs]]) {
        const bonus = BONUS.filter(([, need]) => mine >= need).map(([name]) => name);
        const rp = (mine > theirs ? 3 : mine === theirs ? 1 : 0) + bonus.length;
        m.rp[color] = rp; m.rp[`${color}Bonus`] = bonus;
        for (const t of side) {
          const x = teams[t.n];
          x.played += 1; x.rp += rp;
          if (mine > theirs) x.w += 1; else if (mine === theirs) x.t += 1; else x.l += 1;
        }
      }
    }
    matches.push(m);
  }
  const all = Object.values(teams);
  all.forEach((t) => { t.rs = t.played ? t.rp / t.played : 0; });
  [...all].sort((a, b) => b.rs - a.rs || b.epa - a.epa).forEach((t, i) => { t.rank = i + 1; });
  [...all].sort((a, b) => b.xp - a.xp).forEach((t, i) => { t.projRank = 1 + i * 0.9 + r() * 2; });

  let alliances = [];
  if (stage === 'playoffs') {
    // Captains by rank; every pick is the best robot left by xP.
    const order = [...all].sort((a, b) => a.rank - b.rank).map((t) => t.n);
    const picks = [];
    let sel = runSelection(order, picks);
    while (!sel.done) {
      picks.push([...sel.avail].sort((a, b) => teams[b].xp - teams[a].xp)[0]);
      sel = runSelection(order, picks);
    }
    alliances = sel.alliances.map((a) => ({ n: a.n, teams: a.teams }));
    const start = now - 52 * 60000; const GAP = 10 * 60000;
    const won = {}; const lost = {};
    const BRACKET = [[1, 1, 8], [2, 4, 5], [3, 2, 7], [4, 3, 6], [5, 'L1', 'L2'], [6, 'L3', 'L4'], [7, 'W1', 'W2'], [8, 'W3', 'W4']];
    const seat = (x) => (typeof x === 'number' ? x : (x[0] === 'W' ? won : lost)[x.slice(1)]);
    for (const [n, a, b] of BRACKET) {
      const ra = seat(a); const ba = seat(b);
      const side = (al) => alliances[al - 1].teams.slice(0, 3).map((t) => ({ n: t, sur: false, dq: false }));
      const m = {
        id: `M${n}`, level: 'po', n, label: `Playoff ${n}`, keyTail: `sf${n}m1`,
        time: start + (n - 1) * GAP, actual: null, red: side(ra), blue: side(ba), rs: null, bs: null, pred: null, rp: null,
      };
      m.pred = { ...estimate(m, teams), src: 'demo' };
      if (n <= 6) {
        do { m.rs = score(m.red); m.bs = score(m.blue); } while (m.rs === m.bs);
        m.actual = m.time + 5 * 60000;
        won[n] = m.rs > m.bs ? ra : ba; lost[n] = m.rs > m.bs ? ba : ra;
      }
      matches.push(m);
    }
  }

  return {
    key: `demo-${stage}`, teams, matches, alliances,
    sources: { results: 'Fake', epa: 'Fake', xp: 'Fake' },
    notes: [], authFailed: false, m13At: now, loadedAt: now,
  };
}
