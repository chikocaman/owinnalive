import { describe, expect, it } from "vitest";
import { canStartRefresh, mergePartialMatches } from "./refresh-coordination";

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
});
