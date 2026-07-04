# Prior Art

An honest map of the neighborhood and the precise novelty boundary. The goal of this defensive publication is to establish the *composed protocol* as dated public prior art; this document names the real art it sits next to.

## Real references

**Durable message queues and job systems.**
- Amazon SQS — visibility timeout, at-least-once delivery, dead-letter queues (AWS docs).
- RabbitMQ — consumer acknowledgements, redelivery, dead-lettering.
- Apache Kafka — consumer-group offsets, `session.timeout.ms` liveness of consumers.
- Sidekiq / Celery / BullMQ — database- or Redis-backed job tables with claim/complete semantics.

These make delivery reliable and the *queue* the record of truth; liveness is a message visibility timeout; completion is a consumer ack.

**Workflow / saga orchestrators.**
- Temporal, AWS Step Functions, Netflix Conductor, Camunda/BPMN, Apache Airflow — persist workflow state, retry activities to completion, detect stalls via activity timeouts. Progress is the orchestrator's own state, not artifacts authored by the worker.

**Heartbeat / liveness monitoring.**
- Kubernetes liveness/readiness probes; watchdog timers and dead-man's switches (embedded systems); cron-monitoring services (Healthchecks.io, Dead Man's Snitch, Cronitor) that alert on a *missing* heartbeat ping.

These require a *dedicated* heartbeat; they do not infer health from the content the worker produces as a side effect.

**Alert de-duplication / flapping suppression.**
- PagerDuty deduplication keys; Prometheus Alertmanager `repeat_interval` / grouping / inhibition; Nagios notification intervals.

These suppress duplicate alerts by key or fixed timer; none tie the *dedup boundary* to the *same moving cutoff that defines the fault*, and none auto-re-fire on a fresh fault episode by a timestamp-vs-cutoff comparison.

**Agent frameworks.**
- LangChain / LangGraph, AutoGPT-style loops, tool-calling "AI employee" inboxes. Focus on agent action given an instruction; delivery is assumed reliable and completion is the agent's own output.

**LLM self-report / hallucination mitigation.**
- Self-consistency, verifier models, tool-grounded verification, "LLM-as-judge". These check *content* correctness; none structurally bar a work *handler* from emitting a completion signal.

**Companion disclosure #18 — Task-as-Hub Coordination** (Gus IT LLC, 2026-06-15). Discloses the durable-hub *data model*: one Task as authoritative owner, artifacts referenced by id, no data entered twice, task-owns-work concurrency. It is the substrate this disclosure builds on.

## Delta table

| Element | Closest art | What that art does | What is different here |
|---|---|---|---|
| Lossy transport | UDP; fire-and-forget events | drop tolerated, no retry | drop tolerated *because a separate durable audit trail is the truth* |
| Delivery target discovery | DI containers; service registries | resolve a service | resolve a **co-resident** engine from ordered **in-process carriers**, no network loopback, missing = `false` |
| Correctness carrier | job queue; workflow state | queue/state = truth | **durable work-chain**, wholly separate from transport |
| Liveness source | heartbeat monitors | dedicated ping | **recency of semantic progress notes** the work already writes |
| Escalation dedup | Alertmanager repeat_interval; boolean "alerted" | fixed timer / latch | **`last_escalated_at >= moving cutoff`**: one comparison, fires once per crossing, auto re-fires next episode |
| Execution trust | consumer ack; agent output | worker's word = done | **handler attestation-limited**; cannot self-report completion |
| Dispatch | topic-per-type; tool registry | route by type | **act-phase registry**, unknown type = safe no-op, hot-extensible |

## The honest novelty nub

Every ingredient is individually known; the prior-art density is **moderate-to-high** on the pieces. The contribution is the **inversion + composition**: (1) making the fast path *intentionally lossy* and moving correctness onto a *durable audit trail* that already exists; (2) deriving *liveness from the recency of the worker's own semantic progress notes* rather than a dedicated heartbeat; (3) de-duplicating escalation with a *window-crossing timestamp test that both suppresses spam and re-fires on a fresh staleness episode*, computed from one clock and one stored timestamp; and (4) *contractually barring the executing LLM handler from asserting completion*, so a hallucinated "done" cannot suppress the safety net. That composed **delivery-and-verification protocol**, layered on #18's hub, is not present in any single prior reference.

## Recommendation

Given the moderate-to-high density on the individual elements, the strongest posture is **defensive publication of the composed protocol** (this document), optionally **combined with the #18 filing** as a dependent-protocol layer. Publishing establishes dated, enabling prior art that bars a third party from patenting the composition while keeping it free to implement under AGPL (or a commercial license from Gus IT LLC).