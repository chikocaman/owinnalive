import type { Express, Request, Response } from "express";

const RESULTS_URL = "https://www.flashscore.com/football/malawi/super-league/results/";
const FIXTURES_URL = "https://www.flashscore.com/football/malawi/super-league/fixtures/";
const OVERVIEW_URL = "https://www.flashscore.com/football/malawi/super-league/";
const TOURNAMENT_URL = "https://global.flashscore.ninja/2/x/feed/t_1_120_8S59QGY1_2_en_1";
const EVENT_URL = "https://www.flashscore.com/1/x/feed/df_sui_1_";
const MALAWI_OFFSET_MS = 2 * 60 * 60 * 1000;
const CACHE_MS = 15_000;
const LIVE_CACHE_MS = 10_000;
const PAGE_CACHE_MS = 10 * 60 * 1000;
const BACKOFF_MS = 5 * 60 * 1000;
export const MALAWI_SCOREBOARD_CACHE_SECONDS = CACHE_MS / 1000;
export const MALAWI_TODAY_CACHE_SECONDS = LIVE_CACHE_MS / 1000;

const FLASH_HEADERS = {
  Accept: "text/plain, text/html, */*",
  "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
  "x-fsign": "SW9D1eZo",
  Referer: "https://www.flashscore.com/",
};
const TOURNAMENT_HEADERS = {
  ...FLASH_HEADERS,
  Accept: "text/plain,*/*;q=0.9",
  "Accept-Language": "en-US,en;q=0.9",
  Origin: "https://www.flashscore.com",
  "x-geoip": "1",
  "x-referer": "www.flashscore.com",
  "Cache-Control": "no-cache, no-store, max-age=0",
  Pragma: "no-cache",
};

type FeedFields = Record<string, string>;
export type MalawiMatch = {
  id: string;
  kickoff: number;
  date: string;
  time: string;
  round: string;
  home: string;
  away: string;
  homeScore: number | null;
  awayScore: number | null;
  status: "scheduled" | "live" | "finished" | "postponed";
};

export type MalawiGoal = {
  id: string;
  team: "home" | "away";
  minute: string;
  player: string;
  kind: "goal" | "penalty" | "own-goal";
};

// Full names for players whose Flashscore profile only has an initial.
// Key = the player id at the end of the profile URL (/player/<slug>/<id>/).
const PLAYER_NAME_OVERRIDES: Record<string, string> = {};

const slugify = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** "Fernandes B." + "/player/fernandes-bruno/abc/" -> "Bruno Fernandes". Returns the input if unsure. */
export function fullPlayerName(shortName: string, profileUrl?: string) {
  const [, slug = "", playerId = ""] = profileUrl?.match(/\/player\/([^/]+)\/([^/]+)/) ?? [];
  if (PLAYER_NAME_OVERRIDES[playerId]) return PLAYER_NAME_OVERRIDES[playerId];
  const parts = shortName.match(/^(.+?)\s+((?:[A-ZÀ-Þ]\.[\s-]*)+)$/);
  if (!parts || !slug) return shortName;
  const [, surname, initials] = parts;
  const prefix = `${slugify(surname)}-`;
  if (!slug.startsWith(prefix)) return shortName;
  const given = slug.slice(prefix.length).split("-").filter(Boolean);
  if (!given.length || given[0].length < 2 || given[0][0] !== slugify(initials)[0]) return shortName;
  return `${given.map((word) => word[0].toUpperCase() + word.slice(1)).join(" ")} ${surname}`;
}

/** AB is the coarse state (1 not started, 2 live, 3 over); AC is the detailed stage (12 1st half, 13 2nd half, 38 half time). */
function matchStatus(coarse?: string, stage?: string): MalawiMatch["status"] {
  if (stage === "4" || stage === "5") return "postponed";
  if (coarse === "3" || ["3", "10", "11"].includes(stage ?? "")) return "finished";
  if (coarse === "2" || ["2", "12", "13", "38"].includes(stage ?? "")) return "live";
  return "scheduled";
}

function goalKind(value: string): MalawiGoal["kind"] | undefined {
  const normalized = value.toLowerCase().replace(/[-_]/g, " ");
  if (/\b(missed|saved|failed|wide|off target|no goal|disallowed|cancelled)\b/.test(normalized)) return undefined;
  if (/\bown\s+goal\b/.test(normalized) || normalized.trim() === "og") return "own-goal";
  if (/\bpenalty\b/.test(normalized)) return "penalty";
  return /\bgoal\b/.test(normalized) ? "goal" : undefined;
}

