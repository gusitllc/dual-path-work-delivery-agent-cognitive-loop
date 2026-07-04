# Dual-Path Work Delivery into an Agent Cognitive Loop

### A Lossy In-Process Fast Path, Progress-Note-Derived Liveness, and a Once-Per-Window-Crossing Escalation Watchdog over a Durable Work-Chain Hub

| | |
|---|---|
| **Document type** | Technical Defensive Publication (public prior art) |
| **Title** | Dual-Path Work Delivery into an Agent Cognitive Loop: Lossy In-Process Fast Path, Progress-Note-Derived Liveness, and Once-Per-Window-Crossing Escalation Watchdog |
| **Author** | Gustavo Assuncao, PhD |
| **Publisher** | Gus IT LLC (Florida, USA) |
| **Publication date** | 2026-07-03 |
| **Version** | 1.0 |
| **Classification** | Public |
| **License** | AGPL-3.0-or-later + commercial (dual-licensed; commercial terms from Gus IT LLC, gus@gusit.de) |
| **Deposit channel** | Public Git repository; archival mirror on a defensive-publication registry |
| **Field** | Agent runtime / persona brain / asynchronous work dispatch |
| **Relationship to prior disclosure** | Extends the *Task-as-Hub Coordination* data model (companion disclosure #18) with a new **delivery and verification protocol** |

## Abstract

This publication discloses, in enabling detail, a dual-path protocol for delivering a unit of work into an autonomous agent's cognitive loop and for verifying, out of band, that the work does not silently stall. A **fast path** enqueues a work item in-process onto a resident attention queue by resolving the engine from a **shared carrier** (a config bridge object, else a last-resort global handle) and calling a plain function; this path is deliberately **lossy** — it never retries, never demands an acknowledgement, and fails soft to `false` when the engine is not resident. Correctness is not entrusted to the fast path. It is carried instead by a **durable work-chain hub**: exactly one chain per ask, idempotent on a natural key. A **watchdog** derives **liveness from semantic progress artifacts** — it joins the *newest progress note per task* — and escalates a stale chain **exactly once per staleness-window crossing**, using a **monotonic `last_escalated_at` timestamp compared against a moving cutoff** (`last_escalated_at >= cutoff`) rather than a boolean "escalated" flag, so that a subsequent crossing re-escalates once. Work is executed in the loop's **act phase through an extensible work-handler registry**, and the reference email handler is **anti-fabrication by contract**: it may post only an *attestable* "picked up" note and is structurally incapable of posting "done", so a hallucinated completion cannot silence the watchdog. The document establishes dated public prior art over the *composed delivery-and-verification protocol*.

---

## 1. Executive Summary

### 1.1 Thesis

Autonomous multi-agent platforms must solve two problems that classical job-queue systems treat as one: (a) *get the work to the worker quickly*, and (b) *be certain the work actually happens*. The orthodox answer couples them — a durable, acknowledged, at-least-once message queue is both the transport and the record of truth, and a message is considered handled only when the consumer acks it. That coupling is expensive and, worse, it is fragile in exactly the setting that matters here: the "worker" is an LLM-driven persona whose self-reports are **untrustworthy** (it can hallucinate that it finished), and the delivery medium is an **in-process function call** to a resident engine that may or may not be booted in a given replica.

The mechanism disclosed here **inverts the orthodoxy**. It splits transport from truth:

- **Transport is a lossy in-process fast path.** Delivery is a best-effort enqueue onto a resident, volatile, *unacknowledged* attention queue, reached through a shared in-process carrier. If the engine is absent, or the carrier is frozen, or the enqueue throws, the call returns `false` and nothing is retried. Losing a delivery is *acceptable by design*.
- **Truth is a durable audit trail.** Every ask has already opened a durable **work-chain** (companion disclosure #18) — a hub Task plus append-only, timestamped **progress notes**. The chain, not the queue, is the source of truth.
- **Verification is a liveness watchdog reading semantic artifacts.** A periodic sweep joins the newest progress note per open chain; if the freshest note (or the open time, absent any note) is older than a staleness window, it escalates — **once per window crossing** — and stamps a monotonic timestamp so it neither spams nor goes permanently silent.
- **Execution cannot lie.** The act-phase handler that runs when an item is finally picked up is *contractually* limited to posting an *attestable* liveness note; it cannot mark the chain complete. Only a genuine, separately-called resolution closes the chain.

The inventive contribution is this **composition** — a lossy, ack-free transport whose correctness is underwritten by a durable audit trail, whose progress is measured from *semantic* artifacts the worker naturally produces, whose escalation is de-duplicated by a *window-crossing timestamp test* (not a boolean), and whose LLM handler is *attestation-limited* so fabricated success cannot suppress the safety net. Each piece exists somewhere in the art; the *protocol that binds them* does not.

### 1.2 Contributions

1. **Dual-path delivery with an explicitly lossy fast path.** A work item is delivered in-process via a shared-carrier attention-engine handle; the delivery is best-effort, retry-free, and ack-free, and its loss is tolerated because a durable chain independently exists.
2. **Shared-carrier engine resolution.** The transport target is discovered at call time from an ordered set of shared carriers — a config bridge object, its nested services handle, then a last-resort global — so a co-resident engine is reached as a plain function call without HTTP loopback, and a *missing* engine degrades to `false` rather than an error.
3. **Progress-note-derived liveness.** Liveness is not a heartbeat the worker must remember to send; it is inferred from the *newest semantic progress note per task* — the same artifacts the work naturally records — joined in memory across two schema-scoped reads.
4. **Once-per-window-crossing escalation.** Escalation is de-duplicated by comparing a **monotonic `last_escalated_at` timestamp** to a **moving cutoff** (`now − staleness_window`): a chain is "already escalated for this crossing" iff `last_escalated_at >= cutoff`. This fires exactly once per crossing and *re-fires* on a later crossing — a property a boolean "escalated" flag cannot express.
5. **Act-phase dispatch via an extensible work-handler registry.** The cognitive loop's act phase dispatches an item to `registry[item.type]`; unknown types pass through unchanged, and new types are added by writing a handler onto a shared registry object — no loop change.
6. **Anti-fabrication handler contract.** The email handler may post only an *attestable* "picked up" progress note; it is structurally unable to mark the chain "done". Liveness and completion are distinct artifact kinds carried by distinct calls, so a hallucinated completion cannot silence the watchdog.

### 1.3 What is deliberately withheld

The *protocol* is disclosed completely and is enabled by the reference implementation. Empirically-tuned scalar constants are operational tuning parameters and are marked **[WITHHELD — trade secret]**: the staleness window (default illustrative value 3 days), the watchdog sweep interval, the focus timeout, the per-persona token-budget limits and throttle band, the priority weight table, and the opening work-session duration. None is necessary to practise the invention; any operator supplies its own.

---

## 2. Problem and the Inadequacy of Prior Art

### 2.1 The structural problem

Consider a platform of many autonomous personas, each running a cognitive loop, and a comms surface (a mailbox auto-reply, a chat intake, a webhook) that must hand new work to the right persona. Two facts make classical dispatch a poor fit:

**Fact 1 — the engine may not be resident.** Personas boot inside the same gateway process as the comms surface, but the two hold different handles. In a given replica the attention engine may be booted, or not; the comms surface only reliably holds a shared config object. A transport that *requires* the engine to be present, or that loops back over HTTP to reach it, either fails hard or pays a network hop to talk to itself.

**Fact 2 — the worker's self-report is untrustworthy.** The consumer is an LLM-driven persona. If "the work is done" is whatever the persona *says*, then a hallucinated completion — the model confidently reporting it filed four patents when it filed none — will mark the work finished and suppress any follow-up. Acknowledgement-based queues make this worse: the ack *is* the persona's word.

A durable, acknowledged, at-least-once queue (SQS, RabbitMQ, Kafka consumer groups, a database job table with a `claimed_at`/`completed_at`) answers Fact 1 by making delivery reliable and Fact 2 by making the ack authoritative. But the ack is exactly the thing we cannot trust, and the reliability machinery (visibility timeouts, redelivery, dead-letter queues, exactly-once semantics) is heavy for an in-process hand-off. The orthodoxy optimizes the wrong axis.

### 2.2 Why existing categories do not cover this

- **Durable message queues and job runners** (SQS, RabbitMQ, Sidekiq, Celery, BullMQ, database-backed job tables). These make *delivery* the reliable, acknowledged act and treat *the queue* as the record of truth. Liveness is a visibility timeout on the *message*, and "done" is a consumer ack. None derive liveness from *semantic work artifacts* independent of the transport, and none tolerate a *lossy* delivery on purpose because a *separate* durable record already exists.
- **Workflow / saga orchestrators** (Temporal, AWS Step Functions, Camunda, Airflow). These persist workflow state and retry activities to completion. Progress is the orchestrator's own state machine, not artifacts the worker authors; a stalled activity is detected by an activity timeout, and completion is the activity's return value — again, the worker's word. There is no notion of an *attestation-limited* handler that is barred from reporting completion.
- **Heartbeat / liveness monitors** (Kubernetes liveness probes, watchdog timers, dead-man's switches, cron-monitoring like Healthchecks.io). These require the monitored party to *emit a dedicated heartbeat*; silence triggers an alert. They do not infer liveness from the *content* the worker produces as a side effect of doing the work, and their alert de-duplication is typically a boolean "already alerted" or a fixed re-notify interval, not a *window-crossing timestamp test* that both suppresses spam and re-fires on a fresh staleness episode.
- **Alert de-duplication / flapping suppression** (PagerDuty dedup keys, Alertmanager `repeat_interval`, Nagios notification intervals). These suppress duplicate alerts by key or by a fixed repeat timer. The disclosed dedup is different in kind: the *same* moving cutoff that defines "stale" also defines "already escalated *for this crossing*", so the two decisions are computed from one clock and one stored timestamp, and re-escalation is automatic when the work goes stale *again* after a genuine sign of life.
- **Agent frameworks** (tool-calling agents, "AI employee" inboxes, LangChain/LangGraph, AutoGPT-style loops). These focus on *what the agent does* once it has an instruction. Delivery of the instruction is assumed reliable or is a UI behind a login, and the agent's completion signal is its own output. The problem of a *lossy* in-process hand-off backed by a *durable audit trail* whose *liveness is measured from progress artifacts* and whose *handler is barred from self-reporting completion* is out of their scope.
- **Companion disclosure #18 (Task-as-Hub Coordination).** #18 discloses the *data model* — one durable Task as the authoritative owner, artifacts referenced by identifier, no data entered twice. It does **not** disclose *how work is delivered into a running cognitive loop*, that delivery is *intentionally lossy*, that *liveness is derived from progress-note recency*, that escalation is *de-duplicated per window crossing by a timestamp*, or that the executing handler is *attestation-limited*. This disclosure is the **delivery-and-verification protocol layered on #18's hub**.

### 2.3 The gap

No system, to the author's knowledge, composes: a **lossy, ack-free, shared-carrier in-process fast path**; a **durable idempotent work-chain** as the sole correctness carrier; **liveness derived from the recency of semantic progress notes**; **once-per-window-crossing escalation de-duplicated by a monotonic timestamp against a moving cutoff**; **act-phase dispatch through an extensible handler registry**; and an **anti-fabrication handler contract** that separates attestable liveness from completion. The prior-art density on any single element is moderate-to-high; the *composition* is the contribution, and it is what this document publishes.

---

## 3. The Mechanism in Detail

The mechanism has five cooperating parts (A–E). Figure 3-A shows the whole flow: an inbound ask opens the durable chain, is delivered on the lossy fast path, is executed in the act phase, and is independently policed by the watchdog.

### Figure 3-A — Dual-path delivery and independent verification

```mermaid
flowchart TD
  A[Inbound ask arrives on comms surface] --> B[Open durable work-chain\nidempotent on origin_ask_ref]
  B --> C{Fast path:\nresolve attention engine\nfrom shared carrier}
  C -- engine resident --> D[pushItem to volatile queue\nbest-effort, no ack]
  C -- engine ABSENT --> E[return false\nNOTHING retried]
  D --> F[Cognitive loop PERCEIVE\nconsume next item]
  F --> G[ACT: dispatch to\nworkHandlers item.type]
  G --> H[email handler posts\nATTESTABLE 'picked up' note]
  E -. delivery lost, chain intact .-> W
  H --> W[[Durable chain:\nhub task + progress notes]]
  subgraph Independent safety net
    W --> V{Watchdog sweep:\nnewest progress note\n older than window?}
    V -- yes and not escalated\nthis crossing --> X[Escalate once + stamp\nlast_escalated_at]
    V -- no / already escalated --> Y[skip]
  end
```

### 3.1 Part A — The lossy in-process fast path

**Shared-carrier resolution.** The comms surface holds a shared `configBridge` object; the persona boot publishes the attention engine onto that object (and onto a last-resort global handle) once the brain modules register. At delivery time the transport resolves the engine from an ordered set of carriers:

1. `configBridge.attentionEngine`
2. `configBridge.personaServices.attentionEngine`
3. `globalThis.__personaServices.attentionEngine`

The first carrier that yields an object exposing `pushItem` wins. Because both parties live in the same process, the engine is reached as a **plain function call** — no HTTP loopback, honoring the platform's gatekeeper rule that a process must not call itself over the network.

**Deliberate lossiness.** `enqueueFast(configBridge, personaId, item)` returns `true` only when a resident engine accepts the item. Every failure mode — a missing engine, a frozen/read-only carrier, an engine whose `pushItem` throws — is caught and returned as `false`. There is **no retry, no backoff, no dead-letter, no persistence** on this path. The queue itself is an in-memory, per-persona array; a process restart empties it. Losing an item here is *acceptable*, and this is the crux of the inversion: the fast path is an *optimization for latency when the engine is up*, not a correctness mechanism.

### Figure 3-B — Shared-carrier resolution and soft-fail ladder

```mermaid
flowchart LR
  S[enqueueFast] --> R1{configBridge\n.attentionEngine\nhas pushItem?}
  R1 -- yes --> P[pushItem]
  R1 -- no --> R2{personaServices\n.attentionEngine?}
  R2 -- yes --> P
  R2 -- no --> R3{globalThis\n__personaServices?}
  R3 -- yes --> P
  R3 -- no --> F[return false\nsoft-fail]
  P -- throws --> F
  P -- returns true --> OK[delivered]
```

### 3.2 Part B — The durable work-chain hub (correctness carrier)

Before (or concurrently with) any fast-path delivery, the ask opens a durable **work-chain** (disclosure #18): exactly one hub Task, an opening progress note, and an index row keyed on the natural `origin_ask_ref`. The open is **idempotent**: a second call with the same reference returns the existing hub with no new writes, structurally guarded by the index's primary key and an `INSERT … ON CONFLICT DO NOTHING`. Progress is recorded as **append-only, timestamped progress notes** linked to the hub Task by id; closure files a **resolution note** and stamps the chain `closed`. Every operation is soft-fail: a failure stamps `degraded` and returns rather than throwing.

This chain — not the volatile queue — is the audit-trail-as-truth. If the fast-path delivery is lost, the chain still exists, still names its assignee, and still carries its progress history.

### 3.3 Part C — The staleness watchdog (liveness from semantic artifacts)

A periodic sweep (an in-process interval timer; no external cron required) computes liveness from the durable artifacts:

1. **Read open chains.** One schema-scoped query selects open chains on the channel of interest.
2. **Read newest progress per task.** A second schema-scoped query returns `MAX(created_at)` grouped by task id over the progress notes of exactly those hub tasks. The two results are **joined in memory** — faithful to a schema-firewall that forbids cross-schema SQL joins.
3. **Decide staleness.** A chain is stale when its newest progress note — or, absent any note, its open time — is older than the cutoff `now − staleness_window`. A chain with no usable timestamp is treated as stale (fail-toward-visibility).

**The window-crossing dedup.** This is the load-bearing subtlety. Escalation writes a **monotonic `last_escalated_at` timestamp**. A chain is "already escalated for this crossing" **iff `last_escalated_at >= cutoff`**, where `cutoff` is the *same moving boundary* that defines staleness. Consequences:

- Within one staleness episode, repeated sweeps find `last_escalated_at >= cutoff` and skip — **exactly one escalation per crossing**, no spam.
- When a fresh progress note lands, the chain leaves the stale set entirely (its newest note is recent).
- If the chain later goes stale *again*, the cutoff has advanced past the old stamp, so `last_escalated_at < cutoff` and the chain **re-escalates once**.

A boolean "escalated" flag cannot express this: a boolean either latches (never re-fires) or must be manually cleared (racy, and it loses the "which crossing" information). The timestamp-vs-moving-cutoff test is a single comparison that yields both "fire once now" and "fire again on the next genuine staleness episode".

### Figure 3-C — Window-crossing escalation over time

```mermaid
sequenceDiagram
    participant W as Watchdog (periodic)
    participant C as Chain (last_escalated_at)
    Note over W,C: cutoff = now − staleness_window (moves with the clock)
    W->>C: sweep @ t0 (fresh) — newest note recent → not stale → skip
    W->>C: sweep @ t1 (stale, never escalated) → ESCALATE, stamp t1
    W->>C: sweep @ t1+ε (same window) → last_esc ≥ cutoff → skip (no spam)
    Note over C: persona posts a real progress note @ t2
    W->>C: sweep @ t2+ (note recent) → not stale → skip
    Note over C: work stalls again
    W->>C: sweep @ t3 (stale, cutoff now > t1) → last_esc < cutoff → RE-ESCALATE, stamp t3
```

### 3.4 Part D — Act-phase dispatch via an extensible registry

Work is executed inside the persona's cognitive loop (PERCEIVE → REASON → PLAN → ACT → REFLECT). PERCEIVE **consumes** (not merely peeks) the next item from the attention queue so each tick advances it. ACT looks up a handler in a **shared work-handler registry** keyed by `item.type`:

- If a handler is registered, it is invoked as `await handler(persona, item)`; a thrown error is caught to `{ ok:false }` so a bad handler can never crash the loop.
- If no handler is registered, the item is a **safe no-op passthrough** — unknown types are left unchanged, preserving prior behavior.

The registry is a plain object shared on the kernel services, seeded at boot with the `email-response` handler; any other module extends it by writing `registry[type] = fn`. New work types require no change to the loop.

### Figure 3-D — The cognitive loop and the handler registry

```mermaid
flowchart TD
  P[PERCEIVE: consumeNextItem] --> Q{item present?}
  Q -- no --> Idle[idle tick]
  Q -- yes --> R[REASON: process]
  R --> PL[PLAN: acquire focus]
  PL --> AC{ACT: registry has\nhandler for item.type?}
  AC -- no --> NO[no-op passthrough\ntype unchanged]
  AC -- yes --> H["await handler(persona,item)\n(errors caught → ok:false)"]
  H --> RF[REFLECT: release focus,\nemit cycle:complete]
  NO --> RF
```

### 3.5 Part E — The anti-fabrication handler contract

The `email-response` handler, when it runs, does exactly one thing: it posts an **attestable "picked up" progress note** to the chain ("persona X picked up the task and is working it"). It is **structurally incapable of marking the chain complete** — it never calls the closure path. This yields the anti-fabrication property:

- The only *cheap, automatic* signal the handler can emit is *liveness*, and liveness is *attestable* (the item really was consumed and a real note was written).
- **Completion is a separate artifact kind** written by a separate call (`closeTaskFromAsk`), which is invoked only by genuinely-attested work — not by the reflexive pickup handler.
- Therefore an LLM-driven persona that **hallucinates** "I finished the four filings" cannot, through the pickup handler, close the chain or suppress escalation. The watchdog keeps escalating until a *real* resolution is filed.

This is the safety complement to the lossy fast path: the fast path may *drop* a delivery (the watchdog catches it), and the handler may *not* fabricate a completion (the watchdog catches that too). Both failure directions converge on the same durable audit trail.

---

## 4. Data Model

Three durable relations underwrite the protocol (illustrative; a production system carries more columns). Full DDL is in `src/schema.sql`.

- **`work_chain_index`** — one row per ask, **primary key `origin_ask_ref`** (a deterministic function of the source message id). Columns include `hub_task_id`, `channel`, `assignee_persona_id`, `owner_username`, `status` (`open` | `degraded` | `closed`), and — critically — **`last_escalated_at TIMESTAMPTZ`**, a *monotonic timestamp, not a boolean*. The PK is both the idempotency guard for opening and the anchor for escalation dedup.
- **`tasks`** — the hub. `hub_task_id` PK, owner, title, assignee, status. The single coordination point (#18).
- **`notes`** — append-only artifacts. `note_id` PK, `task_id` FK to the hub, `note_kind` (`progress` | `resolution`), `content`, `created_at`. Indexed on `(task_id, note_kind, created_at DESC)` so the liveness query — `MAX(created_at) WHERE note_kind='progress'` per task — is cheap.

The watchdog reads **two scoped queries** (open chains from the chain schema; newest progress per task from the notes schema) and joins them in application code, respecting a cross-schema-join firewall. The volatile attention queue is **not** a table — it is in-memory per-persona state, by design.

Key invariants: (i) at most one durable chain per `origin_ask_ref`; (ii) liveness = recency of the newest `progress` note; (iii) a chain is escalated at most once while `last_escalated_at >= now − window`; (iv) only a `resolution` note (via closure) moves a chain to `closed`; (v) the fast path writes *nothing* durable.

---

## 5. Worked Example

A customer emails "please rotate the staging certificate". Trace:

1. **Open (durable).** The comms surface opens a work-chain for `origin_ask_ref = mail:msg-A`: a hub Task assigned to `eng-fixer`, an opening progress note, an index row (`last_escalated_at = NULL`).
2. **Deliver (fast, lossy).** It calls `enqueueFast(configBridge, 'eng-fixer', item)`. *Scenario 1: engine resident* → item lands on the volatile queue, `true`. *Scenario 2: this replica booted without the brain* → `false`, nothing retried. In **both** scenarios the durable chain already exists.
3. **Pick up (act phase, attestable).** When `eng-fixer`'s loop ticks, PERCEIVE consumes the item; ACT dispatches to the `email-response` handler; the handler posts a **"picked up"** progress note. The chain is now *live* but **still open** — the handler did **not** and **cannot** mark it done.
4. **Stall.** The persona gets stuck. No further progress note is written.
5. **Escalate (once).** After the window elapses, the next watchdog sweep finds the newest note older than `cutoff` and `last_escalated_at (NULL) < cutoff`: it posts an **Escalation** note, emits `work-chain:stale-escalation`, and stamps `last_escalated_at = now`. Re-sweeps within the same window find `last_escalated_at >= cutoff` and **skip** — no spam.
6. **Sign of life.** The persona posts "CSR generated". The chain is live again; sweeps skip it.
7. **Re-stall → re-escalate (once).** It stalls once more; after the *next* crossing the cutoff has moved past the old stamp, so the watchdog **re-escalates exactly once** and re-stamps.
8. **Hallucination attempt.** Suppose the persona's LLM claims "done" without doing the work. Because the pickup handler cannot write a `resolution` note, the claim produces *no* durable completion; the watchdog keeps escalating until a **genuine** `closeTaskFromAsk` files a resolution note.
9. **Genuine close.** The cert is rotated and verified; `closeTaskFromAsk` files a resolution note and stamps the chain `closed`. All future sweeps skip it forever.

The reference `src/example.js` reproduces this exact trace as **31 offline assertions** (no network, no DB, no credentials), including both fast-path scenarios, the once-per-crossing behavior, the re-escalation after a fresh note, the anti-fabrication property, and idempotent re-open.

---

## 6. Prior-Art Delta

| Dimension | Durable job queues / sagas | Heartbeat / liveness monitors | Alert dedup (PagerDuty/Alertmanager) | Agent frameworks | Disclosure #18 | **This disclosure** |
|---|---|---|---|---|---|---|
| Transport reliability | acknowledged, at-least-once | n/a | n/a | assumed reliable | n/a (data model) | **intentionally lossy, ack-free, in-process** |
| Correctness carrier | the queue / workflow state | the monitored process | n/a | agent output | the hub Task | **durable audit trail, separate from transport** |
| Liveness source | message visibility timeout | dedicated heartbeat emit | n/a | none | none | **recency of semantic progress notes** |
| Escalation dedup | redelivery / DLQ | boolean "alerted" or fixed repeat | dedup key / repeat_interval | none | none | **`last_escalated_at >= moving cutoff` (fires once per crossing, auto re-fires)** |
| Execution trust | consumer ack = truth | n/a | n/a | agent self-report = truth | n/a | **handler attestation-limited; cannot self-report completion** |
| Dispatch extensibility | queue/topic per type | n/a | n/a | tool registry | n/a | **act-phase handler registry, unknown = no-op** |

**The honest novelty nub.** Every ingredient has prior art. Lossy transport exists (UDP, fire-and-forget). Audit trails exist. Inferring health from side-effect artifacts exists in ad-hoc monitoring. Timestamp-based dedup exists. Attestation exists. What is not in the art is the **specific composition and inversion**: making the fast path *deliberately* lossy *because* a durable audit trail is the truth; measuring liveness from the *worker's own semantic progress notes*; de-duplicating escalation with a *window-crossing timestamp test that re-fires on a fresh staleness episode*; and *contractually barring the executing LLM handler from reporting completion* so the safety net cannot be talked out of firing. That composed **delivery-and-verification protocol**, layered on #18's hub, is what this document publishes as prior art.

---

## 7. Claims

*These claims are written in patent style to delineate the disclosed subject matter for prior-art purposes. This is a defensive publication; no exclusive rights are asserted.*

**Independent claim 1.** A method for delivering a unit of work into an autonomous software agent and verifying its progression, the method comprising: (a) opening, in a durable store, exactly one work-chain record for an ask, the record being idempotent on a natural key such that a duplicate open returns the existing record without additional writes; (b) delivering a corresponding work item to a resident in-process work queue of an assigned agent by resolving a queue-engine handle from an ordered plurality of shared in-process carriers and invoking an enqueue function thereon, wherein the delivery is best-effort and lossy in that it performs no retry, requires no acknowledgement, and returns a negative result without raising an error when no resident engine is resolvable; (c) recording progress of the unit of work as append-only timestamped progress artifacts linked to the work-chain record; and (d) periodically deriving a liveness signal for the work-chain record from the recency of a newest said progress artifact, and, when the newest progress artifact is older than a staleness window, escalating the work-chain record at most once per crossing of the staleness window by comparing a stored monotonic last-escalation timestamp against a moving cutoff equal to a current time minus the staleness window, escalating only when the last-escalation timestamp precedes the cutoff and thereafter stamping the last-escalation timestamp.

**2.** The method of claim 1, wherein correctness of the unit of work is carried solely by the durable work-chain record and its progress artifacts, and loss of the delivery in step (b) does not lose the unit of work because the record independently exists.

**3.** The method of claim 1, wherein the ordered plurality of shared in-process carriers comprises, in order, a configuration-bridge object, a nested services handle thereof, and a process-global handle, and the first carrier exposing an enqueue interface is used.

**4.** The method of claim 1, wherein the resident in-process work queue is volatile per-agent memory that is emptied on process restart, and the durable work-chain record and its progress artifacts survive the restart.

**5.** The method of claim 1, wherein deriving the liveness signal comprises executing a first scoped query for open work-chain records and a second scoped query for a maximum progress-artifact timestamp grouped by task, and joining the results in application memory without a cross-schema database join.

**6.** The method of claim 1, wherein a work-chain record lacking any usable timestamp is treated as stale, biasing the watchdog toward visibility.

**7.** The method of claim 1, wherein, after escalation, arrival of a new progress artifact removes the work-chain record from a stale set, and a subsequent staleness-window crossing causes exactly one further escalation because the moving cutoff has advanced beyond the stamped last-escalation timestamp.

**8.** The method of claim 1, wherein escalation comprises writing an escalation progress artifact to the work-chain record and emitting an escalation event on a shared bus, both being non-fatal on failure.

**9.** The method of claim 1, further comprising executing the work item within a cognitive loop having a perceive phase that consumes a next item from the resident work queue and an act phase that dispatches the item to a handler selected from an extensible registry keyed by an item type.

**10.** The method of claim 9, wherein an item whose type has no registered handler is passed through as a no-op without altering prior behavior, and a handler that raises an error is caught to a negative result without terminating the cognitive loop.

**11.** The method of claim 9, wherein a new item type is supported by writing a handler onto the shared registry object without modifying the cognitive loop.

**12.** The method of claim 9, wherein the handler for an item type derived from inbound electronic mail is contractually limited to writing an attestable progress artifact indicating that the agent has picked up the work, and is incapable of writing a completion artifact for the work-chain record.

**13.** The method of claim 12, wherein a completion of the work-chain record is effected only by a separate closure operation that files a resolution artifact and marks the record closed, such that a fabricated completion asserted by a language model does not suppress escalation.

**14.** The method of claim 1, wherein the staleness window, a sweep interval, and per-agent token-budget parameters are externally configured operational constants.

**15.** The method of claim 1, wherein the delivery of step (b) reaches the resident engine as a direct in-process function call without a network loopback.

**16.** A system comprising one or more processors and memory storing instructions that, when executed, cause the system to perform the method of any of claims 1–15, the system comprising a comms intake surface, a durable work-chain store keyed on a natural ask reference, a resident in-process attention engine reachable through shared carriers, a cognitive-loop runtime with an extensible act-phase handler registry, and a periodic watchdog that escalates once per staleness-window crossing.

**17.** A non-transitory computer-readable medium storing instructions implementing the method of any of claims 1–15, wherein delivery is lossy and correctness is carried by the durable work-chain and its progress artifacts.

---

## Appendix A — Reference Implementation

`src/core.js` implements Parts A–E in clean-room, dependency-free ESM: the shared-carrier bridge (`publishAttentionEngine`, `resolveAttentionEngine`, `enqueueFast`), a volatile attention engine, the durable work-chain (`createWorkChain`), the watchdog (`createWatchdog`), the cognitive loop (`createBrainLoop`), and the anti-fabrication handler (`makeEmailHandler`). `src/stubs.js` provides an injectable in-memory store (modelling the three tables, with the chain map keyed to mirror the PK), a controllable clock (to cross the staleness window deterministically), and an event bus. `src/example.js` runs 31 offline assertions. `src/schema.sql` gives the durable DDL. No network, no credentials, no providers.

## Appendix B — Withheld Constants

The staleness window, watchdog sweep interval, focus timeout, per-persona token-budget limits and throttle band, priority-weight table, and opening work-session duration are empirically tuned and marked **[WITHHELD — trade secret]**. The reference uses illustrative placeholders (e.g. a 3-day window) that are not the production values and are not required to practise the invention.

## Appendix C — Deployment Notes

The mechanism runs inside a single application process alongside the comms surface and persona brain; the watchdog is an in-process interval timer (unref'd) rather than an external scheduler, so it adds no infrastructure. See `docs/OPEN-SOURCE-APP.md` for a deployable-app mapping and a Kubernetes sketch.

## Appendix D — Glossary

**Ask** — an inbound work request on any intake channel. **Work-chain** — the durable hub Task + linked artifacts for one ask (#18). **Progress note** — an append-only, timestamped semantic artifact from which liveness is derived. **Staleness window** — the max age of the newest progress note before a chain is stale. **Window crossing** — a transition of a chain into the stale set. **Attestation-limited handler** — a handler that may write only verifiable liveness, never completion.

---

*Published 2026-07-03 by Gus IT LLC (Florida, USA). Author: Gustavo Assuncao, PhD. Dual-licensed AGPL-3.0-or-later + commercial (gus@gusit.de). This disclosure is intended as enabling public prior art.*