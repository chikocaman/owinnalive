import type { Match } from "./types";
import { catDateKey } from "./espn";

export function canStartRefresh(inFlight: boolean): boolean {
  return !inFlight;
}

function mergeMatch(previous: Match, incoming: Match): Match {
  const preserveStatus =
    (previous.status === "finished" && (incoming.status === "live" || incoming.status === "upcoming")) ||
    (previous.status === "live" && incoming.status === "upcoming");

  return {
    ...previous,
    ...incoming,
    status: preserveStatus ? previous.status : incoming.status,
    rawState: preserveStatus ? previous.rawState : incoming.rawState,
    statusDetail: preserveStatus ? previous.statusDetail : incoming.statusDetail,
    shortDetail: preserveStatus ? previous.shortDetail : incoming.shortDetail,
    clock: preserveStatus ? previous.clock : incoming.clock,
    period: preserveStatus ? previous.period : incoming.period,
    home: { ...incoming.home, score: incoming.home.score ?? previous.home.score },
    away: { ...incoming.away, score: incoming.away.score ?? previous.away.score },
    goals: incoming.goals.length ? incoming.goals : previous.goals,
    isOvertime: preserveStatus ? previous.isOvertime : incoming.isOvertime,
    penalties: preserveStatus ? previous.penalties : incoming.penalties,
  };
}

export function mergeMatchSnapshots(
  existing: Match[],
  incoming: Match[],
  dateKey: string,
  selectedSlugs: string[],
): Match[] {
  const isInScope = (match: Match) => catDateKey(match.date) === dateKey && selectedSlugs.includes(match.competition.slug);
  const matches = new Map(existing.filter(isInScope).map((match) => [match.id, match]));
  incoming.filter(isInScope).forEach((match) => {
    const previous = matches.get(match.id);
    matches.set(match.id, previous ? mergeMatch(previous, match) : match);
  });
  return Array.from(matches.values());
}

export function mergePartialMatches<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const matches = new Map(existing.map((match) => [match.id, match]));
  incoming.forEach((match) => matches.set(match.id, match));
  return Array.from(matches.values());
}

export function orderMatchesForDisplay<T extends { id: string; kickoff: string; competition: { slug: string } }>(
  matches: T[],
  selectedSlugs: string[],
): T[] {
  const competitionOrder = new Map(selectedSlugs.map((slug, index) => [slug, index]));
  return [...matches].sort((left, right) => {
    const leftOrder = competitionOrder.get(left.competition.slug) ?? selectedSlugs.length;
    const rightOrder = competitionOrder.get(right.competition.slug) ?? selectedSlugs.length;
    return (
      leftOrder - rightOrder ||
      left.competition.slug.localeCompare(right.competition.slug) ||
      left.kickoff.localeCompare(right.kickoff) ||
      left.id.localeCompare(right.id)
    );
  });
}