function readFields(record: string): FeedFields {
  return record.split("¬").reduce<FeedFields>((fields, segment) => {
    const splitAt = segment.indexOf("÷");
    if (splitAt > -1) fields[segment.slice(0, splitAt)] = segment.slice(splitAt + 1);
    return fields;
  }, {});
}

function statusPriority(status: MalawiMatch["status"]) {
  return status === "scheduled" ? 0 : status === "live" ? 1 : 2;
}

export function parseMalawiMatchRecords(feed: string): MalawiMatch[] {
  const matches = new Map<string, MalawiMatch>();
  for (const record of Array.from(feed.matchAll(/AA÷([A-Za-z0-9]{8})¬([^~]*)/g))) {
    const id = record[1];
    const fields = readFields(record[2]);
    const kickoffSeconds = Number(fields.AD);
    if (!fields.CX || !fields.AF || !Number.isFinite(kickoffSeconds)) continue;
    const localDate = new Date(kickoffSeconds * 1000 + MALAWI_OFFSET_MS);
    const parsed: MalawiMatch = {
      id,
      kickoff: kickoffSeconds * 1000,
      date: localDate.toISOString().slice(0, 10),
      time: localDate.toISOString().slice(11, 16),
      round: fields.ER || "Super League",
      home: fields.CX,
      away: fields.AF,
      homeScore: fields.AG === undefined || fields.AG === "" ? null : Number(fields.AG),
      awayScore: fields.AH === undefined || fields.AH === "" ? null : Number(fields.AH),
      status: matchStatus(fields.AB, fields.AC),
    };
    const existing = matches.get(id);
    if (!existing || statusPriority(parsed.status) >= statusPriority(existing.status)) matches.set(id, parsed);
  }
  return Array.from(matches.values());
}

