export function canStartRefresh(inFlight: boolean): boolean {
  return !inFlight;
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
