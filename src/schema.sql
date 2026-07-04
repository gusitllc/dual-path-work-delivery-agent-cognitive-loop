-- schema.sql — durable tables the mechanism relies on (illustrative)
-- Clean-room. Column types are illustrative; empirically-tuned constants are
-- [WITHHELD — trade secret] and supplied as configuration, not schema.
--
-- The three durable relations underwrite the protocol:
--   * work_chain_index  — one row per ask; PK = origin_ask_ref (idempotency +
--                          escalation-dedup anchor via last_escalated_at).
--   * tasks             — the hub Task (companion disclosure #18).
--   * notes             — append-only progress/resolution artifacts; the
--                          watchdog derives LIVENESS from the newest progress
--                          note per task.
-- The volatile attention queue (the lossy fast path) is deliberately NOT a
-- table — it is in-memory per-persona state that is lost on restart.

-- ── work_chain_index ───────────────────────────────────────────────────────────────────────
-- ONE row per ask. The PRIMARY KEY on origin_ask_ref is the structural guard
-- for idempotent open (INSERT ... ON CONFLICT DO NOTHING) AND the anchor for
-- once-per-window-crossing escalation dedup. last_escalated_at is a MONOTONIC
-- TIMESTAMP, NOT a boolean flag — that is what lets a later crossing re-fire.
CREATE TABLE work_chain_index (
  origin_ask_ref       TEXT        PRIMARY KEY,   -- natural key (deterministic fn of source msg id)
  hub_task_id          TEXT        NOT NULL,      -- the durable hub Task
  channel              TEXT        NOT NULL,      -- mailbox | chat | github | sonar | cr
  assignee_persona_id  TEXT,                      -- who owns the work
  owner_username       TEXT        NOT NULL,      -- data-isolation owner (every read filters on this)
  status               TEXT        NOT NULL DEFAULT 'open',  -- open | degraded | closed
  opening_note_id      TEXT,
  calendar_event_id    TEXT,
  resolution_note_id   TEXT,
  timesheet_entry_id   TEXT,
  last_escalated_at    TIMESTAMPTZ,               -- MONOTONIC; NULL until first escalation
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at            TIMESTAMPTZ
);
CREATE INDEX work_chain_index_open_idx ON work_chain_index (status, channel);

-- ── tasks (the hub — companion disclosure #18) ─────────────────────────
CREATE TABLE tasks (
  hub_task_id          TEXT        PRIMARY KEY,
  owner_username       TEXT        NOT NULL,
  title                TEXT,
  assignee_persona_id  TEXT,
  status               TEXT        NOT NULL DEFAULT 'open',  -- open | done
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── notes (append-only progress / resolution artifacts) ───────────────────
-- The watchdog derives liveness from MAX(created_at) WHERE note_kind='progress'.
-- A 'resolution' note is written only by a genuine closure — the pickup handler
-- can write 'progress' only (the anti-fabrication contract).
CREATE TABLE notes (
  note_id      TEXT        PRIMARY KEY,
  task_id      TEXT        NOT NULL REFERENCES tasks(hub_task_id),
  note_kind    TEXT        NOT NULL,   -- progress | resolution
  title        TEXT,
  content      TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notes_liveness_idx ON notes (task_id, note_kind, created_at DESC);

-- ── The two scoped reads the watchdog runs (schema-firewalled; joined in app) ──
--
-- (1) open chains on the channel of interest:
--       SELECT origin_ask_ref, hub_task_id, assignee_persona_id, owner_username,
--              created_at, last_escalated_at
--         FROM work_chain_index
--        WHERE status = 'open' AND channel = 'mailbox';
--
-- (2) newest progress-note timestamp per hub task (liveness signal):
--       SELECT task_id, MAX(created_at) AS last_progress
--         FROM notes
--        WHERE note_kind = 'progress' AND task_id = ANY($1)
--        GROUP BY task_id;
--
-- Escalation dedup (per window crossing), evaluated in application code:
--   cutoff := now() - STALE_DAYS * interval '1 day'
--   stale            := COALESCE(last_progress, created_at) < cutoff
--   already_escalated:= last_escalated_at IS NOT NULL AND last_escalated_at >= cutoff
--   escalate iff (stale AND NOT already_escalated); then:
--       UPDATE work_chain_index SET last_escalated_at = now()
--        WHERE origin_ask_ref = $1;
--
-- STALE_DAYS, the sweep interval, and related tuning constants are
-- [WITHHELD — trade secret]; the reference uses an illustrative value of 3 days.
