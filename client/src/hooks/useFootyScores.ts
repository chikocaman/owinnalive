/**
 * FootyScores Pro — Matchday Ledger state controller.
 * A single React hook coordinates preferences, directory caching, and live ESPN refreshes.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_COMPETITIONS,
  DEFAULT_SETTINGS,
  LIVE_REFRESH_INTERVAL_MS,
  SCORE_REFRESH_INTERVAL_MS,
  STORAGE,
} from "@/lib/constants";
import { catDateKey, getDirectory, loadMatches } from "@/lib/espn";
import type { AppSettings, Competition, DataState, Match } from "@/lib/types";
import { parsePersistedView } from "@/lib/view-state";
import { canStartRefresh, mergeMatchSnapshots, orderMatchesForDisplay, readMatchCache, writeMatchCache } from "@/lib/refresh-coordination";

function readView() {
  const today = catDateKey(new Date());
  try {
    const raw = localStorage.getItem(STORAGE.view);
    // Keep a chosen date only on the day it was chosen; a new day opens on today.
    if (JSON.parse(raw || "null")?.savedOn === today) return parsePersistedView(raw).dateKey || today;
  } catch {
    // Fall through to today.
  }
  return today;
}

function readSettings(): AppSettings {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE.settings) || "null") as Partial<AppSettings> | null;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      selectedSlugs: Array.from(new Set([...(parsed?.selectedSlugs?.length ? parsed.selectedSlugs : DEFAULT_SETTINGS.selectedSlugs), "malawi.super-league"])),
      pinnedTeamIds: Array.isArray(parsed?.pinnedTeamIds) ? parsed.pinnedTeamIds : DEFAULT_SETTINGS.pinnedTeamIds,
      displayTimezone: parsed?.displayTimezone === "local" ? "local" : DEFAULT_SETTINGS.displayTimezone,
      notifications: { ...DEFAULT_SETTINGS.notifications, ...(parsed?.notifications || {}) },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useFootyScores() {
  const [settings, setSettings] = useState<AppSettings>(readSettings);
  const [dateKey, setDateKey] = useState(readView);
  const [directory, setDirectory] = useState<Competition[]>(DEFAULT_COMPETITIONS);
  const [directoryLoading, setDirectoryLoading] = useState(true);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [data, setData] = useState<DataState>(() => {
    try {
      const cached = readMatchCache(localStorage.getItem(STORAGE.matchCache), dateKey, settings.selectedSlugs);
      return {
        matches: cached?.matches || [],
        isLoading: !cached,
        isRefreshing: Boolean(cached),
        error: null,
        lastUpdated: cached?.savedAt || null,
      };
    } catch {
      return { matches: [], isLoading: true, isRefreshing: false, error: null, lastUpdated: null };
    }
  });
  const refreshRequestRef = useRef(0);
  const refreshInFlightRef = useRef<string | null>(null);

  useEffect(() => {
    localStorage.setItem(STORAGE.settings, JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    const previous = parsePersistedView(localStorage.getItem(STORAGE.view));
    localStorage.setItem(STORAGE.view, JSON.stringify({ ...previous, dateKey, savedOn: catDateKey(new Date()) }));
  }, [dateKey]);

  useEffect(() => {
    let current = true;
    setDirectoryLoading(true);
    // Without a cached directory this is hundreds of requests, so let scores load first.
    const delay = localStorage.getItem(STORAGE.directory) ? 0 : 3_000;
    const timer = window.setTimeout(() => {
      getDirectory()
        .then((competitions) => {
          if (!current) return;
          setDirectory(competitions);
          setDirectoryError(null);
        })
        .catch(() => {
          if (!current) return;
          setDirectoryError("Competition search is temporarily unavailable. Your selected leagues can still load.");
        })
        .finally(() => current && setDirectoryLoading(false));
    }, delay);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, []);

  const selectedCompetitions = useMemo(() => {
    const map = new Map(directory.map((competition) => [competition.slug, competition]));
    return settings.selectedSlugs.map((slug) => map.get(slug) || DEFAULT_COMPETITIONS.find((competition) => competition.slug === slug)).filter(Boolean) as Competition[];
  }, [directory, settings.selectedSlugs]);
  const selectedSlugsKey = settings.selectedSlugs.join("|");

  useEffect(() => {
    try {
      const cached = writeMatchCache(data.matches, dateKey, settings.selectedSlugs);
      if (cached) localStorage.setItem(STORAGE.matchCache, cached);
    } catch (error) {
      console.warn("[scores] could not persist the last scoreboard", error);
    }
  }, [data.matches, dateKey, selectedSlugsKey]);

  const matchesRef = useRef<Match[]>([]);
  useEffect(() => {
    matchesRef.current = data.matches;
  }, [data.matches]);

  const refresh = useCallback(
    async (refreshing = false) => {
      // Only skip if this same view is already loading; a new date or league starts at once.
      const viewKey = `${dateKey}|${selectedCompetitions.map((competition) => competition.slug).join("|")}`;
      if (!canStartRefresh(refreshInFlightRef.current === viewKey)) return;
      refreshInFlightRef.current = viewKey;
      const requestId = ++refreshRequestRef.current;
      if (!selectedCompetitions.length) {
        setData({ matches: [], isLoading: false, isRefreshing: false, error: null, lastUpdated: Date.now() });
        refreshInFlightRef.current = null;
        return;
      }
      // Keep saved scores and scorers on screen while fresh ones load.
      setData((previous) => {
        const kept = mergeMatchSnapshots([], previous.matches, dateKey, settings.selectedSlugs);
        return { ...previous, matches: kept, isLoading: !kept.length, isRefreshing: kept.length > 0 || refreshing, error: null };
      });
      const loadingWatchdog = window.setTimeout(() => {
        if (requestId !== refreshRequestRef.current) return;
        setData((previous) => ({
          ...previous,
          isLoading: false,
          isRefreshing: false,
          error: previous.matches.length ? "Score sources are taking longer than expected. Showing the last available fixtures." : "Score sources are taking longer than expected. Try Refresh scores in a moment.",
          lastUpdated: Date.now(),
        }));
      }, 16_000);
      try {
        // Passing the previous poll's matches lets score enrichment skip
        // matches that haven't changed (see alreadyFullyEnriched in espn.ts).
        const result = await Promise.race([
          loadMatches(selectedCompetitions, dateKey, matchesRef.current, (partial) => {
            if (requestId !== refreshRequestRef.current || !partial.matches.length) return;
            setData((previous) => ({
              ...previous,
              matches: orderMatchesForDisplay(
                mergeMatchSnapshots(previous.matches, partial.matches, dateKey, settings.selectedSlugs),
                settings.selectedSlugs,
              ),
              isRefreshing: true,
              error: null,
              lastUpdated: Date.now(),
            }));
          }),
          new Promise<{ matches: Match[]; errors: string[] }>((resolve) =>
            window.setTimeout(() => resolve({ matches: [], errors: ["Score sources timed out"] }), 20_000),
          ),
        ]);
        if (requestId !== refreshRequestRef.current) return;
        window.clearTimeout(loadingWatchdog);
        setData((previous) => ({
          matches: orderMatchesForDisplay(
            mergeMatchSnapshots(previous.matches, result.matches, dateKey, settings.selectedSlugs),
            settings.selectedSlugs,
          ),
          isLoading: false,
          isRefreshing: false,
          error: result.errors.length === selectedCompetitions.length || result.errors.includes("Score sources timed out")
            ? "Score sources are taking longer than expected. Showing the last available fixtures; try Refresh in a moment."
            : null,
          lastUpdated: Date.now(),
        }));
      } catch {
        window.clearTimeout(loadingWatchdog);
        if (requestId !== refreshRequestRef.current) return;
        setData((previous) => ({ ...previous, isLoading: false, isRefreshing: false, error: "Scores could not be loaded right now. Please try Refresh." }));
      } finally {
        if (requestId === refreshRequestRef.current) refreshInFlightRef.current = null;
      }
    },
    [dateKey, selectedSlugsKey, selectedCompetitions],
  );

  useEffect(() => {
    void refresh(false);
  }, [refresh]);

  const hasLiveMatch = data.matches.some((match) => match.status === "live");

  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh(true);
    };
    const interval = window.setInterval(refreshIfVisible, hasLiveMatch ? LIVE_REFRESH_INTERVAL_MS : SCORE_REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [refresh, hasLiveMatch]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => setSettings((previous) => ({ ...previous, ...patch })), []);
  const toggleCompetition = useCallback((slug: string) => {
    setSettings((previous) => ({
      ...previous,
      selectedSlugs: previous.selectedSlugs.includes(slug)
        ? previous.selectedSlugs.filter((item) => item !== slug)
        : [...previous.selectedSlugs, slug],
    }));
  }, []);
  const togglePinnedTeam = useCallback((teamId: string) => {
    setSettings((previous) => ({
      ...previous,
      pinnedTeamIds: previous.pinnedTeamIds.includes(teamId)
        ? previous.pinnedTeamIds.filter((item) => item !== teamId)
        : [...previous.pinnedTeamIds, teamId],
    }));
  }, []);

  return {
    settings,
    updateSettings,
    toggleCompetition,
    togglePinnedTeam,
    dateKey,
    setDateKey,
    directory,
    directoryLoading,
    directoryError,
    selectedCompetitions,
    data,
    refresh,
  };
}
