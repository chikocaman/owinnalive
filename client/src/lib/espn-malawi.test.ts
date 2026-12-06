// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMatches } from "./espn";
import { DEFAULT_COMPETITIONS } from "./constants";
import { MALAWI_COMPETITION } from "./malawi";
import type { Competition } from "./types";

const competition: Competition = { slug: "eng.1", name: "Premier League", region: "England" };
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function espnMatch(status: "pre" | "in" = "pre") {
  return {
    id: "espn-match",
    date: "2026-08-16T16:00:00Z",
    status: { type: { state: status, name: status === "in" ? "In Progress" : "Scheduled", detail: "45'" } },
    competitions: [{
      competitors: [
        { homeAway: "home", score: "1", team: { id: "1", displayName: "Home FC" } },
        { homeAway: "away", score: "0", team: { id: "2", displayName: "Away FC" } },
      ],
    }],
  };
}

describe("scorer and Malawi score loading", () => {
  it("includes ESPN fixtures from the prior UTC date that fall on the selected CAT date", async () => {
    const previousUtcDateMatch = { ...espnMatch(), date: "2026-08-15T23:00:00Z" };
    const requestedDates: string[] = [];
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const date = url.match(/dates=(\d{8})/)?.[1];
      if (date) requestedDates.push(date);
      return jsonResponse({ events: date === "20260815" ? [previousUtcDateMatch] : [] });
    }) as unknown as typeof fetch;

    const result = await loadMatches([competition], "20260816");

    expect(requestedDates).toContain("20260815");
    expect(result.matches.map((match) => match.id)).toContain("espn-match");
  });

  it("applies scorer details that arrive after the initial scoreboard result", async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/scoreboard?")) return jsonResponse({ events: [espnMatch("in")] });
      if (url.includes("/summary?")) {
        await new Promise((resolve) => setTimeout(resolve, 1_250));
        return jsonResponse({
          keyEvents: [{
            id: "goal-1",
            text: "Goal! Home FC 1, Away FC 0.",
            clock: { displayValue: "37'" },
            type: { text: "Goal", type: "goal" },
            team: { id: "1" },
            participants: [{ athlete: { displayName: "A. Scorer" } }],
          }],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as unknown as typeof fetch;

    const partials: Array<{ matches: Array<{ goals: Array<{ scorer: string }> }> }> = [];
    await loadMatches([competition], "20260816", [], (partial) => partials.push(partial));
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(partials.some((partial) => partial.matches.some((match) => match.goals.some((goal) => goal.scorer === "A. Scorer")))).toBe(true);
  });

  it("keeps ESPN fixtures available when the Malawi source fails", async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/malawi/scoreboard") return jsonResponse({ error: "unavailable" }, 502);
      if (url.includes("/scoreboard?")) return jsonResponse({ events: [espnMatch()] });
      throw new Error(`Unexpected request: ${url}`);
    }) as unknown as typeof fetch;

    const result = await loadMatches([MALAWI_COMPETITION, competition], "20260816");

    expect(result.matches.map((match) => match.id)).toContain("espn-match");
    expect(result.errors.some((error) => error.startsWith("Malawi Super League:"))).toBe(true);
  });

  it("loads Malawi goal events and preserves Malawi provenance", async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/malawi/scoreboard") {
        return jsonResponse({
          matches: [{
            id: "A1b2C3d4",
            kickoff: 1_786_906_800_000,
            date: "2026-08-16",
            time: "18:00",
            round: "Round 1",
            home: "Blue Eagles",
            away: "Civo United",
            homeScore: 1,
            awayScore: 0,
            status: "live",
          }],
        });
      }
      if (url === "/api/malawi/events/A1b2C3d4") {
        return jsonResponse({ events: [{ id: "goal-1", team: "home", minute: "37", player: "John Banda", kind: "goal" }] });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as unknown as typeof fetch;

    const result = await loadMatches([MALAWI_COMPETITION], "20260816");

    expect(result.matches[0]).toMatchObject({
      id: "malawi-A1b2C3d4",
      goals: [{ scorer: "John Banda", minute: "37", side: "home" }],
      provenance: { scoreboard: "malawi-live", summary: "malawi-live" },
    });
  });

  it("emits today's Malawi fixtures before slower full-scoreboard sources finish", async () => {
    const dateKey = (await import("./espn")).catDateKey(new Date());
    const kickoff = Math.floor(Date.now() / 1000);
    let fullScoreboardFinished = false;
    let malawiLoadedBeforeFullScoreboard = false;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/malawi/today") return jsonResponse({ matches: [{
        id: "A1b2C3d4", kickoff: kickoff * 1000, date: dateKey, time: "15:00", round: "Round 20",
        home: "Dedza Dynamos", away: "MAFCO", homeScore: 2, awayScore: 1, status: "live",
      }] });
      if (url === "/api/malawi/scoreboard") {
        await new Promise((resolve) => setTimeout(resolve, 100));
        fullScoreboardFinished = true;
        return jsonResponse({ matches: [] });
      }
      if (url.startsWith("/api/malawi/events/")) return jsonResponse({ events: [] });
      if (url.startsWith("/api/espn/")) return jsonResponse({ events: [] });
      throw new Error(`Unexpected request: ${url}`);
    }) as unknown as typeof fetch;

    const partials: Array<{ matches: Array<{ id: string; status: string }> }> = [];
    await loadMatches(DEFAULT_COMPETITIONS, dateKey, [], (partial) => {
      partials.push(partial);
      if (partial.matches.some((match) => match.id === "malawi-A1b2C3d4") && !fullScoreboardFinished) {
        malawiLoadedBeforeFullScoreboard = true;
      }
    });

    expect(partials.some((partial) => partial.matches.some((match) => match.id === "malawi-A1b2C3d4"))).toBe(true);
    expect(malawiLoadedBeforeFullScoreboard).toBe(true);
    expect(partials.find((partial) => partial.matches.some((match) => match.id === "malawi-A1b2C3d4"))?.matches).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "malawi-A1b2C3d4", status: "live" }),
    ]));
  });
});
