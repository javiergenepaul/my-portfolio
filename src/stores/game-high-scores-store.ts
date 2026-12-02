import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { createClient } from "@/lib/supabase/client";
import {
  SCORE_LIMIT,
  isAscendingScoreKey,
  type GameScoreKey,
} from "@/lib/games/score-rules";
import { submitGameScore } from "@/lib/games/leaderboard";

/**
 * The 2026 arcade's shared leaderboard.
 *
 * Previously this persisted every score to localStorage, which meant each
 * visitor saw only their own runs. Boards now come from `game_high_scores`
 * (migration 0023) so the top 10 is global.
 *
 * Reads go straight to Supabase with the browser anon client — the same
 * pattern as content-store — because the board is public and a server
 * roundtrip would buy nothing. Writes do NOT: anon has no INSERT grant, so
 * `save` calls the `submitGameScore` server action, which validates the value
 * against the per-game caps before touching the table.
 *
 * Only `playerName` is still persisted; it is a convenience (don't retype your
 * name every run), not data. The scores map is in-memory and refetched per
 * session so one browser never shows a stale or private board.
 */

export type { GameScoreKey };
export { isAscendingScoreKey, isBetterScore } from "@/lib/games/score-rules";

export interface GameHighScoreEntry {
  id: string;
  name: string;
  value: number;
  displayValue: string;
  /** ISO timestamp from Postgres. */
  createdAt: string;
}

export type BoardStatus = "idle" | "loading" | "ready" | "error";

/** Why a save didn't land, in the panel's terms. */
export type SaveOutcome =
  | "saved"
  | "invalid"
  | "rate-limited"
  | "duplicate"
  | "error";

interface GameHighScoreState {
  playerName: string;
  scores: Partial<Record<GameScoreKey, GameHighScoreEntry[]>>;
  status: Partial<Record<GameScoreKey, BoardStatus>>;
  setPlayerName: (playerName: string) => void;
  /** Fetch a board once per session; concurrent callers share the request. */
  loadBoard: (scoreKey: GameScoreKey) => Promise<void>;
  /** Re-fetch a board even if it's already loaded. */
  refreshBoard: (scoreKey: GameScoreKey) => Promise<void>;
  saveScore: (
    scoreKey: GameScoreKey,
    entry: { name: string; value: number; displayValue: string },
    defaultName?: string,
  ) => Promise<SaveOutcome>;
}

/** In-flight fetches, so two games mounting at once issue one request each. */
const inFlight = new Map<GameScoreKey, Promise<void>>();

async function fetchBoard(
  scoreKey: GameScoreKey,
): Promise<GameHighScoreEntry[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("game_high_scores")
    .select("id, player_name, value, display_value, created_at")
    .eq("score_key", scoreKey)
    // Hanoi counts moves, so its board climbs the other way. The tie-break on
    // created_at makes an equalled score rank behind the one that got there
    // first — matching how the old local board behaved.
    .order("value", { ascending: isAscendingScoreKey(scoreKey) })
    .order("created_at", { ascending: true })
    .limit(SCORE_LIMIT);

  if (error) throw new Error(error.message);

  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string,
    name: r.player_name as string,
    value: r.value as number,
    displayValue: r.display_value as string,
    createdAt: r.created_at as string,
  }));
}

export const useGameHighScoresStore = create<GameHighScoreState>()(
  persist(
    (set, get) => ({
      playerName: "",
      scores: {},
      status: {},

      setPlayerName: (playerName) => set({ playerName }),

      refreshBoard: async (scoreKey) => {
        set((state) => ({
          status: { ...state.status, [scoreKey]: "loading" },
        }));
        try {
          const entries = await fetchBoard(scoreKey);
          set((state) => ({
            scores: { ...state.scores, [scoreKey]: entries },
            status: { ...state.status, [scoreKey]: "ready" },
          }));
        } catch {
          // Keep whatever was already on screen — a failed refresh should not
          // blank a board the player is looking at.
          set((state) => ({
            status: { ...state.status, [scoreKey]: "error" },
          }));
        }
      },

      loadBoard: async (scoreKey) => {
        const status = get().status[scoreKey];
        if (status === "ready" || status === "loading") {
          return inFlight.get(scoreKey) ?? Promise.resolve();
        }
        const request = get()
          .refreshBoard(scoreKey)
          .finally(() => inFlight.delete(scoreKey));
        inFlight.set(scoreKey, request);
        return request;
      },

      saveScore: async (scoreKey, entry, defaultName) => {
        const result = await submitGameScore(
          {
            scoreKey,
            name: entry.name,
            value: entry.value,
            displayValue: entry.displayValue,
          },
          defaultName,
        );

        if (!result.ok) return result.reason;

        // Splice the new row in locally so the board updates instantly, then
        // let the authoritative order come from the server's own sort.
        const ascending = isAscendingScoreKey(scoreKey);
        const next = [...(get().scores[scoreKey] ?? []), result.entry]
          .sort((left, right) => {
            if (left.value !== right.value) {
              return ascending
                ? left.value - right.value
                : right.value - left.value;
            }
            return left.createdAt.localeCompare(right.createdAt);
          })
          .slice(0, SCORE_LIMIT);

        set((state) => ({
          scores: { ...state.scores, [scoreKey]: next },
          status: { ...state.status, [scoreKey]: "ready" },
        }));

        return "saved";
      },
    }),
    {
      name: "portfolio-game-high-scores",
      storage: createJSONStorage(() =>
        typeof window !== "undefined" ? localStorage : (null as any),
      ),
      // Scores are server-owned now; only the typed-in name is worth keeping.
      partialize: (state) => ({ playerName: state.playerName }),
      // v1 persisted a whole scores map. Dropping it on rehydrate stops stale
      // per-browser boards from being merged in alongside the global ones.
      version: 2,
      migrate: (persisted) => ({
        playerName:
          (persisted as { playerName?: string } | null)?.playerName ?? "",
      }),
    },
  ),
);

/**
 * Current leading value on a board, loading it on mount.
 *
 * Games call this to decide whether a finished run is a new record. It has to
 * fetch, because the record is now global — unlike the old local board, the
 * number a player has to beat is not already sitting in their browser.
 *
 * Returns null while the board is still loading or empty, which the callers'
 * `isBetterScore` treats as "anything wins". That is the right failure mode:
 * briefly over-celebrating a run is better than silently swallowing a genuine
 * record, and the server sorts the board authoritatively either way.
 */
export function useGameBest(scoreKey: GameScoreKey): number | null {
  const loadBoard = useGameHighScoresStore((state) => state.loadBoard);
  const best = useGameHighScoresStore(
    (state) => state.scores[scoreKey]?.[0]?.value ?? null,
  );

  useEffect(() => {
    void loadBoard(scoreKey);
  }, [loadBoard, scoreKey]);

  return best;
}
