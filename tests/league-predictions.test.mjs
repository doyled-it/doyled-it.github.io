import { test } from "node:test";
import assert from "node:assert/strict";
import { clinchStatus, defaultPlayoffSpots } from "../lib/league-predictions.mjs";

const team = (name, W, L, T = 0) => ({ team: name, W, L, T, GP: W + L + T, RF: 0, RA: 0 });

test("defaultPlayoffSpots sizes the bracket to the division", () => {
  assert.equal(defaultPlayoffSpots(11), 6);
  assert.equal(defaultPlayoffSpots(10), 6);
  assert.equal(defaultPlayoffSpots(9), 6);
  assert.equal(defaultPlayoffSpots(7), 4);
  assert.equal(defaultPlayoffSpots(5), 4);
  assert.equal(defaultPlayoffSpots(0), 6);
});

// Fall 2026 at the end of the rain-shortened 9-game season: Bubblegum Boys
// and THE OG still play each other, everyone else is done.
const fall2026 = [
  team("Friars", 7, 2),
  team("Reapers", 6, 3),
  team("Expos", 6, 3),
  team("Bubblegum", 5, 3),
  team("OG", 4, 4),
  team("Vaqueros", 2, 7),
  team("Bombers", 0, 9),
];
const status = (name) =>
  clinchStatus(fall2026.find((t) => t.team === name), fall2026, [], 4, 9);

test("top three are in with four spots", () => {
  for (const n of ["Friars", "Reapers", "Expos"]) assert.equal(status(n).clinched, true, n);
});

test("a team that can still be tied for the last spot has not clinched", () => {
  // OG beating Bubblegum leaves both 5-4; the tiebreak decides 4th.
  assert.equal(status("Bubblegum").clinched, false);
  assert.equal(status("OG").clinched, false);
  assert.equal(status("OG").eliminated, false);
});

test("teams that can't reach the cutoff are eliminated", () => {
  assert.equal(status("Vaqueros").eliminated, true);
  assert.equal(status("Bombers").eliminated, true);
});

test("ties count as half a win", () => {
  const teams = [team("A", 5, 1, 1), team("B", 5, 2), team("C", 1, 6)];
  // A has 5.5 points, B tops out at 5 with nothing left: A can't be caught.
  const s = clinchStatus(teams[0], teams, [], 1, 7);
  assert.equal(s.clinched, true);
});
