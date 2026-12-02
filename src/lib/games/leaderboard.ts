"use server";

import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  isGameScoreKey,
  isSubmittableValue,
  normalizePlayerName,
  type GameScoreKey,
} from "./score-rules";

/**
 * The 2026 arcade leaderboard's write path.
 *
 * `game_high_scores` grants anon SELECT only (see 0023), so this action is the
 * single door in. It runs with the service-role key — which bypasses RLS — and
 * therefore has to do the gatekeeping itself, in this order:
 *
 *   1. the board must exist                 (isGameScoreKey)
 *   2. the value must be one the game       (isSubmittableValue)
 *      could actually produce
 *   3. the name must be short and printable (normalizePlayerName)
 *   4. the caller must not be flooding      (rate limit + dedupe below)
 *
 * What this does NOT do is prove the run happened: the game runs in the
 * browser, so the number is client-reported by construction. The caps keep a
 * forged entry inside the range of a believable run, and the admin can delete
 * anything that still looks wrong.
 */

// ── Rate limiting ───────────────────────────────────────────────────────────
// In-memory and therefore per-instance: on serverless each cold instance gets
// its own map, so this throttles a casual flood rather than a distributed one.
// That is the right trade here — a leaderboard for five toy games does not
// justify a Redis dependency, and the real backstop is the per-game cap plus
// admin deletion. If this ever needs to be authoritative, move the counter into
// Postgres (an inserts-per-ip-per-window table) rather than growing this map.

const WINDOW_MS = 5 * 60 * 1000;
const MAX_PER_WINDOW = 12;
/** Identical name+board+value inside this window is treated as a double-submit. */
const DEDUPE_MS = 60 * 1000;

const submissions = new Map<string, number[]>();
const recent = new Map<string, number>();

function sweep(now: number) {
  for (const [key, times] of submissions) {
    const live = times.filter((t) => now - t < WINDOW_MS);
    if (live.length) submissions.set(key, live);
    else submissions.delete(key);
  }
  for (const [key, at] of recent) {
    if (now - at >= DEDUPE_MS) recent.delete(key);
  }
}

/**
 * Best-effort caller identity. Behind Vercel/any proxy the client IP is the
 * first entry of x-forwarded-for; the rest of the chain is the proxies. Falls
 * back to a shared bucket when no header is present (local dev), which is
 * stricter, not looser.
 */
async function callerKey(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return h.get("x-real-ip") ?? "unknown";
}

export interface GameScoreEntry {
  id: string;
  name: string;
  value: number;
  displayValue: string;
  createdAt: string;
}

export interface SubmitScoreInput {
  scoreKey: string;
  name: string;
  value: number;
  displayValue: string;
}

export type SubmitScoreResult =
  | { ok: true; entry: GameScoreEntry }
  | { ok: false; reason: "invalid" | "rate-limited" | "duplicate" | "error" };

export async function submitGameScore(
  input: SubmitScoreInput,
  defaultName = "Player",
): Promise<SubmitScoreResult> {
  const { scoreKey, value } = input;

  if (!isGameScoreKey(scoreKey)) return { ok: false, reason: "invalid" };
  if (typeof value !== "number" || !isSubmittableValue(scoreKey, value)) {
    return { ok: false, reason: "invalid" };
  }

  // Fall back through the caller-supplied default to a literal, so an empty
  // or whitespace-only name can never reach the NOT-NULL/length check as "".
  const name =
    normalizePlayerName(input.name) ||
    normalizePlayerName(defaultName) ||
    "Player";
  // Display text is cosmetic but still stored, so bound it like any other input.
  const displayValue = String(input.displayValue ?? "")
    .trim()
    .slice(0, 32);
  if (!displayValue) return { ok: false, reason: "invalid" };

  const now = Date.now();
  sweep(now);

  const caller = await callerKey();
  const times = submissions.get(caller) ?? [];
  if (times.length >= MAX_PER_WINDOW)
    return { ok: false, reason: "rate-limited" };

  // A re-submitted identical run is almost always a double-click or a retry,
  // not a second genuine run — dropping it keeps the board free of twins.
  const fingerprint = `${caller}|${scoreKey}|${name}|${value}`;
  if (recent.has(fingerprint)) return { ok: false, reason: "duplicate" };

  try {
    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from("game_high_scores")
      .insert({
        score_key: scoreKey,
        player_name: name,
        value,
        display_value: displayValue,
      })
      .select("id, player_name, value, display_value, created_at")
      .single();

    if (error || !data) return { ok: false, reason: "error" };

    submissions.set(caller, [...times, now]);
    recent.set(fingerprint, now);

    return {
      ok: true,
      entry: {
        id: data.id as string,
        name: data.player_name as string,
        value: data.value as number,
        displayValue: data.display_value as string,
        createdAt: data.created_at as string,
      },
    };
  } catch {
    return { ok: false, reason: "error" };
  }
}

// ── Admin moderation ────────────────────────────────────────────────────────
// Same posture as lib/content/actions.ts: re-verify the session server-side and
// then write with the *user's* client, so RLS enforces access at the database
// too. The service-role key above is only for the anonymous submit path, where
// there is no session to carry.

async function requireAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  return supabase;
}

export interface AdminScoreRow extends GameScoreEntry {
  scoreKey: GameScoreKey;
}

/** Every score on every board, newest first. */
export async function listGameScores(): Promise<AdminScoreRow[]> {
  const supabase = await requireAdmin();
  const { data, error } = await supabase
    .from("game_high_scores")
    .select("id, score_key, player_name, value, display_value, created_at")
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);

  return ((data ?? []) as Record<string, unknown>[])
    .filter((r) => isGameScoreKey(r.score_key))
    .map((r) => ({
      id: r.id as string,
      scoreKey: r.score_key as GameScoreKey,
      name: r.player_name as string,
      value: r.value as number,
      displayValue: r.display_value as string,
      createdAt: r.created_at as string,
    }));
}

export async function deleteGameScore(id: string): Promise<void> {
  const supabase = await requireAdmin();
  const { error } = await supabase
    .from("game_high_scores")
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);
}

/** Wipe one board — used by the admin's per-game "Clear" action. */
export async function clearGameBoard(scoreKey: string): Promise<void> {
  if (!isGameScoreKey(scoreKey)) throw new Error("Unknown board");
  const supabase = await requireAdmin();
  const { error } = await supabase
    .from("game_high_scores")
    .delete()
    .eq("score_key", scoreKey);
  if (error) throw new Error(error.message);
}
