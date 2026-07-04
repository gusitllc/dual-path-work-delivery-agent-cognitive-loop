/**
 * example.js — offline, dependency-free demonstration + assertions
 * ───────────────────────────────────────────────────────────
 * Exercises every load-bearing property of the mechanism with no network,
 * no database, and no credentials. Run:  node example.js
 *
 * Covered:
 *   1.  Fast path delivers in-process when the engine is resident.
 *   2.  Fast path is LOSSY: engine absent → enqueueFast returns false, throws
 *       nothing, and the durable chain still exists (correctness preserved).
 *   3.  Fast path loss across a "process restart": the queue empties, but the
 *       chain + progress notes survive and the watchdog still protects it.
 *   4.  Idempotent open: a duplicate origin_ask_ref returns the same hub, no dup.
 *   5.  ACT-phase dispatch routes an item to its registered handler.
 *   6.  Anti-fabrication: the email handler posts ONLY a 'picked up' progress
 *       note — never a 'done' — so a hallucinated completion cannot close it.
 *   7.  Watchdog escalates a stale chain EXACTLY ONCE per window crossing.
 *   8.  A fresh progress note clears staleness (no escalation while live).
 *   9.  Re-escalation: after a SECOND window crossing, the watchdog fires again
 *       exactly once (timestamp test, not a boolean).
 *   10. Genuine resolution (closeTaskFromAsk) removes the chain from the stale
 *       set for good — the only thing that legitimately silences the watchdog.
 */

'use strict';

import {
  publishAttentionEngine, resolveAttentionEngine, enqueueFast,
  createAttentionEngine, createWorkChain, createWatchdog,
  createBrainLoop, makeEmailHandler,
} from './core.js';
import { createClock, createEventBus, createStore } from './stubs.js';

let passed = 0, failed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log(`  ✓ ${label}`); }
  else { failed++; console.log(`  ✗ FAIL: ${label}`); }
}
function section(t) { console.log(`\n${t}`); }

const STALE_DAYS = 3; // [WITHHELD — trade secret] in production; illustrative here.
const PERSONA = 'eng-fixer';

// ── Shared wiring ─────────────────────────────────────────────
const clock = createClock();
const events = createEventBus();
const store = createStore();
const workChain = createWorkChain({ store, clock });
const watchdog = createWatchdog({ store, workChain, clock, events, staleDays: STALE_DAYS });

// ════════════════════════════════════════════════════════════════════════
section('1-2. Durable open + LOSSY fast path (engine resident vs. absent)');

// Open the durable chain FIRST (this is the correctness carrier).
const askA = {
  origin_ask_ref: 'mail:msg-A', owner_username: 'gus', channel: 'mailbox',
  assignee_persona_id: PERSONA, title: 'Please rotate the staging cert',
};
const openA = await workChain.createTaskFromAsk(askA);
ok(openA.ok && !openA.deduped, 'chain A opened durably');
const hubA = openA.hub_task_id;

// Fast path with NO resident engine → false, no throw, chain untouched.
const emptyBridge = {};
let threw = false;
let delivered;
try {
  delivered = enqueueFast(emptyBridge, PERSONA, { id: 'itm-A', type: 'email-response', originAskRef: askA.origin_ask_ref });
} catch { threw = true; }
ok(delivered === false, 'fast path returns false when engine absent');
ok(threw === false, 'fast path never throws (soft-fail)');
ok((await store.readChain(askA.origin_ask_ref))?.hub_task_id === hubA, 'durable chain survives fast-path loss');

// Now make the engine resident and publish it on the shared carrier.
const engine = createAttentionEngine({ events });
publishAttentionEngine(emptyBridge, engine);
ok(resolveAttentionEngine(emptyBridge) === engine, 'engine resolvable from carrier');
const delivered2 = enqueueFast(emptyBridge, PERSONA, { id: 'itm-A', type: 'email-response', originAskRef: askA.origin_ask_ref, payload: { subject: askA.title } });
ok(delivered2 === true, 'fast path delivers when engine resident');
ok(engine.peekDepth(PERSONA) === 1, 'item enqueued in volatile queue');

// ════════════════════════════════════════════════════════════════════════
section('5-6. ACT-phase dispatch + anti-fabrication handler');

const emailHandler = makeEmailHandler({ workChain });
const brain = createBrainLoop({ attentionEngine: engine, workHandlers: { 'email-response': emailHandler }, events });

