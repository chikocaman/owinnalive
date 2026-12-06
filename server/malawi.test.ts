import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadMalawiScoreboard, parseMalawiGoalEvents, parseMalawiMatchRecords } from "./malawi";

const originalFetch = global.fetch;
let mockedNow = Date.now();

beforeEach(() => {
  mockedNow += 30_000;
  vi.spyOn(Date, "now").mockReturnValue(mockedNow);
});

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("Malawi Super League source parser", () => {
  it("includes live-only fixtures from the live feed and prefers their live status", async () => {
    const feeds: Record<string, string> = {
      "https://www.flashscore.com/football/malawi/super-league/results/": "",
      "https://www.flashscore.com/football/malawi/super-league/fixtures/":
        "AA÷WEhySrKs¬AD÷1796562000¬AB÷1¬CX÷Chitipa United¬AF÷Red Lions¬AG÷¬AH÷¬ER÷Round 20",
      "https://www.flashscore.com/football/malawi/super-league/":
        "",
      "https://global.flashscore.ninja/401/x/feed/df_live_1_1":
        "AA÷WEhySrKs¬AD÷1796562000¬AB÷2¬CX÷Chitipa United¬AF÷Red Lions¬AG÷1¬AH÷0¬ER÷Round 20~AA÷vudqQMlf¬AD÷1796562000¬AB÷2¬CX÷Ekhaya¬AF÷Mighty Wanderers¬AG÷0¬AH÷0¬ER÷Round 20",
    };
    global.fetch = vi.fn(async (input: RequestInfo | URL) =>
      new Response(feeds[String(input)] || "", { status: 200 }),
    ) as unknown as typeof fetch;

    const matches = await loadMalawiScoreboard();

    expect(matches).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "WEhySrKs", status: "live", homeScore: 1, awayScore: 0 }),
      expect.objectContaining({ id: "vudqQMlf", status: "live" }),
    ]));
    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  it("still serves competition fixtures when the optional live feed is unavailable", async () => {
    const feeds: Record<string, string> = {
      "https://www.flashscore.com/football/malawi/super-league/results/": "",
      "https://www.flashscore.com/football/malawi/super-league/fixtures/":
        "AA÷WEhySrKs¬AD÷1796562000¬AB÷1¬CX÷Chitipa United¬AF÷Red Lions¬AG÷¬AH÷¬ER÷Round 20",
      "https://www.flashscore.com/football/malawi/super-league/": "",
    };
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "https://global.flashscore.ninja/401/x/feed/df_live_1_1") {
        return new Response("", { status: 503 });
      }
      return new Response(feeds[String(input)] || "", { status: 200 });
    }) as unknown as typeof fetch;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const matches = await loadMalawiScoreboard();

    expect(matches).toEqual([expect.objectContaining({ id: "WEhySrKs", status: "scheduled" })]);
    expect(warn).toHaveBeenCalledWith("[malawi] live feed unavailable", expect.any(Error));
  });

  it("normalizes scheduled, live, and finished match records without inventing fixtures", () => {
    const feed = [
      "AA÷A1b2C3d4¬AD÷1780000000¬AB÷1¬CX÷Big Bullets¬AF÷Silver Strikers¬AG÷¬AH÷¬ER÷Round 1",
      "AA÷E5f6G7h8¬AD÷1780003600¬AB÷2¬CX÷Mighty Wanderers¬AF÷Kamuzu Barracks¬AG÷1¬AH÷0¬ER÷Round 1",
      "AA÷I9j0K1l2¬AD÷1779990000¬AB÷3¬CX÷Nyasa Big Bullets¬AF÷Karonga United¬AG÷2¬AH÷1¬ER÷Round 1",
    ].join("~");
    const matches = parseMalawiMatchRecords(feed);
    expect(matches).toHaveLength(3);
    expect(matches.map((match) => match.status)).toEqual(["scheduled", "live", "finished"]);
    expect(matches[0].homeScore).toBeNull();
    expect(matches[1].homeScore).toBe(1);
  });

  it("extracts scorer, side, minute, and penalty goal kind from event records", () => {
    const feed = [
      "III÷goal-1¬IA÷1¬IB÷37'¬IF÷John Banda¬IK÷Goal",
      "III÷goal-2¬IA÷2¬IB÷83'¬IF÷Lina Phiri¬IK÷Goal",
      "III÷goal-3¬IA÷1¬IB÷90'¬IF÷Peter Mbewe¬IK÷Penalty",
      "III÷goal-4¬IA÷2¬IB÷90+2'¬IF÷Mary Chisale¬IK÷Own Goal",
      "III÷missed-penalty¬IA÷1¬IB÷90'¬IF÷Peter Mbewe¬IK÷Missed Penalty",
    ].join("~");
    expect(parseMalawiGoalEvents(feed)).toEqual([
      { id: "goal-1", team: "home", minute: "37", player: "John Banda", kind: "goal" },
      { id: "goal-2", team: "away", minute: "83", player: "Lina Phiri", kind: "goal" },
      { id: "goal-3", team: "home", minute: "90", player: "Peter Mbewe", kind: "penalty" },
      { id: "goal-4", team: "away", minute: "90+2", player: "Mary Chisale", kind: "own-goal" },
    ]);
  });
});
