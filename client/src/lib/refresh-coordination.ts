export function canStartRefresh(inFlight: boolean): boolean {
  return !inFlight;
}

export function mergePartialMatches<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const matches = new Map(existing.map((match) => [match.id, match]));
  incoming.forEach((match) => matches.set(match.id, match));
  return Array.from(matches.values());
}
