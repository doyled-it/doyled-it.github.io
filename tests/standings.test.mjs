import { test } from "node:test";
import assert from "node:assert/strict";
import { rankTeams } from "../lib/standings.mjs";

const g = (away, as, home, hs) => ({ completed: true, away: { team: away, score: as }, home: { team: home, score: hs } });
const team = (name, W, L, RF, RA) => ({ team: name, W, L, T: 0, GP: W + L, RF, RA });
const order = (ranked) => ranked.map((t) => t.team);

// Real Fall 2026 games among the teams that can tie (see league.json).
const games = [
  g("Reapers", 14, "Expos", 11),
  g("Bubblegum", 9, "Expos", 11),
  g("OG", 20, "Bubblegum", 8),
  g("Expos", 11, "Reapers", 10),
  g("Bubblegum", 13, "Reapers", 12),
];

test("win % comes first", () => {
  const r = rankTeams([team("A", 3, 6, 0, 0), team("B", 7, 2, 0, 0)], []);
  assert.deepEqual(order(r), ["B", "A"]);
  assert.equal(r[0].rank, 1);
  assert.equal(r[0].tiebreak, null);
});

test("ties count as half a win (rule 8.1 A example 2)", () => {
  const a = { team: "A", W: 7, L: 7, T: 3, RA: 0 };
  const b = { team: "B", W: 6, L: 5, T: 5, RA: 0 };
  assert.deepEqual(order(rankTeams([a, b], [])), ["B", "A"]);
});

test("split head-to-head falls to runs allowed between the two (Reapers over Expos)", () => {
  const r = rankTeams([team("Expos", 6, 3, 122, 88), team("Reapers", 6, 3, 124, 75)], games);
  assert.deepEqual(order(r), ["Reapers", "Expos"]);
  assert.match(r[0].tiebreak, /fewest runs allowed vs tied teams \(22 in 2\)/);
  assert.equal(r[1].tiebreak, "lost the tiebreaker");
});

test("OG beats Bubblegum: OG takes the 4 seed on head-to-head", () => {
  const sunday = [...games, g("Bubblegum", 3, "OG", 6)];
  const r = rankTeams([team("Bubblegum", 5, 4, 106, 121), team("OG", 5, 4, 114, 87)], sunday);
  assert.deepEqual(order(r), ["OG", "Bubblegum"]);
  assert.match(r[0].tiebreak, /head-to-head vs Bubblegum \(2-0\)/);
});

test("Bubblegum beats OG: three-way tie, Expos best head-to-head, then Bubblegum over Reapers", () => {
  const sunday = [...games, g("Bubblegum", 6, "OG", 3)];
  const r = rankTeams(
    [team("Reapers", 6, 3, 124, 75), team("Expos", 6, 3, 122, 88), team("Bubblegum", 6, 3, 109, 118)],
    sunday,
  );
  // Expos 2-1 vs the group, Bubblegum 1-1, Reapers 1-2; Bubblegum beat Reapers.
  assert.deepEqual(order(r), ["Expos", "Bubblegum", "Reapers"]);
  assert.match(r[0].tiebreak, /best head-to-head among tied teams \(2-1\)/);
  assert.match(r[1].tiebreak, /head-to-head vs Reapers/);
});

test("simulated games with only a winner count for head-to-head", () => {
  const sim = [{ home: { team: "A", score: null }, away: { team: "B", score: null }, winner: "away" }];
  assert.deepEqual(order(rankTeams([team("A", 1, 1, 0, 0), team("B", 1, 1, 0, 0)], sim)), ["B", "A"]);
});

test("no head-to-head and no shared games: fewest runs allowed per game all season", () => {
  const r = rankTeams([team("A", 2, 2, 20, 30), team("B", 3, 3, 20, 30)], []);
  // A allows 7.5/game, B 5/game.
  assert.deepEqual(order(r), ["B", "A"]);
});
