// Simulated alliance selection. Pure logic: no network, no page access.
//
// `order` is every team number, best rank first. `picks` is the list of teams tapped so far,
// in the order they were tapped. The selection is replayed from the start each time, which
// keeps undo trivial: drop the last pick and replay.
//
// Rules modeled: the top-ranked team still available becomes the captain of the alliance whose
// turn it is, so a captain who gets picked moves everyone below up a place. Round 1 runs from
// alliance 1 to the last alliance, round 2 runs back the other way. Declined invitations are
// not modeled: simply do not tap a team that would say no.
export function runSelection(order, picks, count = 8, rounds = 2) {
  const avail = [...order];
  const alliances = Array.from({ length: count }, (_, i) => ({ n: i + 1, teams: [], provisional: null }));
  const queue = picks.filter((n) => order.includes(n));
  const used = [];
  let turn = null;
  outer: for (let r = 0; r < rounds; r += 1) {
    for (let k = 0; k < count; k += 1) {
      const a = r % 2 === 0 ? k : count - 1 - k;
      const al = alliances[a];
      if (r === 0) {
        if (!avail.length) break outer;
        al.teams.push(avail.shift());
      }
      if (!al.teams.length) continue;
      let pick = queue.shift();
      while (pick != null && !avail.includes(pick)) pick = queue.shift();
      if (pick == null) {
        if (!avail.length) break outer;
        turn = { alliance: a + 1, round: r + 1, captain: al.teams[0] };
        break outer;
      }
      avail.splice(avail.indexOf(pick), 1);
      al.teams.push(pick);
      used.push(pick);
    }
  }
  // Alliances that have not had their first turn yet: show who would be captain as things stand.
  if (turn && turn.round === 1) {
    for (let a = turn.alliance; a < count; a += 1) alliances[a].provisional = avail[a - turn.alliance] ?? null;
  }
  return { alliances, avail, turn, picks: used, done: !turn };
}
