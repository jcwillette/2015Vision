// Made-up event so the screens can be looked at without any account or network.
// Every team except ours is invented; none of these numbers are real results.

import { estimate } from './api.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function demoEvent(ourTeam = 5687, now = Date.now()) {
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
      n, name: n === ourTeam ? 'The Outliers' : `Demo team ${i}`,
      epa: total, epaAuto: auto, epaEnd: end, epaTele: total - auto - end,
      xp, xpStart: xp * 0.96, xAuto: xp * (auto / total), xEnd: xp * (end / total), xTele: xp * (1 - (auto + end) / total),
      xRp: [Math.min(0.98, total / 90), Math.min(0.9, total / 140), null],
      w: 0, l: 0, t: 0, played: 0, rp: 0,
    };
  });

  const QUALS = 60; const PLAYED = 34; const CYCLE = 8 * 60000;
  const first = now - PLAYED * CYCLE - 11 * 60000; // field is running a few minutes behind
  const matches = [];
  const count = Object.fromEntries(list.map((n) => [n, 0]));
  for (let i = 1; i <= QUALS; i += 1) {
    const order = [...list].sort((a, b) => count[a] - count[b] || r() - 0.5).slice(0, 6).sort(() => r() - 0.5);
    order.forEach((n) => { count[n] += 1; });
    const m = {
      id: `Q${i}`, level: 'qm', n: i, label: `Qual ${i}`, keyTail: `qm${i}`,
      time: first + (i - 1) * CYCLE, actual: null,
      red: order.slice(0, 3).map((n) => ({ n, sur: false, dq: false })),
      blue: order.slice(3).map((n) => ({ n, sur: false, dq: false })),
      rs: null, bs: null, pred: null,
    };
    m.pred = { ...estimate(m, teams), src: 'demo' };
    if (i <= PLAYED) {
      const score = (side) => Math.max(0, Math.round(side.reduce((a, t) => a + teams[t.n].epa * (1 + 0.3 * gauss()), 0)));
      m.rs = score(m.red); m.bs = score(m.blue);
      m.actual = m.time + 6 * 60000;
      for (const [side, mine, theirs] of [[m.red, m.rs, m.bs], [m.blue, m.bs, m.rs]]) {
        for (const t of side) {
          const x = teams[t.n];
          x.played += 1;
          if (mine > theirs) { x.w += 1; x.rp += 3; } else if (mine === theirs) { x.t += 1; x.rp += 1; } else x.l += 1;
          x.rp += (mine >= 100) + (mine >= 160);
        }
      }
    }
    matches.push(m);
  }
  Object.values(teams).forEach((t) => { t.rs = t.played ? t.rp / t.played : 0; });
  [...Object.values(teams)].sort((a, b) => b.rs - a.rs || b.epa - a.epa).forEach((t, i) => { t.rank = i + 1; });
  [...Object.values(teams)].sort((a, b) => b.xp - a.xp).forEach((t, i) => { t.projRank = 1 + i * 0.9 + r() * 2; });

  return {
    key: 'demo', teams, matches, alliances: [],
    sources: { results: 'Demo', epa: 'Demo', xp: 'Demo' },
    notes: [], authFailed: false, m13At: now, loadedAt: now,
  };
}
