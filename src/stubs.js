/**
 * stubs.js — injectable, in-memory test doubles for core.js
 * ───────────────────────────────────────────────────────────
 * Clean-room, dependency-free. No real database, no providers, no
 * credentials, no network. These stand in for the production seams:
 *
 *   - createStore()   ≈ the aios-core-db facade over three tables
 *                       (tasks, notes, work_chain_index). See schema.sql for
 *                       the shape these mirror. The chain table's PRIMARY KEY
 *                       on origin_ask_ref is modelled by a Map keyed on that
 *                       reference, so a second insert is a no-op (idempotent).
 *   - createClock()   ≈ a controllable clock so a test can ADVANCE time and
 *                       cross the staleness window deterministically (in prod
 *                       this is Date.now()).
 *   - createEventBus() ≈ the shared event bus (kernel.bus).
 *
 * Everything is intentionally simple and synchronous-ish (async signatures kept
 * so the seam matches a real DB facade).
 */

'use strict';

/** A controllable clock. now() returns the current virtual time; advance() moves it. */
export function createClock(startMs = Date.parse('2026-07-01T00:00:00Z')) {
  let t = startMs;
  return {
    now() { return t; },
    advanceDays(d) { t += d * 86400000; return t; },
    advanceMs(ms) { t += ms; return t; },
    set(ms) { t = ms; },
  };
}

/** Minimal synchronous event bus with an emit spy for assertions. */
export function createEventBus() {
  const listeners = new Map();
  const emitted = [];
  return {
    on(evt, fn) {
      if (!listeners.has(evt)) listeners.set(evt, []);
      listeners.get(evt).push(fn);
    },
    emit(evt, payload) {
      emitted.push({ evt, payload });
      for (const fn of listeners.get(evt) || []) { try { fn(payload); } catch { /* non-fatal */ } }
    },
    emittedOf(evt) { return emitted.filter((e) => e.evt === evt); },
    all() { return emitted.slice(); },
  };
}

/**
 * In-memory store mirroring the three tables the mechanism touches. The chain
 * map is keyed on origin_ask_ref to model the PRIMARY KEY idempotency guard.
 */
export function createStore() {
  let taskSeq = 0;
  let noteSeq = 0;
  const tasks = new Map();          // hub_task_id -> task row
  const notes = [];                 // append-only note rows
  const chains = new Map();         // origin_ask_ref -> chain row (PK)

  return {
    // ── tasks ──────────────────────────────────────────────
    async insertTask(row) {
      const id = `task_${++taskSeq}`;
      tasks.set(id, { hub_task_id: id, ...row });
      return id;
    },
    async setTaskStatus(hubTaskId, status) {
      const t = tasks.get(hubTaskId); if (t) t.status = status;
    },

    // ── notes (append-only progress / resolution artifacts) ──────────
    async insertNote(row) {
      const id = `note_${++noteSeq}`;
      notes.push({ note_id: id, ...row });
      return id;
    },
    /** Map(hub_task_id -> newest 'progress'-note timestamp) for the given ids. */
    async latestProgressByTask(taskIds) {
      const wanted = new Set(taskIds);
      const map = new Map();
      for (const n of notes) {
        if (n.note_kind !== 'progress') continue;
        if (!wanted.has(n.task_id)) continue;
        const prev = map.get(n.task_id);
        if (prev == null || n.created_at > prev) map.set(n.task_id, n.created_at);
      }
      return map;
    },

    // ── work_chain_index (PK = origin_ask_ref → idempotent) ──────────
    async readChain(originAskRef) {
      return chains.get(originAskRef) || null;
    },
    /** INSERT ... ON CONFLICT DO NOTHING — returns true only if THIS inserted. */
    async insertChainIfAbsent(row) {
      if (chains.has(row.origin_ask_ref)) return false;
      chains.set(row.origin_ask_ref, { ...row });
      return true;
    },
    async setChainStatus(originAskRef, status) {
      const c = chains.get(originAskRef); if (c) { c.status = status; if (status === 'closed') c.closed_at = null; }
    },
    async stampEscalated(originAskRef, atMs) {
      const c = chains.get(originAskRef); if (c) c.last_escalated_at = atMs;
    },
    async openChains() {
      const out = [];
      for (const c of chains.values()) if (c.status === 'open') out.push({ ...c });
      return out;
    },

    // ── test-only introspection ──────────────────────────────
    __notes: notes,
    __chains: chains,
    __tasks: tasks,
    __progressCount(hubTaskId) {
      return notes.filter((n) => n.task_id === hubTaskId && n.note_kind === 'progress').length;
    },
    __escalationCount(hubTaskId) {
      return notes.filter((n) => n.task_id === hubTaskId && n.title === 'Escalation').length;
    },
    __hasResolution(hubTaskId) {
      return notes.some((n) => n.task_id === hubTaskId && n.note_kind === 'resolution');
    },
  };
}

export default { createClock, createEventBus, createStore };
