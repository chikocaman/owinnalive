// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MatchLedger } from "./MatchLedger";
import { DEFAULT_MATCH_FILTERS, type AppSettings, type Match } from "@/lib/types";

afterEach(cleanup);

const settings: AppSettings = {
  prefix: "$",
  outputStyle: "line",
  viaCredits: true,
  selectedSlugs: ["malawi.super-league"],
  pinnedTeamIds: [],
  displayTimezone: "cat",
  notifications: {
    enabled: false,
    competitionSlugs: [],
    teamIds: [],
    eventTypes: ["goal"],
    quietHoursEnabled: false,
    quietHoursStart: "22:00",
    quietHoursEnd: "07:00",
    pauseAll: false,
    digestEnabled: false,
    digestTime: "08:00",
  },
};

const liveMatch: Match = {
  id: "malawi-live",
  competition: { slug: "malawi.super-league", name: "Malawi Super League", region: "Malawi" },
  date: "2026-12-06",
  home: { name: "Ekhaya", shortName: "Ekhaya", score: 1 },
  away: { name: "Mighty Wanderers", shortName: "Wanderers", score: 0 },
  status: "live",
  rawState: "2",
  statusDetail: "Live",
  shortDetail: "Live",
  kickoff: "15:00",
  goals: [],
  isOvertime: false,
};

describe("MatchLedger initial loading", () => {
  it("shows received fixtures while other score sources are still loading", () => {
    render(
      <MatchLedger
        matches={[liveMatch]}
        settings={settings}
        filter="all"
        query=""
        isLoading
        isRefreshing
        error={null}
        onRefresh={() => undefined}
        onClearFilters={() => undefined}
        onResetMatchday={() => undefined}
        filters={DEFAULT_MATCH_FILTERS}
      />,
    );

    expect(screen.getByText("Ekhaya")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Live match" })).toBeTruthy();
    expect(screen.getByText("Loading remaining scores and Malawi live fixtures")).toBeTruthy();
    expect(screen.queryByText("Loading the matchdesk")).toBeNull();
  });
});
