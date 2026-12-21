// Friends and foes: which robots in a match are worth a scout's time, because they will
// later play with 5687 (a friend) or against 5687 (a foe). Same rules as the Friends and
// Foes page, written for this app's match shape. Pure logic: no network, no page access.

const sideOf = (m, n) => (m.red.some((t) => t.n === n) ? 'red' : m.blue.some((t) => t.n === n) ? 'blue' : null);

// A last look outranks everything, then the sooner meeting, then driver-station order.
const compare = (a, b) => Number(b.lastLook) - Number(a.lastLook) || a.meetIndex - b.meetIndex
  || a.side.localeCompare(b.side) || a.station - b.station;

// For the qualification match at `index`: every other team in it that later meets `us`.
// Each entry says where the team stands in this match (side, station), the next match where
// it meets us in that role (meet), and the matches it plays in between (laterLooks). With
// none in between, this is the last chance to watch it (lastLook).
export function watchList(quals, index, us) {
  const current = quals[index];
  if (!current) return null;
  const friends = []; const foes = [];
  for (const side of ['red', 'blue']) {
    current[side].forEach((t, i) => {
      if (t.n === us) return;
      const later = []; let withUs = null; let againstUs = null;
      for (let j = index + 1; j < quals.length; j += 1) {
        const theirs = sideOf(quals[j], t.n);
        if (!theirs) continue;
        later.push(j);
        const ours = sideOf(quals[j], us);
        if (!ours) continue;
        if (ours === theirs) withUs ??= j; else againstUs ??= j;
      }
      const entry = (j) => {
        const laterLooks = later.filter((k) => k < j).map((k) => quals[k]);
        return { n: t.n, side, station: i + 1, meet: quals[j], meetIndex: j, away: j - index, laterLooks, lastLook: !laterLooks.length };
      };
      if (withUs != null) friends.push(entry(withUs));
      if (againstUs != null) foes.push(entry(againstUs));
    });
  }
  friends.sort(compare); foes.sort(compare);
  return { match: current, friends, foes };
}

// One robot per scout. If the same team tops both lists, the scout with the weaker claim
// takes their next candidate; `shared` is true when there is no other candidate.
export function assignPicks(friends, foes) {
  let friend = friends[0] ?? null; let foe = foes[0] ?? null; let shared = false;
  if (friend && foe && friend.n === foe.n) {
    if (friends[1] && foes[1]) { if (compare(friend, foe) <= 0) foe = foes[1]; else friend = friends[1]; }
    else if (foes[1]) foe = foes[1];
    else if (friends[1]) friend = friends[1];
    else shared = true;
  }
  return { friend, foe, shared };
}

// Picks for the `count` matches after `index`, for planning ahead.
export function comingUp(quals, index, us, count) {
  const rows = [];
  for (let j = index + 1; j < quals.length && rows.length < count; j += 1) {
    const list = watchList(quals, j, us);
    rows.push({ match: list.match, ...assignPicks(list.friends, list.foes) });
  }
  return rows;
}
