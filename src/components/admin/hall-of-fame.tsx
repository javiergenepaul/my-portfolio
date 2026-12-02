"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Trophy, Trash2, RotateCcw } from "lucide-react";
import {
  Button,
  Badge,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  useToast,
} from "@/components";
import {
  listGameScores,
  deleteGameScore,
  clearGameBoard,
  type AdminScoreRow,
} from "@/lib/games/leaderboard";
import {
  GAME_SCORE_KEYS,
  GAME_SCORE_LABELS,
  SCORE_LIMIT,
  isAscendingScoreKey,
  type GameScoreKey,
} from "@/lib/games/score-rules";

/**
 * Moderation for the 2026 arcade leaderboard.
 *
 * Scores are submitted anonymously, so this is the escape hatch: a place to
 * delete an offensive name or an implausible run. Deliberately NOT built on
 * ContentList — these are not authored rows, there is nothing to reorder or
 * publish, and a draft layer would only put a Save button between the admin
 * and removing something that should not be on screen. Deletes apply at once.
 */

const ALL = "all";

export function HallOfFame() {
  const { toast } = useToast();
  const [rows, setRows] = useState<AdminScoreRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [board, setBoard] = useState<GameScoreKey | typeof ALL>(ALL);
  const [pendingDelete, setPendingDelete] = useState<AdminScoreRow | null>(
    null,
  );
  const [pendingClear, setPendingClear] = useState<GameScoreKey | null>(null);

  const refresh = useCallback(async () => {
    try {
      setRows(await listGameScores());
    } catch (e) {
      toast({
        variant: "destructive",
        title: "Couldn't load scores",
        description: e instanceof Error ? e.message : "Unknown error",
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Rows for the selected board, ranked the way players see them. */
  const visible = useMemo(() => {
    const filtered =
      board === ALL ? rows : rows.filter((r) => r.scoreKey === board);

    // Rank within each board so the "#3" here matches the "#3" in the game,
    // including Hanoi's ascending order.
    const rankOf = new Map<string, number>();
    for (const key of GAME_SCORE_KEYS) {
      const ascending = isAscendingScoreKey(key);
      rows
        .filter((r) => r.scoreKey === key)
        .sort((a, b) =>
          a.value !== b.value
            ? ascending
              ? a.value - b.value
              : b.value - a.value
            : a.createdAt.localeCompare(b.createdAt),
        )
        .forEach((r, i) => rankOf.set(r.id, i + 1));
    }

    return filtered
      .map((r) => ({ ...r, rank: rankOf.get(r.id) ?? 0 }))
      .sort((a, b) => {
        if (board === ALL && a.scoreKey !== b.scoreKey) {
          return (
            GAME_SCORE_KEYS.indexOf(a.scoreKey) -
            GAME_SCORE_KEYS.indexOf(b.scoreKey)
          );
        }
        return a.rank - b.rank;
      });
  }, [board, rows]);

  const counts = useMemo(() => {
    const map = new Map<GameScoreKey, number>();
    for (const r of rows) map.set(r.scoreKey, (map.get(r.scoreKey) ?? 0) + 1);
    return map;
  }, [rows]);

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    try {
      await deleteGameScore(pendingDelete.id);
      setRows((prev) => prev.filter((r) => r.id !== pendingDelete.id));
      toast({ title: "Score deleted", duration: 2500 });
      setPendingDelete(null);
    } catch (e) {
      toast({
        variant: "destructive",
        title: "Couldn't delete the score",
        description: e instanceof Error ? e.message : "Unknown error",
      });
    } finally {
      setBusy(false);
    }
  };

  const confirmClear = async () => {
    if (!pendingClear) return;
    setBusy(true);
    try {
      await clearGameBoard(pendingClear);
      setRows((prev) => prev.filter((r) => r.scoreKey !== pendingClear));
      toast({ title: "Board cleared", duration: 2500 });
      setPendingClear(null);
    } catch (e) {
      toast({
        variant: "destructive",
        title: "Couldn't clear the board",
        description: e instanceof Error ? e.message : "Unknown error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <Trophy size={18} className="text-primary" />
            Hall of Fame
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Scores players submitted from the 2026 arcade. The top {SCORE_LIMIT}{" "}
            of each board show in-game — delete anything that shouldn&apos;t be
            there.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Select
            value={board}
            onValueChange={(v) => setBoard(v as GameScoreKey | typeof ALL)}
          >
            <SelectTrigger className="w-[220px]">
              <SelectValue placeholder="All games" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All games ({rows.length})</SelectItem>
              {GAME_SCORE_KEYS.map((key) => (
                <SelectItem key={key} value={key}>
                  {GAME_SCORE_LABELS[key]} ({counts.get(key) ?? 0})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            variant="outline"
            size="icon"
            onClick={() => void refresh()}
            title="Refresh"
            disabled={busy}
          >
            <RotateCcw size={15} />
          </Button>

          {board !== ALL && (counts.get(board) ?? 0) > 0 && (
            <Button
              variant="destructive"
              onClick={() => setPendingClear(board)}
              disabled={busy}
            >
              Clear board
            </Button>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16">Rank</TableHead>
              <TableHead>Player</TableHead>
              {board === ALL && <TableHead>Game</TableHead>}
              <TableHead className="text-right">Score</TableHead>
              <TableHead className="hidden sm:table-cell">Submitted</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length > 0 ? (
              visible.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    #{row.rank}
                    {row.rank > SCORE_LIMIT && (
                      <span
                        className="ml-1 text-[10px]"
                        title={`Below the in-game top ${SCORE_LIMIT}`}
                      >
                        ·
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  {board === ALL && (
                    <TableCell>
                      <Badge variant="secondary" className="font-normal">
                        {GAME_SCORE_LABELS[row.scoreKey]}
                      </Badge>
                    </TableCell>
                  )}
                  <TableCell className="text-right font-mono text-xs">
                    {row.displayValue}
                  </TableCell>
                  <TableCell className="hidden text-xs text-muted-foreground sm:table-cell">
                    {new Date(row.createdAt).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => setPendingDelete(row)}
                      title="Delete score"
                      disabled={busy}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={board === ALL ? 6 : 5}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  {loading ? "Loading scores…" : "No scores submitted yet."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* ── Delete one score ─────────────────────────────────────── */}
      <Dialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this score?</DialogTitle>
            <DialogDescription>
              {pendingDelete && (
                <>
                  <span className="font-medium text-foreground">
                    {pendingDelete.name}
                  </span>{" "}
                  — {pendingDelete.displayValue} on{" "}
                  {GAME_SCORE_LABELS[pendingDelete.scoreKey]}. This can&apos;t
                  be undone, and the next score moves up.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmDelete()}
              disabled={busy}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Clear a whole board ──────────────────────────────────── */}
      <Dialog
        open={Boolean(pendingClear)}
        onOpenChange={(open) => !open && setPendingClear(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear this board?</DialogTitle>
            <DialogDescription>
              {pendingClear && (
                <>
                  Deletes all {counts.get(pendingClear) ?? 0} scores on{" "}
                  <span className="font-medium text-foreground">
                    {GAME_SCORE_LABELS[pendingClear]}
                  </span>
                  . This can&apos;t be undone.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingClear(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmClear()}
              disabled={busy}
            >
              Clear board
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
