# From Reference to Deployable App

The reference in `src/` is deliberately minimal — an injectable core plus stubs — so the mechanism is legible and offline-runnable. This note sketches how it maps onto a real, deployable application without changing the disclosed protocol.

## The three seams to replace

The reference isolates every side effect behind three injectable seams (`src/stubs.js`). A production build swaps each for a real adapter and changes nothing in `core.js`:

1. **`store` → a relational database facade.** Replace the in-memory `createStore()` with a facade over PostgreSQL implementing the same eight methods (`readChain`, `insertChainIfAbsent`, `insertTask`, `insertNote`, `latestProgressByTask`, `setTaskStatus`, `setChainStatus`, `stampEscalated`, `openChains`). `insertChainIfAbsent` becomes `INSERT … ON CONFLICT (origin_ask_ref) DO NOTHING RETURNING …`; `latestProgressByTask` becomes the grouped `MAX(created_at)` query in `schema.sql`. Keep the two-scoped-queries-plus-JS-join shape if a schema firewall forbids cross-schema joins.
2. **`clock` → the system clock.** In production, `now()` is `Date.now()`. The controllable clock exists only so tests can cross the staleness window deterministically.
3. **`events` → the platform event bus.** Wire `emit('work-chain:stale-escalation', …)` to the real bus so an escalation can, in a later phase, trigger a human-notification sender (email to the on-call owner) — the reference stops at "record + emit", which is observable without sending anything.

## Wiring into a running platform

- **Fast path.** At persona boot, call `publishAttentionEngine(configBridge, engine)` so the comms surface can resolve the engine in-process. The comms auto-reply path, on a new inbound, calls `createWorkChain(...).createTaskFromAsk(ask)` (durable) and then `enqueueFast(configBridge, personaId, item)` (lossy). No HTTP loopback.
- **Cognitive loop.** Seed the handler registry at boot (`registry['email-response'] = makeEmailHandler({ workChain })`) and let each persona's loop `tick()` on its cadence. Other modules extend the registry by assigning new `registry[type]` handlers — no loop change.
- **Watchdog.** Start one in-process interval (`setInterval`, `unref`'d) per gateway that runs `createWatchdog(...).sweep()` on the configured cadence. No external cron or job runner is required; the sweep is idempotent and cheap (two indexed queries + a JS join).

## A minimal Kubernetes sketch

The mechanism adds *no new infrastructure* — it lives inside the existing application pod. A conceptual manifest:

```yaml
# The watchdog is an in-process timer inside the gateway Deployment;
# there is NO separate CronJob. Config is env-driven (constants withheld).
apiVersion: apps/v1
kind: Deployment
metadata: { name: agent-gateway }
spec:
  replicas: 2                    # multi-replica safe: chain PK guards idempotency
  template:
    spec:
      containers:
        - name: gateway
          image: example/agent-gateway:1.0
          env:
            - { name: WORK_DISCIPLINE_STALE_DAYS, value: "REDACTED" }   # withheld
            - { name: WATCHDOG_INTERVAL_MS,       value: "REDACTED" }   # withheld
            - { name: WATCHDOG_ENABLED,           value: "true" }
          # feature-flag both the resolver-injection and the sweep so they are
          # inert until deliberately enabled.
```

**Multi-replica note.** With more than one replica, several gateways may sweep concurrently. Safety rests on the durable chain's primary key and the `last_escalated_at >= cutoff` test: the first sweeper to escalate stamps the timestamp, and a concurrent sweeper reading the stamped row finds `last_escalated_at >= cutoff` and skips. (A production deployment may additionally elect a single sweeper via a lease; the companion "cross-cluster Postgres lease" disclosure covers that.) Delivery loss under replica churn is a non-event by design — the durable chain and watchdog cover it.

## Feature gating

Both the engine-injection/fast-path and the watchdog sweep should sit behind default-off flags so the surface is dark until enabled — matching the platform's "feature-flag incomplete user-facing surface" rule. The escalation *email* (as opposed to record + emit) is a later phase gated separately.

## What stays withheld

The staleness window, sweep interval, focus timeout, token-budget parameters, and priority weights are empirically tuned and shipped as configuration, not code. The reference uses illustrative placeholders that are not the production values.