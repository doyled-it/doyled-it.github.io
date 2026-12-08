// Standings order per the SDABL rule book (rev. 11.30.2026), Section 8.
//
// 8.1 A  Rank by winning percentage; a tie game counts as half a win and half
//        a loss. Forfeits count as wins/losses (they arrive as finals).
// 8.1 B / 8.2  When winning percentages are equal:
//        1. Head-to-head between the tied teams.
//        2. Fewest runs allowed in the games between the tied teams.
//        3. Fewest runs allowed for the full season (average per game when
//           the teams have played a different number of games).
// 8.2 A/C  Three or more teams tied: a team that beat all the others takes the
//        first spot, and whoever is left is settled again from step 1 (so the
//        last two go head-to-head).
// 8.2 B/D  If head-to-head doesn't single anyone out, fewest runs allowed
//        within those teams' games against each other decides.
//
// Game rows are schedule events: { completed, home: {team, score},
// away: {team, score} }. Simulated games may carry `winner: "home"|"away"`
// with null scores; they count for head-to-head but not for runs allowed.

const EPS = 1e-9;

export function winPct(t) {
  const gp = (t.W || 0) + (t.L || 0) + (t.T || 0);
  return gp ? ((t.W || 0) + 0.5 * (t.T || 0)) / gp : 0;
}

// Outcome of one game from `side`'s point of view: 1 win, 0.5 tie, 0 loss.
function resultFor(g, side) {
  const hs = g.home?.score, as = g.away?.score;
  if (hs != null && as != null) {
    if (hs === as) return 0.5;
    return (side === "home") === hs > as ? 1 : 0;
  }
  if (g.winner === "home" || g.winner === "away") return g.winner === side ? 1 : 0;
  return null;
}

// Head-to-head record and runs allowed for each of `names` in games played
// only among `names`.
function miniLeague(names, games) {
  const set = new Set(names);
  const rec = new Map(names.map((n) => [n, { pts: 0, gp: 0, ra: 0, raGames: 0 }]));
  for (const g of games) {
    if (!g.completed && !g.winner) continue;
    const h = g.home?.team, a = g.away?.team;
    if (!set.has(h) || !set.has(a)) continue;
    const rh = resultFor(g, "home");
    if (rh == null) continue;
    const H = rec.get(h), A = rec.get(a);
    H.gp++; A.gp++;
    H.pts += rh; A.pts += 1 - rh;
    if (g.home.score != null && g.away.score != null) {
      H.ra += g.away.score; H.raGames++;
      A.ra += g.home.score; A.raGames++;
    }
  }
  return rec;
}

const avg = (sum, n) => (n ? sum / n : Infinity);
const seasonRaAvg = (t) => avg(t.RA || 0, t.GP ?? (t.W || 0) + (t.L || 0) + (t.T || 0));

// Order a group of teams with equal winning percentage. Returns the ordered
// teams, each paired with a short explanation of why it landed there.
function breakTie(group, games) {
  if (group.length <= 1) return group.map((t) => ({ t, why: null }));
  const names = group.map((t) => t.team);
  const mini = miniLeague(names, games);
  const short = (n) => n.replace(/\s*\([^)]*\)\s*$/, "");

  // Step 1: head-to-head. For two teams this is their series; for three or
  // more, a team "beat the others" when its record against the group is
  // strictly the best and it has played every one of them.
  const h2hPct = (n) => { const r = mini.get(n); return r.gp ? r.pts / r.gp : null; };
  if (group.length === 2) {
    const [a, b] = group;
    const pa = h2hPct(a.team), pb = h2hPct(b.team);
    if (pa != null && Math.abs(pa - pb) > EPS) {
      const [w, l] = pa > pb ? [a, b] : [b, a];
      const r = mini.get(w.team);
      const why = `head-to-head vs ${short(l.team)} (${r.pts}-${r.gp - r.pts})`;
      return [{ t: w, why }, { t: l, why: `lost head-to-head to ${short(w.team)}` }];
    }
  } else {
    const playedAll = (n) => names.every((o) => o === n || games.some((g) =>
      (g.completed || g.winner) && resultFor(g, "home") != null &&
      ((g.home.team === n && g.away.team === o) || (g.home.team === o && g.away.team === n))));
    const scored = group
      .map((t) => ({ t, p: h2hPct(t.team) }))
      .filter((x) => x.p != null)
      .sort((x, y) => y.p - x.p);
    if (scored.length === group.length && scored[0].p - scored[1].p > EPS && playedAll(scored[0].t.team)) {
      const top = scored[0].t;
      const r = mini.get(top.team);
      const rest = breakTie(group.filter((t) => t !== top), games);
      return [{ t: top, why: `best head-to-head among tied teams (${r.pts}-${r.gp - r.pts})` }, ...rest];
    }
  }

  // Step 2: fewest runs allowed in games among the tied teams (per game, so
  // a team that happened to meet the others more often isn't penalised).
  const within = group.map((t) => ({ t, ra: avg(mini.get(t.team).ra, mini.get(t.team).raGames) }));
  if (within.every((x) => Number.isFinite(x.ra))) {
    within.sort((x, y) => x.ra - y.ra);
    if (within[1].ra - within[0].ra > EPS) {
      const top = within[0].t;
      const ra = mini.get(top.team);
      const rest = breakTie(group.filter((t) => t !== top), games);
      return [{ t: top, why: `fewest runs allowed vs tied teams (${ra.ra} in ${ra.raGames})` }, ...rest];
    }
  }

  // Step 3: fewest runs allowed all season (per game).
  const season = [...group].sort((x, y) => seasonRaAvg(x) - seasonRaAvg(y));
  if (seasonRaAvg(season[1]) - seasonRaAvg(season[0]) > EPS) {
    const top = season[0];
    const rest = breakTie(group.filter((t) => t !== top), games);
    return [{ t: top, why: `fewest runs allowed all season (${top.RA || 0})` }, ...rest];
  }

  // Dead even on everything the rule book lists: keep run differential order.
  return [...group]
    .sort((x, y) => ((y.RF || 0) - (y.RA || 0)) - ((x.RF || 0) - (x.RA || 0)))
    .map((t) => ({ t, why: null }));
}

// Rank teams. `pct` lets callers (the simulator) rank on a simulated record.
// Returns new objects with `rank` (1-based seed) and `tiebreak` (string or
// null) added.
export function rankTeams(teams, games, { pct = winPct } = {}) {
  const sorted = [...teams].sort((a, b) => pct(b) - pct(a));
  const out = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && Math.abs(pct(sorted[j]) - pct(sorted[i])) < EPS) j++;
    const group = sorted.slice(i, j);
    for (const { t, why } of breakTie(group, games)) {
      const tiebreak = group.length > 1 ? (why ?? "lost the tiebreaker") : null;
      out.push({ ...t, rank: out.length + 1, tiebreak });
    }
    i = j;
  }
  return out;
}