const progressBefore = store.__progressCount(hubA);
const tick = await brain.tick(PERSONA);
ok(tick.phase === 'act' && tick.executed, 'loop dispatched item to handler');
ok(tick.result.consumed === true, 'handler consumed the item');
ok(store.__progressCount(hubA) === progressBefore + 1, "handler posted exactly one 'picked up' progress note");
// Critical anti-fabrication property: the chain is NOT resolved by "picking up".
ok(store.__hasResolution(hubA) === false, 'handler did NOT fabricate a resolution/done');
ok((await store.readChain(askA.origin_ask_ref)).status === 'open', 'chain remains OPEN after pickup');

// An unknown item type is a safe no-op passthrough (registry is extensible).
engine.pushItem(PERSONA, { id: 'itm-x', type: 'no-such-type' });
const tick2 = await brain.tick(PERSONA);
ok(tick2.result.dispatched === false, 'unknown type is a no-op passthrough');

// ════════════════════════════════════════════════════════════════════════
section('7. Watchdog escalates a stale chain EXACTLY ONCE per window crossing');

// Not stale yet (we just posted a pickup note "now").
let sweep = await watchdog.sweep();
ok(sweep.escalated === 0, 'fresh chain is not escalated');

// Advance past the staleness window — no new progress arrives.
clock.advanceDays(STALE_DAYS + 1);
sweep = await watchdog.sweep();
ok(sweep.escalated === 1, 'stale chain escalated once');
ok(store.__escalationCount(hubA) === 1, 'exactly one escalation note recorded');
ok(events.emittedOf('work-chain:stale-escalation').length === 1, 'exactly one escalation event emitted');

// Immediate re-sweep in the SAME window must NOT re-spam (dedup by timestamp).
sweep = await watchdog.sweep();
ok(sweep.escalated === 0, 'no re-escalation within the same window (no spam)');
ok(store.__escalationCount(hubA) === 1, 'still exactly one escalation note');

// A little more time, still same crossing (last_escalated_at >= cutoff holds).
clock.advanceDays(1);
sweep = await watchdog.sweep();
ok(sweep.escalated === 0, 'still deduped one day later (same crossing)');

// ════════════════════════════════════════════════════════════════════════
section('8. A fresh progress note clears staleness (liveness restored)');

await workChain.postProgress(askA.origin_ask_ref, 'Still working — cert CSR generated.', { title: 'Progress' });
sweep = await watchdog.sweep();
ok(sweep.escalated === 0, 'live chain (recent progress) is not escalated');

// ════════════════════════════════════════════════════════════════════════
section('9. Re-escalation after a SECOND window crossing');

clock.advanceDays(STALE_DAYS + 1); // cutoff now advances past the old stamp
sweep = await watchdog.sweep();
ok(sweep.escalated === 1, 'second staleness crossing re-escalates once');
ok(store.__escalationCount(hubA) === 2, 'now exactly two escalation notes total');
ok(events.emittedOf('work-chain:stale-escalation').length === 2, 'two escalation events total');

// ════════════════════════════════════════════════════════════════════════
section('3. Fast-path loss across a process restart (durability holds)');

// Simulate a restart: the volatile queue vanishes; the chain + notes remain.
engine.__dropAll();
ok(engine.peekDepth(PERSONA) === 0, 'volatile queue emptied by restart');
ok((await store.readChain(askA.origin_ask_ref)).status === 'open', 'durable chain survived restart');
ok(store.__progressCount(hubA) >= 2, 'progress-note history survived restart');

// ════════════════════════════════════════════════════════════════════════
section('4 & 10. Idempotent open + genuine resolution silences the watchdog');

const openAgain = await workChain.createTaskFromAsk(askA);
ok(openAgain.deduped === true && openAgain.hub_task_id === hubA, 'duplicate open is idempotent (same hub, no dup)');

// Only a GENUINE resolution (attested completion) legitimately closes it.
const closed = await workChain.closeTaskFromAsk(askA.origin_ask_ref, { summary: 'Cert rotated + verified live.' });
ok(closed.ok && store.__hasResolution(hubA), 'resolution note filed on genuine completion');
ok((await store.readChain(askA.origin_ask_ref)).status === 'closed', 'chain now closed');

clock.advanceDays(STALE_DAYS + 5);
sweep = await watchdog.sweep();
ok(sweep.escalated === 0, 'closed chain is never escalated again');

// ── Summary ───────────────────────────────────────────────────
console.log(`\n${'─'.repeat(60)}`);
console.log(`  ${passed} passed, ${failed} failed`);
console.log(`${'─'.repeat(60)}`);
if (failed > 0) process.exit(1);
