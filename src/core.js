/**
 * core.js — Dual-Path Work Delivery into an Agent Cognitive Loop
 * ───────────────────────────────────────────────────────────
 * Clean-room, dependency-free reference implementation of the mechanism
 * disclosed in DEFENSIVE-PUBLICATION.md. Demonstrates:
 *
 *   (A) a LOSSY in-process fast path (attention-queue enqueue via a shared
 *       carrier — configBridge, else globalThis — with NO retry and NO ack);
 *   (B) a DURABLE work-chain hub (idempotent on a natural origin_ask_ref key)
 *       that carries correctness independently of the fast path;
 *   (C) a WATCHDOG that derives liveness by joining the newest progress note
 *       per task and escalates a stale chain EXACTLY ONCE per staleness-window
 *       crossing (last_escalated_at >= cutoff — a monotonic timestamp test, not
 *       a boolean flag), so a later crossing re-escalates;
 *   (D) ACT-phase dispatch through an extensible work-handler registry inside a
 *       PERCEIVE-REASON-PLAN-ACT-REFLECT cognitive loop; and
 *   (E) an anti-fabrication email handler that, by contract, posts only an
 *       attestable "picked up" progress note — so a hallucinated "done" can
 *       never silence the watchdog.
 *
 * No providers, no credentials, no network. All I/O is through an injectable
 * store + clock + event bus (see stubs.js). ESM.
 */

'use strict';

const DAY_MS = 86400000;

/* ════════════════════════════════════════════════════════════════════════
 * PART A — The lossy in-process fast path (shared-carrier attention bridge)
 * ════════════════════════════════════════════════════════════════════════
 *
 * The comms surface and the resident attention engine run in the SAME process
 * but hold different handles. The bridge publishes the engine onto a shared
 * carrier (configBridge, else globalThis) and resolves it back. Every operation
 * is soft-fail: a missing engine returns false, NEVER throws. There is no retry
 * and no acknowledgement — the fast path is intentionally lossy. Correctness is
 * NOT carried here; it is carried by the durable work-chain (Part B).
 */

const GLOBAL_KEY = '__personaServices';

/** Publish the attention engine onto the shared carriers (idempotent). */
export function publishAttentionEngine(configBridge, engine) {
  if (!engine) return;
  try {
    if (configBridge && typeof configBridge === 'object') {
      configBridge.attentionEngine = engine;
    }
  } catch { /* frozen carrier — fall through to global */ }
  try {
    globalThis[GLOBAL_KEY] = { attentionEngine: engine };
  } catch { /* non-fatal */ }
}

/** Resolve the resident attention engine from any available shared carrier. */
export function resolveAttentionEngine(configBridge) {
  const fromBridge = configBridge?.attentionEngine
    || configBridge?.personaServices?.attentionEngine;
  if (fromBridge?.pushItem) return fromBridge;
  const fromGlobal = globalThis[GLOBAL_KEY]?.attentionEngine;
  if (fromGlobal?.pushItem) return fromGlobal;
  return null;
}

/**
 * FAST PATH: best-effort, lossy enqueue of a work item for a persona. Returns
 * true only when the resident engine accepted it. A missing engine, a frozen
 * carrier, or a throwing engine all return false — nothing is retried and
 * nothing is lost, because the durable chain already exists (Part B) and the
 * watchdog (Part C) is the safety net.
 */
export function enqueueFast(configBridge, personaId, item) {
  if (!personaId || !item) return false;
  const engine = resolveAttentionEngine(configBridge);
  if (!engine) return false;
  try {
    return engine.pushItem(personaId, item) === true;
  } catch {
    return false;
  }
}

/**
 * In-memory attention engine — an unacknowledged, per-persona work queue.
 * State is volatile: a process restart empties it (that is the "lossy" in
 * "lossy fast path"). Exact-id duplicates are dropped so a double-enqueue is a
 * no-op. This queue is deliberately NOT the source of truth.
 */
