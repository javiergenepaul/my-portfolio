/**
 * The rules of the 2026 arcade's leaderboard, in one place.
 *
 * Pure data + pure functions, no imports — deliberately, because this module is
 * the *shared* contract between three callers that must agree:
 *
 *   - the games (client)        → which board a run belongs to
 *   - the panel (client)        → how to sort and whether a run is a record
 *   - the server action (node)  → whether a submitted value is even possible
 *
 * If validation lived only on the client it would be advisory. The server
 * re-runs `isSubmittableValue` against these same numbers, so a hand-rolled
 * POST is held to the same bounds as the real game.
 */

export type GameScoreKey =
  | "snake"
  | "tetris"
  | "bomber"
  | "jump-easy"
  | "jump-hard"
  | "hanoi-3"
  | "hanoi-4"
  | "hanoi-5"
  | "hanoi-6";

interface ScoreRule {
  /** Lower is better (Tower of Hanoi counts moves, not points). */
  ascending: boolean;
  /**
   * Smallest value the game can legitimately produce.
   *
   * For Hanoi this is the optimal solution, 2^discs - 1 — it is mathematically
   * impossible to finish in fewer moves, so anything below it is forged.
   */
  min: number;
  /**
   * Largest value the game can plausibly produce. These are generous ceilings,
   * not tight bounds: the goal is to make the board un-poisonable by a
   * 9,999,999,999 entry, not to referee genuine play.
   *
   * Snake is the one hard bound — 10 points per food and 400 cells on the
   * 20×20 grid caps a perfect game at 4,000.
   */
  max: number;
}

const SCORE_RULES: Record<GameScoreKey, ScoreRule> = {
  snake: { ascending: false, min: 1, max: 4_000 },
  tetris: { ascending: false, min: 1, max: 1_000_000 },
  bomber: { ascending: false, min: 1, max: 100_000 },
  "jump-easy": { ascending: false, min: 1, max: 500_000 },
  "jump-hard": { ascending: false, min: 1, max: 500_000 },
  // 2^n - 1 optimal solutions: 7, 15, 31, 63.
  "hanoi-3": { ascending: true, min: 7, max: 10_000 },
  "hanoi-4": { ascending: true, min: 15, max: 10_000 },
  "hanoi-5": { ascending: true, min: 31, max: 10_000 },
  "hanoi-6": { ascending: true, min: 63, max: 10_000 },
};

/** Every board, in the order the admin Hall of Fame lists them. */
export const GAME_SCORE_KEYS = Object.keys(SCORE_RULES) as GameScoreKey[];

/** Human label for a board, used by the admin list. */
export const GAME_SCORE_LABELS: Record<GameScoreKey, string> = {
  snake: "GPM Snake",
  tetris: "GPM Tetris",
  bomber: "Bomber GPM",
  "jump-easy": "GPM Jump — Easy",
  "jump-hard": "GPM Jump — Hard",
  "hanoi-3": "Tower of GPM — 3 discs",
  "hanoi-4": "Tower of GPM — 4 discs",
  "hanoi-5": "Tower of GPM — 5 discs",
  "hanoi-6": "Tower of GPM — 6 discs",
};

/** How many entries a board keeps on display. */
export const SCORE_LIMIT = 10;

/** Longest accepted player name — matches the DB check and the input maxLength. */
export const MAX_NAME_LENGTH = 24;

export function isGameScoreKey(value: unknown): value is GameScoreKey {
  return typeof value === "string" && value in SCORE_RULES;
}

export function isAscendingScoreKey(scoreKey: GameScoreKey): boolean {
  return SCORE_RULES[scoreKey].ascending;
}

/**
 * Is `value` a result this game could actually produce?
 *
 * The server's gate. Rejects non-integers, out-of-range values, and (for Hanoi)
 * anything better than the provably optimal solution.
 */
export function isSubmittableValue(
  scoreKey: GameScoreKey,
  value: number,
): boolean {
  const rule = SCORE_RULES[scoreKey];
  if (!Number.isInteger(value)) return false;
  return value >= rule.min && value <= rule.max;
}

/**
 * Does `candidate` beat `currentBest`? Used for the "New High Score" badge.
 *
 * A null/undefined best means an empty board, so any valid run is a record.
 */
export function isBetterScore(
  scoreKey: GameScoreKey,
  candidate: number,
  currentBest?: number | null,
): boolean {
  if (candidate <= 0) return false;
  if (currentBest === undefined || currentBest === null) return true;
  return isAscendingScoreKey(scoreKey)
    ? candidate < currentBest
    : candidate > currentBest;
}

/** Trim a submitted name to something storable; empty means "use the default". */
export function normalizePlayerName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
}
