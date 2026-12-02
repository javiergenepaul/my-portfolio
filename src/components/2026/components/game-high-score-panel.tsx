"use client";

import { useEffect, useMemo, useState } from "react";
import {
  useGameHighScoresStore,
  type GameScoreKey,
  type SaveOutcome,
} from "@/stores";
import { SCORE_LIMIT, MAX_NAME_LENGTH } from "@/lib/games/score-rules";
import { translate, useLocaleRefresh } from "@/i18n";

/**
 * The Hall of Fame panel shared by all five 2026 games.
 *
 * The board is global (Supabase, migration 0023), so unlike the old local
 * version it has real async states: it can be loading, it can fail to load,
 * and a save can be rejected server-side. Each of those is shown rather than
 * swallowed — a player who just set a record should never be left wondering
 * whether it stuck.
 */

const EMPTY_SCORES: ReadonlyArray<{
  id: string;
  name: string;
  value: number;
  displayValue: string;
  createdAt: string;
}> = [];

export function GameHighScorePanel({
  scoreKey,
  title,
  accentColor,
  currentValue,
  currentDisplayValue,
  runToken,
  canSubmit,
  isRecord = false,
  note,
  emptyLabel = "",
}: {
  scoreKey: GameScoreKey;
  title: string;
  accentColor: string;
  currentValue: number;
  currentDisplayValue: string;
  runToken: number;
  canSubmit: boolean;
  isRecord?: boolean;
  note?: string;
  emptyLabel?: string;
}) {
  useLocaleRefresh();
  const playerName = useGameHighScoresStore((state) => state.playerName);
  const setPlayerName = useGameHighScoresStore((state) => state.setPlayerName);
  const saveScore = useGameHighScoresStore((state) => state.saveScore);
  const loadBoard = useGameHighScoresStore((state) => state.loadBoard);
  const refreshBoard = useGameHighScoresStore((state) => state.refreshBoard);
  const scores = useGameHighScoresStore(
    (state) => state.scores[scoreKey] ?? EMPTY_SCORES,
  );
  const status = useGameHighScoresStore(
    (state) => state.status[scoreKey] ?? "idle",
  );

  const [savedRunToken, setSavedRunToken] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<SaveOutcome | null>(null);

  // The panel can mount after the game is already over (it lives in the
  // game-over overlay), so it pulls the board itself rather than assuming the
  // game's own useGameBest already did.
  useEffect(() => {
    void loadBoard(scoreKey);
  }, [loadBoard, scoreKey]);

  useEffect(() => {
    setSavedRunToken(null);
    setFailure(null);
  }, [runToken]);

  const trimmedName = playerName.trim();
  const hasSaved = savedRunToken === runToken;
  const isDisabled = !canSubmit || currentValue <= 0 || hasSaved || saving;

  const helperText = useMemo(() => {
    if (failure) {
      if (failure === "rate-limited")
        return translate("win26.gameUi.tooManySaves" as any);
      if (failure === "duplicate")
        return translate("win26.gameUi.alreadyOnBoard" as any);
      if (failure === "invalid")
        return translate("win26.gameUi.scoreRejected" as any);
      return translate("win26.gameUi.saveFailed" as any);
    }
    if (saving) return translate("win26.gameUi.saving" as any);
    if (hasSaved) return translate("win26.gameUi.savedForRun" as any);
    if (!canSubmit) return translate("win26.gameUi.finishRunToSave" as any);
    if (isRecord) return translate("win26.gameUi.saveNewRecord" as any);
    return note ?? translate("win26.gameUi.saveRunDefault" as any);
  }, [canSubmit, failure, hasSaved, isRecord, note, saving]);

  const handleSave = async () => {
    setSaving(true);
    setFailure(null);
    const outcome = await saveScore(
      scoreKey,
      {
        name: trimmedName,
        value: currentValue,
        displayValue: currentDisplayValue,
      },
      translate("win26.gameUi.defaultPlayer" as any),
    );
    setSaving(false);
    if (outcome === "saved") {
      setSavedRunToken(runToken);
      return;
    }
    // A duplicate means the run is already up there — treat it as done so the
    // player is not invited to keep retrying a save that already counted.
    if (outcome === "duplicate") setSavedRunToken(runToken);
    setFailure(outcome);
  };

  return (
    <div
      className="font-mac flex flex-col gap-3 rounded-xl border p-3"
      style={{
        background: "rgba(255,255,255,0.04)",
        borderColor: "rgba(255,255,255,0.08)",
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div
            className="text-[10px] font-bold uppercase tracking-[0.18em]"
            style={{ color: isRecord ? accentColor : "rgba(255,255,255,0.34)" }}
          >
            {isRecord
              ? translate("win26.gameUi.newHighScore" as any)
              : translate("win26.gameUi.hallOfFame" as any)}
          </div>
          <div className="mt-1 truncate text-[13px] font-semibold text-white">
            {title}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div
            className="text-[10px] font-bold uppercase tracking-[0.16em]"
            style={{ color: "rgba(255,255,255,0.28)" }}
          >
            {translate("win26.gameUi.current" as any)}
          </div>
          <div
            className="mt-1 font-mono text-[14px] font-bold"
            style={{ color: accentColor }}
          >
            {currentDisplayValue}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={playerName}
          maxLength={MAX_NAME_LENGTH}
          onChange={(event) => setPlayerName(event.target.value)}
          placeholder={translate("win26.gameUi.namePlaceholder" as any)}
          className="font-mac min-w-0 flex-1 rounded-[9px] border px-3 py-2 text-[12px] text-white outline-none"
          style={{
            background: "rgba(0,0,0,0.24)",
            borderColor: "rgba(255,255,255,0.10)",
          }}
        />
        <button
          onClick={() => void handleSave()}
          disabled={isDisabled}
          className="font-mac rounded-[9px] border-none px-4 py-2 text-[12px] font-semibold transition-opacity"
          style={{
            background: isDisabled ? "rgba(255,255,255,0.08)" : accentColor,
            color: isDisabled ? "rgba(255,255,255,0.42)" : "#0A0A0A",
            cursor: isDisabled ? "default" : "pointer",
            opacity: isDisabled ? 0.72 : 1,
          }}
        >
          {saving
            ? translate("win26.gameUi.saving" as any)
            : hasSaved
              ? translate("win26.gameUi.saved" as any)
              : translate("win26.gameUi.saveScore" as any)}
        </button>
      </div>

      <div
        className="text-[10px]"
        style={{ color: failure ? "#FCA5A5" : "rgba(255,255,255,0.34)" }}
      >
        {helperText}
      </div>

      <div className="flex flex-col gap-1.5">
        {scores.length > 0 ? (
          scores.slice(0, SCORE_LIMIT).map((entry, index) => (
            <div
              key={entry.id}
              className="flex items-center justify-between gap-3 rounded-[9px] px-2.5 py-2"
              style={{ background: "rgba(255,255,255,0.04)" }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="font-mono text-[11px] font-bold"
                  style={{
                    // Only the podium gets the game's accent; the rest stay
                    // quiet so the top three read at a glance.
                    color: index < 3 ? accentColor : "rgba(255,255,255,0.40)",
                  }}
                >
                  #{index + 1}
                </span>
                <span className="truncate text-[12px] text-white">
                  {entry.name}
                </span>
              </div>
              <span
                className="shrink-0 font-mono text-[11px] font-semibold"
                style={{ color: "rgba(255,255,255,0.72)" }}
              >
                {entry.displayValue}
              </span>
            </div>
          ))
        ) : (
          <div
            className="flex items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-[11px]"
            style={{
              background: "rgba(255,255,255,0.03)",
              color: "rgba(255,255,255,0.28)",
            }}
          >
            <span>
              {status === "loading"
                ? translate("win26.gameUi.loadingScores" as any)
                : status === "error"
                  ? translate("win26.gameUi.couldntLoadScores" as any)
                  : emptyLabel ||
                    translate("win26.gameUi.noSavedScoresYet" as any)}
            </span>
            {status === "error" && (
              <button
                onClick={() => void refreshBoard(scoreKey)}
                className="font-mac shrink-0 rounded-[7px] border-none px-2 py-1 text-[10px] font-semibold"
                style={{
                  background: "rgba(255,255,255,0.10)",
                  color: "rgba(255,255,255,0.72)",
                  cursor: "pointer",
                }}
              >
                {translate("win26.gameUi.retry" as any)}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
