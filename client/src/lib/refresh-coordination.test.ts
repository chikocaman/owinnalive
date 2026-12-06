import { describe, expect, it } from "vitest";
import { canStartRefresh, mergePartialMatches, orderMatchesForDisplay } from "./refresh-coordination";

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
