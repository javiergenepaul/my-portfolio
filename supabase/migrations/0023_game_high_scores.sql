-- ─────────────────────────────────────────────────────────────────────────────
-- 0023_game_high_scores — a global Hall of Fame for the 2026 arcade
--
-- Replaces the localStorage board (src/stores/game-high-scores-store.ts), which
-- was per-browser: every visitor saw only their own runs. Scores now live in
-- Postgres so the top 10 is shared by everyone.
--
-- Security posture, deliberately asymmetric:
--   read  → anon SELECT. The board is public; that's the whole point.
--   write → NO anon INSERT, unlike 0022's public testimonials. Submissions go
--           through a server action (src/lib/games/leaderboard.ts) using the
--           service-role key, which validates the score against a per-game cap
--           and rate-limits by IP. Granting anon INSERT would let anyone POST
--           arbitrary rows straight at PostgREST with the publishable key.
--
-- Honest limitation: the *value* is still client-reported — the browser runs
-- the game, so a determined person can submit a plausible-but-unearned score.
-- The caps bound the damage to "believable", and the admin can delete rows
-- (/admin/hall-of-fame). Proving a run genuine would need server-side replay.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.game_high_scores (
  id            uuid        primary key default gen_random_uuid(),

  -- Matches GameScoreKey in src/lib/games/score-rules.ts. Difficulty/disc-count
  -- variants are separate keys ("jump-hard", "hanoi-5") because they are not
  -- comparable boards — 3 discs and 6 discs are different games.
  score_key     text        not null,

  player_name   text        not null check (char_length(player_name) between 1 and 24),

  -- The sortable number. Ascending keys (Hanoi: fewer moves wins) are ordered
  -- the other way at read time; the column itself stays a plain number.
  value         integer     not null check (value > 0),

  -- Pre-formatted for display ("1,240 pts", "31 moves"). Stored rather than
  -- re-derived so the board renders identically to the in-game panel without
  -- the reader needing each game's formatting rules.
  display_value text        not null check (char_length(display_value) <= 32),

  created_at    timestamptz not null default now()
);

-- The only query this table serves: top N for one game. Ordered both ways
-- because Hanoi sorts ascending and everything else descending.
create index if not exists game_high_scores_board_desc_idx
  on public.game_high_scores (score_key, value desc, created_at asc);
create index if not exists game_high_scores_board_asc_idx
  on public.game_high_scores (score_key, value asc, created_at asc);
create index if not exists game_high_scores_created_idx
  on public.game_high_scores (created_at desc);

-- ── Security ────────────────────────────────────────────────────────────────
alter table public.game_high_scores enable row level security;

-- Public board: anyone may read every row.
drop policy if exists game_high_scores_public_read on public.game_high_scores;
create policy game_high_scores_public_read on public.game_high_scores
  for select to anon using (true);

drop policy if exists game_high_scores_admin_all on public.game_high_scores;
create policy game_high_scores_admin_all on public.game_high_scores
  for all to authenticated using (true) with check (true);

-- Grants decide reachability; RLS decides what comes back. anon gets SELECT
-- and nothing else — no INSERT, no UPDATE, no DELETE. Submissions arrive via
-- the service-role server action, which is not subject to these grants.
revoke all on public.game_high_scores from anon;
grant select on public.game_high_scores to anon;

grant select, insert, update, delete on public.game_high_scores to authenticated;
grant all privileges on public.game_high_scores to service_role;