export function parseMalawiGoalEvents(feed: string): MalawiGoal[] {
  const goals: MalawiGoal[] = [];
  let active: (Partial<MalawiGoal> & { url?: string }) | null = null;
  const complete = () => {
    if (active?.id && active.team && active.minute && active.player && active.kind) {
      const { url, ...goal } = active as MalawiGoal & { url?: string };
      goals.push({ ...goal, player: fullPlayerName(goal.player, url) });
    }
  };
  for (const segment of feed.split(/[¬~]/)) {
    const splitAt = segment.indexOf("÷");
    if (splitAt < 0) continue;
    const key = segment.slice(0, splitAt);
    const value = segment.slice(splitAt + 1);
    if (key === "III") {
      complete();
      active = { id: value };
    } else if (active && key === "IA") active.team = value === "1" ? "home" : value === "2" ? "away" : undefined;
    else if (active && key === "IB") active.minute = value.replace(/['’]/g, "");
    else if (active && key === "IF") active.player ||= value.trim();
    else if (active && key === "IU") active.url ||= value;
    else if (active && key === "IK") active.kind ||= goalKind(value);
  }
  complete();
  return goals;
}

let scoreboardCache: { expiresAt: number; data: MalawiMatch[] } | null = null;
let tournamentCache: { expiresAt: number; data: MalawiMatch[] } | null = null;
let tournamentInFlight: Promise<MalawiMatch[]> | null = null;
const eventsCache = new Map<string, { expiresAt: number; data: MalawiGoal[] }>();
const EVENTS_CACHE_MS = 10_000;
export const MALAWI_EVENTS_CACHE_SECONDS = EVENTS_CACHE_MS / 1000;

function malawiDateKey(timestamp: number) {
  return new Date(timestamp + MALAWI_OFFSET_MS).toISOString().slice(0, 10);
}

let blockedUntil = 0;
const pageCache = new Map<string, { expiresAt: number; text: string }>();

async function fetchPage(url: string) {
  const cached = pageCache.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.text;
  const text = await fetchText(url);
  pageCache.set(url, { expiresAt: Date.now() + PAGE_CACHE_MS, text });
  return text;
}

async function fetchText(url: string, headers = FLASH_HEADERS) {
  if (Date.now() < blockedUntil) throw new Error("Malawi source is paused after refusing a request");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (response.status === 403 || response.status === 429) blockedUntil = Date.now() + BACKOFF_MS;
    if (!response.ok) throw new Error(`Malawi source returned ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function loadTournamentMatches() {
  if (tournamentCache && tournamentCache.expiresAt > Date.now()) return tournamentCache.data;
  if (tournamentInFlight) return tournamentInFlight;
  tournamentInFlight = fetchText(TOURNAMENT_URL, TOURNAMENT_HEADERS).then((feed) => {
    const data = parseMalawiMatchRecords(feed);
    tournamentCache = { expiresAt: Date.now() + LIVE_CACHE_MS, data };
    return data;
  });
  try {
    return await tournamentInFlight;
  } finally {
    tournamentInFlight = null;
  }
}

export async function loadMalawiTodayScoreboard() {
  const today = malawiDateKey(Date.now());
  return (await loadTournamentMatches())
    .filter((match) => match.date === today)
    .sort((a, b) => a.kickoff - b.kickoff);
}

export async function loadMalawiScoreboard() {
  if (scoreboardCache && scoreboardCache.expiresAt > Date.now()) return scoreboardCache.data;
  const [results, fixtures, overview, tournament] = await Promise.all([
    fetchPage(RESULTS_URL).catch(() => null),
    fetchPage(FIXTURES_URL).catch(() => null),
    fetchPage(OVERVIEW_URL).catch(() => null),
    loadTournamentMatches().catch((error: unknown) => {
      console.warn("[malawi] tournament feed unavailable", error);
      return [];
    }),
  ]);
  const parsed = [
    ...parseMalawiMatchRecords(results ?? ""),
    ...parseMalawiMatchRecords(fixtures ?? ""),
    ...parseMalawiMatchRecords(overview ?? ""),
    ...tournament,
  ];
  if (!parsed.length) throw new Error("Malawi source returned no matches");
  const unique = new Map<string, MalawiMatch>();
  parsed.forEach((match) => {
    const existing = unique.get(match.id);
    if (!existing || statusPriority(match.status) >= statusPriority(existing.status)) unique.set(match.id, match);
  });
  const data = Array.from(unique.values()).sort((a, b) => a.kickoff - b.kickoff);
  scoreboardCache = { expiresAt: Date.now() + CACHE_MS, data };
  return data;
}

export async function loadMalawiEvents(matchId: string) {
  if (!/^[A-Za-z0-9]{8}$/.test(matchId)) throw new Error("Invalid Malawi match id");
  const cached = eventsCache.get(matchId);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const data = parseMalawiGoalEvents(await fetchText(`${EVENT_URL}${matchId}`));
  eventsCache.set(matchId, { expiresAt: Date.now() + EVENTS_CACHE_MS, data });
  return data;
}

export function registerMalawiRoutes(app: Express) {
  app.get("/api/malawi/today", async (_req: Request, res: Response) => {
    try {
      const matches = await loadMalawiTodayScoreboard();
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({ source: "flashscore-malawi-super-league", fetchedAt: Date.now(), matches });
    } catch (error) {
      console.error("[malawi] today scoreboard failed", error);
      res.status(502).json({ error: "Malawi live fixtures are temporarily unavailable" });
    }
  });

  app.get("/api/malawi/scoreboard", async (_req: Request, res: Response) => {
    try {
      const matches = await loadMalawiScoreboard();
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({ source: "flashscore-malawi-super-league", fetchedAt: Date.now(), matches });
    } catch (error) {
      console.error("[malawi] scoreboard failed", error);
      res.status(502).json({ error: "Malawi Super League source is temporarily unavailable" });
    }
  });

  app.get("/api/malawi/events/:matchId", async (req: Request, res: Response) => {
    const matchId = req.params.matchId;
    if (!/^[A-Za-z0-9]{8}$/.test(matchId)) {
      res.status(400).json({ error: "Invalid Malawi match id" });
      return;
    }
    try {
      const events = await loadMalawiEvents(matchId);
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({ source: "flashscore-malawi-super-league", fetchedAt: Date.now(), events });
    } catch (error) {
      console.error("[malawi] events failed", error);
      res.status(502).json({ error: "Malawi goal events are temporarily unavailable" });
    }
  });
}
