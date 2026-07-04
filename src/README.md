# Reference Implementation — clean-room, illustrative

This directory is a **clean-room, dependency-free** reference for the mechanism disclosed in `../DEFENSIVE-PUBLICATION.md`. It exists to make the disclosure *enabling* and to let anyone reproduce the load-bearing properties offline.

**Notice.** This is *illustrative* code written from the public disclosure, not the production source of any product. There are **no proprietary modules, no real providers, no credentials, and no network calls**. Every side effect is behind an injectable stub. Empirically-tuned constants (staleness window, sweep interval, focus timeout, token budgets, priority weights) are **[WITHHELD — trade secret]**; the reference uses illustrative placeholders that are *not* the production values.

## Run it

```bash
node example.js      # prints 31 passing offline assertions; exits non-zero on any failure
```

Requires only a modern Node.js (ESM; tested on Node 20). No `npm install`.

## Files

| File | Purpose |
|---|---|
| `core.js` | The whole mechanism in five parts: **(A)** the lossy shared-carrier fast path (`publishAttentionEngine`, `resolveAttentionEngine`, `enqueueFast`, `createAttentionEngine`); **(B)** the durable work-chain hub (`createWorkChain`: idempotent open, progress notes, closure); **(C)** the staleness watchdog (`createWatchdog`: progress-note liveness + once-per-window-crossing escalation); **(D)** the cognitive loop + extensible handler registry (`createBrainLoop`); **(E)** the anti-fabrication email handler (`makeEmailHandler`). Dependency-free ESM. |
| `stubs.js` | Injectable test doubles: `createStore()` (in-memory model of the three durable tables, chain map keyed to mirror the PK), `createClock()` (controllable — advance time to cross the staleness window deterministically), `createEventBus()` (emit spy for assertions). |
| `example.js` | 31 offline assertions reproducing the worked example: lossy fast path (present/absent/restart), idempotent re-open, act-phase dispatch, anti-fabrication, once-per-crossing escalation, re-escalation, and genuine closure. |
| `schema.sql` | Illustrative DDL: `work_chain_index` (PK `origin_ask_ref`, monotonic `last_escalated_at`), `tasks`, `notes`, plus the two scoped queries the watchdog runs and the dedup rule as comments. |

## Mapping to the disclosure

`core.js` Parts A–E correspond one-to-one to §3.1–§3.5 of `DEFENSIVE-PUBLICATION.md`. The `last_escalated_at >= cutoff` window-crossing test lives in `createWatchdog`'s `alreadyEscalatedThisWindow`; the anti-fabrication contract is that `makeEmailHandler` calls only `postProgress` and never `closeTaskFromAsk`.