export function createAttentionEngine({ events } = {}) {
  const queues = new Map(); // personaId -> item[]
  const q = (p) => { if (!queues.has(p)) queues.set(p, []); return queues.get(p); };
  return {
    pushItem(personaId, item) {
      if (!item) return false;
      const arr = q(personaId);
      if (item.id && arr.some((x) => x.id === item.id)) return false; // dedupe
      arr.push(item);
      try { events?.emit?.('attention:item:queued', { personaId, itemId: item.id, type: item.type }); } catch { /* non-fatal */ }
      return true;
    },
    consumeNextItem(personaId) {
      const arr = q(personaId);
      return arr.length ? arr.shift() : null;
    },
    peekDepth(personaId) { return q(personaId).length; },
    /** Simulate a process restart: the volatile queue is lost. */
    __dropAll() { queues.clear(); },
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * PART B — The durable work-chain hub (correctness carrier)
 * ════════════════════════════════════════════════════════════════════════
 *
 * Every ask opens EXACTLY ONE durable chain, idempotent on a natural key
 * (origin_ask_ref). Progress is recorded as append-only, timestamped
 * "progress notes". Closure files a resolution note. The chain — not the
 * ephemeral queue — is the audit-trail-as-truth. All ops are soft-fail.
 */

export function createWorkChain({ store, clock }) {
  const now = () => (clock?.now?.() ?? Date.now());

  return {
    /**
     * Open (idempotently) the chain for an ask. A second call with the same
     * origin_ask_ref returns the existing hub with NO new writes — the durable
     * PRIMARY KEY is the structural guard (survives replicas + restarts).
     */
    async createTaskFromAsk(ask) {
      if (!ask?.origin_ask_ref) return { ok: false, error: 'origin_ask_ref required' };
      if (!ask.owner_username) return { ok: false, error: 'owner_username required' };
      const existing = await store.readChain(ask.origin_ask_ref);
      if (existing?.hub_task_id) {
        return { ok: true, deduped: true, hub_task_id: existing.hub_task_id };
      }
      const hubTaskId = await store.insertTask({
        owner_username: ask.owner_username,
        title: ask.title || ask.origin_ask_ref,
        assignee_persona_id: ask.assignee_persona_id || null,
        status: 'open',
        created_at: now(),
      });
      // Opening progress note — an attestable artifact linked by task id.
      await store.insertNote({
        task_id: hubTaskId, note_kind: 'progress', title: 'Inbound',
        content: `Work chain opened for ${ask.channel || 'ask'} ${ask.origin_ask_ref}.`,
        created_at: now(),
      });
      const inserted = await store.insertChainIfAbsent({
        origin_ask_ref: ask.origin_ask_ref,
        hub_task_id: hubTaskId,
        channel: ask.channel || 'mailbox',
        assignee_persona_id: ask.assignee_persona_id || null,
        owner_username: ask.owner_username,
        status: 'open',
        created_at: now(),
        last_escalated_at: null,
      });
      // If we lost an insert race, defer to the winner's hub (idempotent).
      if (!inserted) {
        const winner = await store.readChain(ask.origin_ask_ref);
        return { ok: true, deduped: true, hub_task_id: winner?.hub_task_id ?? hubTaskId };
      }
      return { ok: true, deduped: false, hub_task_id: hubTaskId };
    },

    /**
     * Append a timestamped progress note to the chain's hub task. This is the
     * semantic liveness artifact the watchdog reads. Soft-fail: a missing chain
     * returns { ok:false } and never throws.
     */
    async postProgress(originAskRef, text, opts = {}) {
      const idx = await store.readChain(originAskRef);
      if (!idx?.hub_task_id) return { ok: false, error: 'no open chain' };
      const noteId = await store.insertNote({
        task_id: idx.hub_task_id, note_kind: 'progress',
        title: opts.title || 'Progress', content: text || '',
        created_at: now(),
      });
      return { ok: true, note_id: noteId };
    },

    /** File a resolution note + set the hub task done + stamp the chain closed. */
    async closeTaskFromAsk(originAskRef, outcome = {}) {
      const idx = await store.readChain(originAskRef);
      if (!idx?.hub_task_id) return { ok: false, error: 'no open chain' };
      if (idx.status === 'closed') return { ok: true, deduped: true, hub_task_id: idx.hub_task_id };
      await store.insertNote({
        task_id: idx.hub_task_id, note_kind: 'resolution', title: 'Resolved',
        content: outcome.summary || 'Work chain resolved.', created_at: now(),
      });
      await store.setTaskStatus(idx.hub_task_id, 'done');
      await store.setChainStatus(originAskRef, 'closed');
      return { ok: true, deduped: false, hub_task_id: idx.hub_task_id };
    },
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * PART C — The staleness watchdog (liveness from progress artifacts)
 * ════════════════════════════════════════════════════════════════════════
 *
 * The watchdog derives liveness from the SAME durable artifacts the work does:
 * it joins the newest progress note per open chain and, if that note (or the
 * open time, when there is none) is older than the staleness window, escalates.
 *
 * The dedup is the load-bearing subtlety: escalate EXACTLY ONCE per window
 * CROSSING. `last_escalated_at` is a monotonic timestamp, not a boolean. A
 * chain is "already escalated for this crossing" only when
 *   last_escalated_at >= cutoff   (cutoff = now - staleDays).
 * When a fresh progress note arrives, the chain leaves the stale set; if it
 * later goes stale AGAIN, cutoff has advanced past the old last_escalated_at,
 * so the chain re-escalates once. A boolean flag could not express this.
 */

export function createWatchdog({ store, workChain, clock, events, staleDays }) {
  const now = () => (clock?.now?.() ?? Date.now());
  const days = () => (typeof staleDays === 'function' ? staleDays() : (staleDays ?? 3));

  function isStale(chain, lastProgress, cutoffMs) {
    const ref = lastProgress ?? chain.created_at;
    const t = ref ? new Date(ref).getTime() : 0;
    if (!Number.isFinite(t) || t === 0) return true; // no anchor => stale
    return t < cutoffMs;
  }

  function alreadyEscalatedThisWindow(chain, cutoffMs) {
    if (!chain.last_escalated_at) return false;
    const t = new Date(chain.last_escalated_at).getTime();
    return Number.isFinite(t) && t >= cutoffMs; // window-crossing dedup
  }

  return {
    async sweep() {
      const chains = await store.openChains();
      if (!chains.length) return { ok: true, scanned: 0, escalated: 0 };
      const cutoffMs = now() - days() * DAY_MS;

      // Single scoped read of the newest progress note per hub task, joined in
      // memory (faithful to a schema-firewalled two-query + JS join).
      const taskIds = chains.map((c) => c.hub_task_id).filter(Boolean);
      const latest = await store.latestProgressByTask(taskIds); // Map(taskId -> ts)

      let escalated = 0;
      for (const chain of chains) {
        const last = latest.get(chain.hub_task_id);
        if (!isStale(chain, last, cutoffMs)) continue;
        if (alreadyEscalatedThisWindow(chain, cutoffMs)) continue;
        await workChain.postProgress(
          chain.origin_ask_ref,
          `Escalated — no progress in ${days()}+ days. Hub task ${chain.hub_task_id}, `
          + `assignee ${chain.assignee_persona_id || 'unassigned'}.`,
          { title: 'Escalation' },
        );
        try {
          events?.emit?.('work-chain:stale-escalation', {
            origin_ask_ref: chain.origin_ask_ref,
            hub_task_id: chain.hub_task_id,
            assignee_persona_id: chain.assignee_persona_id,
            stale_days: days(),
          });
        } catch { /* event bus failure is non-fatal */ }
        await store.stampEscalated(chain.origin_ask_ref, now());
        escalated++;
      }
      return { ok: true, scanned: chains.length, escalated };
    },
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * PART D — The cognitive loop + extensible ACT-phase work-handler registry
 * ════════════════════════════════════════════════════════════════════════
 *
 * PERCEIVE-REASON-PLAN-ACT-REFLECT. PERCEIVE consumes the next item from the
 * volatile attention queue; ACT dispatches it to the handler registered for
 * its type. A missing handler is a no-op passthrough (unknown types unchanged).
 * A handler MUST NOT throw into the loop — thrown errors are caught to { ok:false }.
 */

export function createBrainLoop({ attentionEngine, workHandlers = {}, events } = {}) {
  return {
    workHandlers,
    async tick(personaId) {
      // PERCEIVE — consume (not peek) so each tick advances the queue.
      const item = attentionEngine.consumeNextItem(personaId);
      if (!item) return { phase: 'perceive', item: null };
      // REASON — trivial in the reference: always process a present item.
      // PLAN — focus is acquired (elided here); ACT dispatches.
      const handler = workHandlers[item.type];
      let result;
      if (typeof handler !== 'function') {
        result = { ok: true, dispatched: false, note: 'no handler for type' };
      } else {
        try { result = await handler(personaId, item); }
        catch (err) { result = { ok: false, error: String(err?.message || err) }; }
      }
      // REFLECT — emit a cycle-complete signal.
      try { events?.emit?.('brain:cycle:complete', { personaId, itemId: item.id }); } catch { /* non-fatal */ }
      return { phase: 'act', item, executed: Boolean(result?.ok), result };
    },
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * PART E — The anti-fabrication email work handler
 * ════════════════════════════════════════════════════════════════════════
 *
 * By contract, the handler posts ONLY an attestable "picked up" progress note.
 * It does NOT claim completion of the underlying work. This is the anti-
 * fabrication invariant: because the handler cannot post "done", a persona (or
 * an LLM it drives) that HALLUCINATES completion cannot silence the watchdog —
 * only a genuine resolution (closeTaskFromAsk, filed by attested work) removes
 * the chain from the stale set. Liveness ("picked up") and completion ("done")
 * are separate artifact kinds carried by separate calls.
 */

export function makeEmailHandler({ workChain }) {
  return async function emailWorkHandler(persona, item) {
    const ref = item?.originAskRef || item?.origin_ask_ref;
    if (!ref) return { ok: false, error: 'no originAskRef on item' };
    const subject = item?.payload?.subject || item?.summary || ref;
    // ATTESTABLE liveness only — never a completion claim.
    const res = await workChain.postProgress(
      ref,
      `Persona ${persona} picked up the task and is working it `
      + `(inbound: ${String(subject).slice(0, 200)}).`,
      { title: 'Picked up' },
    );
    return { ok: Boolean(res?.ok), consumed: true, progress_note_id: res?.note_id };
  };
}

export default {
  publishAttentionEngine, resolveAttentionEngine, enqueueFast,
  createAttentionEngine, createWorkChain, createWatchdog,
  createBrainLoop, makeEmailHandler,
};
