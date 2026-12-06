import { describe, expect, it } from "vitest";
import { canStartRefresh, mergeMatchSnapshots, mergePartialMatches, orderMatchesForDisplay, readMatchCache, writeMatchCache } from "./refresh-coordination";
import type { Match } from "./types";

function match(overrides: Partial<Match> = {}): Match {
  return {
    id: "m1",
    competition: { slug: "malawi.super-league", name: "Malawi Super League", region: "Malawi" },
    date: "2026-12-06",
    home: { name: "Ekhaya", shortName: "Ekhaya", score: 1 },
    away: { name: "Wanderers", shortName: "Wanderers", score: 0 },
    status: "live",
    rawState: "in",
    statusDetail: "Live",
    shortDetail: "55'",
    kickoff: "15:00",
    clock: "55'",
    goals: [{ id: "g1", minute: "42", scorer: "Player", side: "home", type: "goal" }],
    isOvertime: false,
    ...overrides,
  };
}

describe("refresh coordination", () => {
  it("allows the first refresh", () => {
    expect(canStartRefresh(false)).toBe(true);
  });

  it("blocks a second refresh while the current score request is active", () => {
    expect(canStartRefresh(true)).toBe(false);
  });

  it("keeps earlier scores while merging each partial competition result", () => {
    const visible = [{ id: "eng-match", score: "1-0" }, { id: "esp-match", score: "0-0" }];
    const refreshed = [{ id: "eng-match", score: "2-0" }];

    expect(mergePartialMatches(visible, refreshed)).toEqual([
      { id: "eng-match", score: "2-0" },
      { id: "esp-match", score: "0-0" },
    ]);
  });

  it("retains same-day matches omitted by the completed refresh", () => {
    const visible = [match(), match({ id: "m2", status: "upcoming", home: { name: "Chitipa", shortName: "Chitipa", score: null } })];
    const refreshed = mergeMatchSnapshots(
      visible,
      [match({ home: { name: "Ekhaya", shortName: "Ekhaya", score: 2 } })],
      "20261206",
      ["malawi.super-league"],
    );

    expect(refreshed).toHaveLength(2);
    expect(refreshed.find((item) => item.id === "m1")?.home.score).toBe(2);
    expect(refreshed.find((item) => item.id === "m2")).toBeDefined();
  });

  it("does not regress a live match to upcoming or clear its scores and scorers", () => {
    const live = match();
    const stale = match({
      status: "upcoming",
      rawState: "scheduled",
      statusDetail: "Scheduled",
      shortDetail: "15:00",
      clock: undefined,
      home: { name: "Ekhaya", shortName: "Ekhaya", score: null },
      away: { name: "Wanderers", shortName: "Wanderers", score: null },
      goals: [],
    });

    expect(mergeMatchSnapshots([live], [stale], "20261206", ["malawi.super-league"])[0]).toMatchObject({
      status: "live",
      home: { score: 1 },
      away: { score: 0 },
      goals: live.goals,
      clock: "55'",
    });
  });

  it("keeps matches scoped to the active date and selected leagues", () => {
    const outsideDate = match({ id: "old", date: "2026-12-05" });
    const outsideLeague = match({ id: "other", competition: { slug: "eng.1", name: "Premier League", region: "England" } });

    expect(mergeMatchSnapshots([outsideDate, outsideLeague], [], "20261206", ["malawi.super-league"])).toEqual([]);
  });

  it("restores cached Malawi scores and scorers only for the matching date and competition", () => {
    const serialized = writeMatchCache(
      [match(), match({ id: "other-league", competition: { slug: "eng.1", name: "Premier League", region: "England" } })],
      "20261206",
      ["malawi.super-league"],
    );

    expect(serialized).not.toBeNull();
    expect(readMatchCache(serialized, "20261206", ["malawi.super-league"])).toMatchObject({
      matches: [{ id: "m1", home: { score: 1 }, goals: [{ scorer: "Player" }] }],
    });
    expect(readMatchCache(serialized, "20261207", ["malawi.super-league"])).toBeNull();
    expect(readMatchCache(serialized, "20261206", ["eng.1"])).toBeNull();
  });

  it("ignores invalid cached scoreboard data", () => {
    expect(readMatchCache("{invalid", "20261206", ["malawi.super-league"])).toBeNull();
    expect(readMatchCache(JSON.stringify({ dateKey: "20261206", savedAt: Date.now(), matches: [{}] }), "20261206", ["malawi.super-league"])).toBeNull();
  });

  it("keeps competition and kickoff order stable when source responses arrive in a different order", () => {
    const selectedSlugs = ["malawi.super-league", "ger.1", "esp.1"];
    const matches = [
      { id: "la-late", competition: { slug: "esp.1" }, kickoff: "21:00" },
      { id: "malawi", competition: { slug: "malawi.super-league" }, kickoff: "15:00" },
      { id: "bundesliga", competition: { slug: "ger.1" }, kickoff: "12:00" },
      { id: "la-early", competition: { slug: "esp.1" }, kickoff: "10:00" },
    ];

    expect(orderMatchesForDisplay(matches, selectedSlugs).map((match) => match.id)).toEqual([
      "malawi",
      "bundesliga",
      "la-early",
      "la-late",
    ]);
    expect(orderMatchesForDisplay([...matches].reverse(), selectedSlugs).map((match) => match.id)).toEqual([
      "malawi",
      "bundesliga",
      "la-early",
      "la-late",
    ]);
  });
});
