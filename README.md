# Dual-Path Work Delivery into an Agent Cognitive Loop

**A defensive publication + clean-room reference** for delivering work into an autonomous-agent cognitive loop over a *lossy* in-process fast path, while carrying correctness on a *durable* audit trail and policing it with a *once-per-window-crossing* liveness watchdog.

> **License:** dual-licensed **AGPL-3.0-or-later** OR a **commercial license** from **Gus IT LLC** (contact **gus@gusit.de**). See `LICENSE`.
> **Author:** Gustavo Assuncao, PhD · **Publisher:** Gus IT LLC (Florida, USA) · **Published:** 2026-07-03 · **Version:** 1.0
> **Extends:** companion disclosure **#18 — Task-as-Hub Coordination** (adds the *delivery + verification protocol* over #18's data model).

## What this is

Classical job queues couple two things that autonomous-agent platforms should keep apart: *getting the work to the worker* and *being sure the work happens*. The orthodox answer is a durable, acknowledged, at-least-once queue where the queue is both transport and truth and a consumer ack means "done". That fails exactly where it matters here: the worker is an **LLM-driven persona whose self-reports cannot be trusted** (it can hallucinate completion), and the delivery medium is an **in-process function call** to an engine that may not be booted in a given replica.

This repository discloses, in enabling detail, a protocol that **inverts the orthodoxy** by splitting transport from truth:

1. **Lossy in-process fast path.** Delivery is a best-effort enqueue onto a resident, volatile, *unacknowledged* attention queue, reached by resolving the engine from a **shared carrier** (a config bridge, else a global handle). No retry, no ack; a missing engine returns `false`, never throws. **Losing a delivery is acceptable by design.**
2. **Durable work-chain as truth.** Every ask has already opened a durable chain (hub Task + append-only, timestamped **progress notes**), idempotent on a natural key. The chain — not the queue — is the record of truth.
3. **Progress-note-derived liveness.** A watchdog infers liveness from the *newest progress note per task* — the artifacts the work naturally produces — not from a dedicated heartbeat.
4. **Once-per-window-crossing escalation.** Escalation is de-duplicated by a **monotonic `last_escalated_at` timestamp compared to a moving cutoff** (`last_escalated_at >= now − window`), not a boolean. It fires exactly once per staleness crossing and **re-fires** on the next one.
5. **Anti-fabrication handler.** The email handler may post only an *attestable* "picked up" note; it **cannot** mark the chain done. A hallucinated "done" therefore cannot silence the watchdog — only a genuine resolution closes the chain.

## Why publish it

This is a **defensive publication**. The individual ingredients (lossy transport, audit trails, heartbeat monitors, alert dedup, attestation) have moderate-to-high prior art; the **composition and inversion** do not. By publishing the composed **delivery-and-verification protocol** as dated, enabling prior art, we **bar others from patenting it** while keeping it free to implement under AGPL (or a commercial license for those who need one). See `DEFENSIVE-PUBLICATION.md` for the full disclosure and claim set, and `docs/PRIOR-ART.md` for the honest novelty analysis.

## Repository layout

| Path | What |
|---|---|
| `DEFENSIVE-PUBLICATION.md` | The full ~5k-word disclosure: mechanism, data model, worked example, prior-art delta, and 17 claims |
| `docs/FIGURES.md` | The mermaid diagrams with captions |
| `docs/PRIOR-ART.md` | Real references, a delta table, and the honest novelty nub |
| `docs/OPEN-SOURCE-APP.md` | How the reference maps to a deployable app + a Kubernetes sketch |
| `src/core.js` | The mechanism (Parts A–E): bridge, work-chain, watchdog, loop, handler — clean-room, dependency-free |
| `src/stubs.js` | Injectable in-memory store, controllable clock, event bus |
| `src/example.js` | 31 offline assertions exercising every property |
| `src/schema.sql` | The durable DDL (chain PK, tasks, progress notes) |

## Run the reference

```bash
cd src
node example.js
```

No dependencies, no network, no credentials. It prints 31 passing checks covering: the lossy fast path (engine absent → `false`, no throw, chain intact), delivery across a simulated **process restart**, idempotent re-open, act-phase dispatch, the **anti-fabrication** property (pickup ≠ done), **once-per-window-crossing** escalation, staleness cleared by a fresh note, **re-escalation** after a second crossing, and a genuine resolution silencing the watchdog forever.

## Design invariants (for implementers)

- **Transport is lossy on purpose.** The absence of a resident engine is an ordinary outcome, not an error. Never add retries here — the durable chain + watchdog are the safety net.
- **The durable chain is the only truth.** The volatile queue writes nothing durable; correctness lives entirely in the chain and its progress notes.
- **Liveness = recency of semantic artifacts.** Do not require the worker to emit a dedicated heartbeat; read the newest progress note.
- **Dedup by timestamp, never a boolean.** `last_escalated_at >= cutoff` fires once per crossing *and* re-fires next episode; a boolean cannot.
- **Handlers may attest liveness, never completion.** Keep "picked up" and "done" as separate artifact kinds written by separate calls, so a fabricated completion cannot suppress escalation.

## What is *not* here

- **No proprietary code and no secrets.** The reference is clean-room; every side effect is an injectable stub.
- **No empirically-tuned constants.** The staleness window, sweep interval, focus timeout, token budgets, and priority weights are marked **[WITHHELD — trade secret]**; supply your own.

## Citing

Assuncao, G. *Dual-Path Work Delivery into an Agent Cognitive Loop: Lossy In-Process Fast Path, Progress-Note-Derived Liveness, and Once-Per-Window-Crossing Escalation Watchdog.* Gus IT LLC, 2026-07-03. Defensive publication.